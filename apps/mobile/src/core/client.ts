/**
 * Cliente único do Jarvis Core para o app do iPhone.
 *
 * Regras:
 * - toda chamada tem prazo (timeout) e erro com mensagem em português;
 * - pedidos que mudam estado nunca são repetidos automaticamente (sem envio duplicado);
 * - a sessão é guardada na mesma chave usada pelo motor de voz, para os dois
 *   falarem com o Core com a mesma identidade.
 */
import type { ChatSession, CoreDevice, Job, Memory, Message, Notice, Reminder, Session } from './types'

export const CORE_HOST = 'https://jarvis-core.jarvis-cloud-core.workers.dev'
export const SESSION_KEY = 'jarvis.cloud.session'
export const CLIENT_ID_KEY = 'jarvis.cloud.client-id'
export const CHAT_KEY = 'jarvis.mobile.chat-id'

const isNative = () => typeof window !== 'undefined' && Boolean((window as any).Capacitor?.isNativePlatform?.())
export const coreOrigin = () => (isNative() ? CORE_HOST : '')
export const coreBase = () => coreOrigin() + '/agents/jarvis-agent/main'

export class CoreError extends Error {
  constructor(message: string, public status = 0, public code = '') { super(message) }
  get unauthorized() { return this.status === 401 }
  get offline() { return this.status === 0 }
}

const FRIENDLY: Record<string, string> = {
  invalid_pairing_code: 'O código tem 16 caracteres (0–9 e A–F). Gere um novo no PC com npm run cloud:pair.',
  pairing_not_found: 'Código não encontrado ou já usado. Gere outro no PC.',
  pairing_expired: 'Esse código expirou. Gere outro no PC.',
  cloudflare_free_tier_limit: 'O Core atingiu o limite diário do plano gratuito da Cloudflare. Volta a funcionar após o reset.',
  client_session_required: 'Sessão expirada. Pareie o iPhone novamente.',
  owner_required: 'Só o dono pode fazer isso. Confirme sua identidade no Jarvis do PC.',
  speaker_unverified: 'Não reconheci sua voz para essa ação. Tente pelo texto.',
}

/** Converte qualquer falha de rede/HTTP numa mensagem que dá para mostrar na tela. */
export function describeError(status: number, body: any, fallback = 'Falha ao falar com o Jarvis Core.'): CoreError {
  const code = String(body?.error || body?.code || '')
  if (status === 401) return new CoreError(FRIENDLY.client_session_required, 401, code || 'unauthorized')
  const detail = FRIENDLY[code] || body?.detail || body?.message || (code && !/^[a-z_]+$/.test(code) ? code : '')
  if (status === 429) return new CoreError(detail || 'Muitos pedidos seguidos. Aguarde alguns segundos.', 429, code)
  if (status >= 500 && !detail) return new CoreError('O Jarvis Core está indisponível agora (HTTP ' + status + ').', status, code)
  return new CoreError(detail || fallback, status, code)
}

export function loadSession(storage: Pick<Storage, 'getItem'> = localStorage): Session | null {
  try {
    const row = JSON.parse(storage.getItem(SESSION_KEY) || 'null')
    if (!row || typeof row.token !== 'string' || !row.token || typeof row.clientId !== 'string') return null
    if (row.expiresAt && Date.parse(row.expiresAt) <= Date.now()) return null
    return { clientId: row.clientId, token: row.token, expiresAt: row.expiresAt }
  } catch { return null }
}
export function saveSession(session: Session | null) {
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  else { localStorage.removeItem(SESSION_KEY); localStorage.removeItem(CHAT_KEY) }
}
function clientId() {
  let id = localStorage.getItem(CLIENT_ID_KEY)
  if (!id) { id = 'iphone-' + crypto.randomUUID(); localStorage.setItem(CLIENT_ID_KEY, id) }
  return id
}

/**
 * Junta o cancelamento do chamador com um prazo. Não usa AbortSignal.any /
 * AbortSignal.timeout, que só existem a partir do iOS 16/17.4.
 */
