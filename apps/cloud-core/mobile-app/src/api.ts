export interface Session { clientId: string; token: string; expiresAt?: string }
export interface Message { id: string; role: 'user' | 'assistant' | 'system'; text: string; channel?: string; at: string }
export const SESSION_KEY = 'jarvis.cloud.session'
export const CHAT_KEY = 'jarvis.mobile.chat-id'
export const LOCAL_LINK_KEY = 'jarvis.mobile.local-link'
export type LocalLink = { url: string; token: string }
export function loadLocalLink(): LocalLink | null {
  try {
    const row = JSON.parse(localStorage.getItem(LOCAL_LINK_KEY) || 'null')
    if (!row || typeof row.url !== 'string' || typeof row.token !== 'string') return null
    const u = new URL(row.url)
    // HTTPS obrigatório: iPhone PWA hospedado na nuvem bloqueia HTTP da rede local.
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || !u.hostname) return null
    return { url: u.origin, token: row.token }
  } catch { return null }
}
/** Pair using a QR opened on the user's PC. URL fragment never reaches Worker.
 * Remove it from the visible address as soon as it is stored.
 */
export function importLocalLinkFromHash(): boolean {
  if (!window.location.hash.startsWith('#jarvis-pc=')) return false
  try {
    const params=new URLSearchParams(window.location.hash.slice(1))
    const url=params.get('jarvis-pc')
    const token=params.get('jarvis-key')
    if (!url || !token) return false
    saveLocalLink({url,token})
    window.history.replaceState(null,'',window.location.pathname+window.location.search)
    return true
  } catch {
    // Malformed pairing links should never retain secrets in the address.
    try { window.history.replaceState(null,'',window.location.pathname+window.location.search) } catch {}
    return false
  }
}
export function saveLocalLink(link: LocalLink | null) {
  if (!link) { localStorage.removeItem(LOCAL_LINK_KEY); return }
  const u = new URL(link.url)
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || !u.hostname || link.token.trim().length < 32) {
    throw new Error('Informe uma URL HTTPS do PC e a chave local de pareamento de pelo menos 32 caracteres.')
  }
  localStorage.setItem(LOCAL_LINK_KEY, JSON.stringify({ url: u.origin, token: link.token.trim() }))
}
export async function localRead(path: '/devices' | '/pc/status') {
  const link = loadLocalLink()
  if (!link) throw new Error('Link local nao configurado')
  const url = link.url + '/agents/jarvis-agent/main' + path
  const res = await fetch(url, {
    method: 'GET',
    headers: { authorization: 'Bearer ' + link.token },
    signal: AbortSignal.timeout(1800),
    cache: 'no-store',
  })
  if (!res.ok) throw new ApiError('PC local indisponivel: HTTP ' + res.status, res.status)
  return res.json()
}