export function deadline(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), ms)
  const forward = () => { clearTimeout(timer); controller.abort(signal?.reason) }
  if (signal?.aborted) forward(); else signal?.addEventListener('abort', forward, { once: true })
  controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  return controller.signal
}

type RequestOptions = { method?: string; body?: unknown; signal?: AbortSignal; timeoutMs?: number; session?: Session | null }

export async function request<T = any>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, timeoutMs = 15_000, session } = options
  const headers: Record<string, string> = {}
  if (session?.token) headers.authorization = 'Bearer ' + session.token
  if (body !== undefined) headers['content-type'] = 'application/json'
  const signal = deadline(options.signal, timeoutMs)
  let response: Response
  try {
    response = await fetch(coreBase() + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal, cache: 'no-store' })
  } catch (error) {
    if (options.signal?.aborted) throw error
    const timedOut = (error as Error)?.name === 'TimeoutError' || (signal.reason as Error)?.name === 'TimeoutError'
    throw new CoreError(timedOut ? 'O Core demorou demais para responder.' : 'Sem conexão com o Jarvis Core. Verifique a internet.', 0, timedOut ? 'timeout' : 'network')
  }
  const parsed = await response.json().catch(() => ({}))
  if (!response.ok) throw describeError(response.status, parsed)
  return parsed as T
}

// ---------- Pareamento e sessão ----------
export const normalizePairingCode = (code: string) => (code.split('=').pop() || '').toUpperCase().replace(/[^A-F0-9]/g, '').slice(0, 16)

export async function pair(code: string, label = 'iPhone (app JARVIS)'): Promise<Session> {
  const normalized = normalizePairingCode(code)
  if (normalized.length !== 16) throw new CoreError(FRIENDLY.invalid_pairing_code, 400, 'invalid_pairing_code')
  const result = await request<{ session?: Session }>('/client/exchange', { method: 'POST', body: { code: normalized, clientId: clientId(), label }, timeoutMs: 20_000 })
  if (!result.session?.token) throw new CoreError('O Core recusou o pareamento.', 400)
  return { clientId: result.session.clientId, token: result.session.token, expiresAt: result.session.expiresAt }
}
export const revoke = (session: Session) => request('/client/revoke', { method: 'POST', body: {}, session, timeoutMs: 8_000 })
export const me = (session: Session, signal?: AbortSignal) => request<{ client: { label: string; expiresAt: string; lastSeen: string } }>('/client/me', { session, signal })

/**
 * Saúde do Core medida por uma rota do agente (tem CORS para o app). O /healthz
 * público não manda Access-Control-Allow-Origin e no iPhone sempre "falhava".
 * 200 ou 401/403 = o Core respondeu, então está de pé.
 */
export async function health(session: Session | null, signal?: AbortSignal): Promise<{ ok: boolean; latencyMs: number }> {
  const started = performance.now()
  try {
    const response = await fetch(coreBase() + '/client/me', {
      cache: 'no-store', signal: deadline(signal, 6000),
      headers: session?.token ? { authorization: 'Bearer ' + session.token } : {},
    })
    const ok = response.ok || response.status === 401 || response.status === 403
    return { ok, latencyMs: Math.round(performance.now() - started) }
  } catch (error) {
    if (signal?.aborted) throw error
    return { ok: false, latencyMs: Math.round(performance.now() - started) }
  }
}

// ---------- Conversa ----------
export const listChats = (session: Session, signal?: AbortSignal) =>
  request<{ sessions?: ChatSession[] }>('/chat/sessions', { session, signal }).then(body => body.sessions || [])
export const createChat = (session: Session, title = 'Nova conversa') =>
  request<{ session: ChatSession }>('/chat/sessions', { method: 'POST', body: { title, surface: 'ios-app' }, session }).then(body => body.session)
export const chatMessages = (session: Session, id: string, signal?: AbortSignal) =>
  request<{ messages?: Message[] }>('/chat/sessions/' + encodeURIComponent(id), { session, signal }).then(body => body.messages || [])
export const deleteChat = (session: Session, id: string) =>
  request('/chat/sessions/' + encodeURIComponent(id), { method: 'DELETE', session })

export type ChatReply = { user?: Message; message?: Message; sessionId?: string; interactionId?: string; fallback?: boolean }

/** Lê o fluxo NDJSON do Core. Separado da rede para ser testável. */
export async function readReplyStream(body: ReadableStream<Uint8Array>, preview: (text: string) => void): Promise<ChatReply> {
  const reader = body.getReader(), decoder = new TextDecoder()
  let buffer = '', completed: ChatReply | null = null
  const accept = (line: string) => {
    if (!line.trim()) return
    let event: any
    try { event = JSON.parse(line) } catch { throw new CoreError('Resposta do Core corrompida.', 502, 'bad_stream') }
    if (event.type === 'preview' && typeof event.text === 'string') preview(event.text)
    else if (event.type === 'complete') completed = event.result || {}
    else if (event.type === 'error') throw describeError(Number(event.status) || 400, event)
  }
  try {
    for (;;) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      if (buffer.length > 256_000) throw new CoreError('Resposta grande demais.', 413, 'stream_too_large')
      let end: number
      while ((end = buffer.indexOf('\n')) >= 0) { accept(buffer.slice(0, end)); buffer = buffer.slice(end + 1) }
      if (completed) return completed
      if (done) { accept(buffer); break }
    }
  } finally { await reader.cancel().catch(() => {}) }
  if (!completed) throw new CoreError('A resposta foi interrompida. Tente de novo.', 0, 'stream_cut')
  return completed
}

/**
 * Envia um texto. O ID da mensagem é escolhido pelo app: se a rede cair e o
 * usuário reenviar, o Core reconhece o mesmo ID e não executa a ação duas vezes.
 */
export async function sendText(session: Session, input: { id: string; sessionId: string; text: string }, preview: (text: string) => void, signal: AbortSignal): Promise<ChatReply> {
  const limit = deadline(signal, 60_000)
  let response: Response
  try {
    response = await fetch(coreBase() + '/chat/respond', {
      method: 'POST', signal: limit, cache: 'no-store',
      headers: { authorization: 'Bearer ' + session.token, 'content-type': 'application/json' },
      body: JSON.stringify({ ...input, channel: 'ios-app-text', surface: 'ios-app', stream: true }),
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new CoreError('Sem conexão com o Jarvis Core. Sua mensagem não foi enviada.', 0, 'network')
  }
  if (!response.ok || !response.headers.get('content-type')?.includes('ndjson') || !response.body) {
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw describeError(response.status, body)
    return body
  }
  return readReplyStream(response.body, preview)
}

// ---------- Painéis ----------
export const devices = (session: Session, signal?: AbortSignal) =>
  request<{ devices?: CoreDevice[] }>('/devices', { session, signal, timeoutMs: 8_000 }).then(body => body.devices || [])
export const backgroundJobs = (session: Session, signal?: AbortSignal) =>
  request<{ jobs?: Job[] }>('/background/jobs', { session, signal }).then(body => body.jobs || [])
export const reminders = (session: Session, signal?: AbortSignal) =>
  request<{ tasks?: Reminder[] }>('/tasks?status=all&limit=200', { session, signal }).then(body => body.tasks || [])
export const completeReminder = (session: Session, id: string) =>
  request('/tasks/' + encodeURIComponent(id), { method: 'PATCH', body: { status: 'completed' }, session })
export const memories = (session: Session, signal?: AbortSignal) =>
  request<{ memories?: Memory[]; updatedAt?: string }>('/memory/shared', { session, signal })
export const deleteMemory = (session: Session, id: string) =>
  request('/memory/shared/' + encodeURIComponent(id), { method: 'DELETE', session })
export const notifications = (session: Session, signal?: AbortSignal) =>
  request<{ notifications?: Notice[] }>('/notifications?limit=40', { session, signal }).then(body => body.notifications || [])