// Só o app nativo fala com o host absoluto. `window.Capacitor` também existe no
// navegador quando @capacitor/core é importado, então não serve de critério.
export const CORE = ((window as any).Capacitor?.isNativePlatform?.() ? 'https://jarvis-core.jarvis-cloud-core.workers.dev' : '') + '/agents/jarvis-agent/main'
export function loadSession(): Session | null {
  try {
    const stored=JSON.parse(localStorage.getItem(SESSION_KEY) || 'null')
    if (stored?.clientId && typeof stored.token==='string') return stored
  } catch {}
  // When Core is quota-limited the QR-paired iPhone still needs a local-only
  // identity for the app shell. No cloud authority is implied by this session.
  if (loadLocalLink()) return {clientId:'pc-local-device',token:''}
  return null
}
export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message) }
}
export async function api(session: Session | null, path: string, init: RequestInit = {}) {
  // PC direto primeiro, inclusive para voz/texto e ações. A nuvem só atende
  // quando a SONDA de status do PC falha ANTES de enviar o pedido mutável.
  // Falha após a execução começar NÃO causa replay no Core (sem envios duplicados).
  const link = loadLocalLink()
  if (path === '/devices' && (!init.method || init.method === 'GET') && link) {
    try { return await localRead('/devices') } catch { /* PC offline: usar Core */ }
  }
  if ((path === '/chat/respond' || path === '/voice/live-token') && (init.method || 'GET').toUpperCase() === 'POST' && link) {
    let online = false
    try {
      const status = await localRead('/pc/status')
      online = status?.online === true && status?.source === 'direct-local'
    } catch (error) {
      // Credencial incorreta não é PC desligado.
      if (error instanceof ApiError && [401,403].includes(error.status)) throw error
    }
    if (online) {
      const directHeaders = new Headers(init.headers)
      directHeaders.set('authorization', 'Bearer ' + link.token)
      directHeaders.set('content-type', 'application/json')
      const response = await fetch(link.url + '/agents/jarvis-agent/main' + path, {
        ...init, headers: directHeaders, cache: 'no-store',
        signal: init.signal || AbortSignal.timeout(42_000),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new ApiError(result.error || 'Falha ao executar diretamente no PC.', response.status)
      return result
    }
  }
  const headers = new Headers(init.headers)
  if (session?.token) headers.set('authorization', 'Bearer ' + session.token)
  if (init.body && !(init.body instanceof FormData)) headers.set('content-type', 'application/json')
  const response = await fetch(CORE + path, { ...init, headers, signal: init.signal || AbortSignal.timeout(45_000) })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new ApiError(body.detail || body.message || body.error || 'Falha na conexao com JARVIS.', response.status)
  return body
}
export function post(session: Session, path: string, body: unknown, signal?: AbortSignal) {
  return api(session, path, { method: 'POST', body: JSON.stringify(body), signal })
}

export async function streamChat(session: Session, input: unknown, preview: (text: string) => void, signal: AbortSignal) {
  // No modo direto a resposta é um JSON local; nunca enviar o mesmo pedido
  // simultaneamente à nuvem e ao PC.
  if (loadLocalLink()) {
    let online = false
    try { online = (await localRead('/pc/status'))?.online === true }
    catch (error) {
      if (error instanceof ApiError && [401,403].includes(error.status)) throw error
    }
    if (online) {
      return post(session, '/chat/respond', { ...(input as object), stream: false }, signal)
    }
  }
  // A conversa local não existe no banco do Core. Quando o PC desligar,
  // crie uma sessão cloud separada antes do fallback, sem repetir a
  // solicitação que possa ter sido executada no PC.
  let cloudInput = input as Record<string, unknown>
  if (String(cloudInput?.sessionId || '').startsWith('pc-local:')) {
    const created = await post(session, '/chat/sessions', { title: 'Conversa após PC offline', surface: 'ios-app' }, signal)
    if (!created?.session?.id) throw new Error('Nao foi possivel iniciar o fallback em nuvem.')
    cloudInput = { ...cloudInput, sessionId: created.session.id }
  }
  const response = await fetch(CORE + '/chat/respond', {
    method: 'POST', headers: { authorization: 'Bearer ' + session.token, 'content-type': 'application/json' },
    body: JSON.stringify({ ...cloudInput, stream: true }), signal,
  })
  // Older Core versions can still return their authoritative JSON response.
  if (!response.ok || !response.headers.get('content-type')?.includes('application/x-ndjson')) {
    const result = await response.json()
    if (!response.ok) throw new ApiError(result.detail || result.message || result.error || 'Core indisponivel.', response.status)
    return result
  }
  if (!response.body) throw new Error('chat_stream_unavailable')
  const reader = response.body.getReader(), decoder = new TextDecoder()
  let buffer = '', completed: any = null
  const accept = (line: string) => {
    if (!line.trim()) return
    const event = JSON.parse(line)
    if (event.type === 'preview' && typeof event.text === 'string') preview(event.text)
    else if (event.type === 'complete') completed = event.result
    else if (event.type === 'error') throw new ApiError(event.error || 'Falha na resposta.', event.status || 400)
  }
  try {
    while (true) {
      const { value, done } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      if (buffer.length > 256_000) throw new Error('chat_stream_event_too_large')
      let end: number
      while ((end = buffer.indexOf('\n')) >= 0) { accept(buffer.slice(0, end)); buffer = buffer.slice(end + 1) }
      if (completed) return completed
      if (done) { accept(buffer); break }
    }
    if (!completed) throw new Error('A resposta foi interrompida. Tente novamente.')
    return completed
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
}
