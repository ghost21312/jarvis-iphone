#!/usr/bin/env node
/**
 * Core SIMULADO só para desenvolvimento e screenshots: serve dist/ e responde
 * as rotas que o app usa com dados fictícios. Nunca fala com o Core real.
 *
 *   node scripts/mock-core.mjs [porta] [--pc-offline]
 */
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../dist/', import.meta.url))
const port = Number(process.argv.find(arg => /^\d+$/.test(arg)) || 8788)
const pcOnline = !process.argv.includes('--pc-offline')
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm' }

const messages = [
  { id: 'm1', role: 'user', text: 'Jarvis, como está o PC?', channel: 'ios-app-text', at: ago(6) },
  { id: 'm2', role: 'assistant', text: 'O PC está ligado e conectado ao Core, senhor. CPU tranquila, Spotify aberto e nenhuma tarefa pendente no Windows.', channel: 'ios-app-text', at: ago(6) },
  { id: 'm3', role: 'user', text: 'Me lembra de ligar para o mecânico amanhã às 10h', channel: 'ios-app-voice', at: ago(3) },
  { id: 'm4', role: 'assistant', text: 'Lembrete criado para amanhã às 10h: ligar para o mecânico.', channel: 'ios-app-voice', at: ago(3) },
]
const routes = {
  'GET /devices': () => ({ devices: [
    { id: 'main-pc', label: 'PC principal (Windows)', online: pcOnline, capabilities: ['abrir_aplicativo', 'fechar_aplicativo', 'remote_mouse', 'screen_preview', 'spotify_play', 'enviar_whatsapp', 'executar_job_background', 'buscar_arquivos'], connectedAt: ago(184), lastSeen: pcOnline ? ago(0.2) : ago(47) },
  ] }),
  'GET /chat/sessions': () => ({ sessions: [
    { id: 'chat-1', title: 'Status do PC e lembretes', last_message_at: ago(3) },
    { id: 'chat-2', title: 'Pesquisa de vagas em Guarapari', last_message_at: ago(60 * 26) },
    { id: 'chat-3', title: 'Plano de treino da semana', last_message_at: ago(60 * 24 * 4) },
  ] }),
  'POST /chat/sessions': () => ({ session: { id: 'chat-1', title: 'Nova conversa' } }),
  'GET /chat/sessions/chat-1': () => ({ messages }),
  'GET /background/jobs': () => ({ jobs: [
    { job_id: 'web-1', status: 'running', task_type: 'web_search', runner: 'cloud_search', payload: { goal: 'preço de pneus aro 17 na cidade' }, progress: 55, stage: 'fontes encontradas', created_at: ago(2) },
    { job_id: 'job-2', status: 'completed', task_type: 'diagnostic', runner: 'pc_runner', payload: { goal: 'Verificar por que o Spotify não abriu' }, progress: 100, result: { summary: 'O Spotify estava minimizado na bandeja; foi restaurado.' }, created_at: ago(90) },
    { job_id: 'job-3', status: 'failed', task_type: 'deep', runner: 'github_actions', payload: { goal: 'Relatório semanal de gastos' }, error: 'Planilha não encontrada no Drive.', created_at: ago(60 * 30) },
  ] }),
  'GET /tasks': () => ({ tasks: [
    { id: 't1', title: 'Ligar para o mecânico', status: 'pending', dueAt: new Date(Date.now() + 20 * 3600_000).toISOString(), createdAt: ago(3) },
  ] }),
  'GET /notifications': () => ({ notifications: [
    { id: 'n1', title: 'Tarefa concluída', body: 'O Spotify estava minimizado na bandeja; foi restaurado.', type: 'completed', delivered: 1, at: ago(88) },
    { id: 'n2', title: 'PC desconectado', body: 'O PC principal ficou offline às 02:14.', type: 'node', delivered: 1, at: ago(60 * 9) },
  ] }),
  'GET /memory/shared': () => ({ memories: [
    { id: 'mem1', content: 'O senhor prefere respostas curtas e diretas por voz.', category: 'preferencia', createdAt: ago(60 * 24 * 12) },
    { id: 'mem2', content: 'O carro de teste é um sedã; troca de óleo a cada 10 mil km.', category: 'fato', createdAt: ago(60 * 24 * 40) },
    { id: 'mem3', content: 'Treina às 18h de segunda a sexta.', category: 'rotina', createdAt: ago(60 * 24 * 3) },
  ], updatedAt: ago(5) }),
  'GET /client/me': () => ({ client: { label: 'iPhone (app JARVIS)', expiresAt: new Date(Date.now() + 25 * 86400_000).toISOString(), lastSeen: ago(0) } }),
  'POST /client/revoke': () => ({ ok: true }),
  'POST /client/exchange': () => ({ ok: true, session: { clientId: 'iphone-mock', token: 'mock-token', expiresAt: new Date(Date.now() + 30 * 86400_000).toISOString() } }),
  'GET /speaker/config': () => ({ configured: false }),
  'POST /identity/speaker': () => ({ ok: true }),
  'POST /voice/live-token': () => ({ token: 'mock-ephemeral', model: 'gemini-live-mock', client_config: { responseModalities: ['AUDIO'] } }),
  'POST /voice/turn': () => ({ ok: true }),
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/healthz') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return }
  const prefix = '/agents/jarvis-agent/main'
  if (url.pathname.startsWith(prefix)) {
    const path = url.pathname.slice(prefix.length)
    if (path === '/chat/respond') {
      let body = ''; for await (const chunk of req) body += chunk
      const input = JSON.parse(body || '{}')
      res.writeHead(200, { 'content-type': 'application/x-ndjson' })
      const answer = 'Entendido, senhor. Esta é uma resposta simulada do Core de desenvolvimento.'
      for (let i = 12; i < answer.length; i += 14) { res.write(JSON.stringify({ type: 'preview', text: answer.slice(0, i) }) + '\n'); await new Promise(r => setTimeout(r, 60)) }
      res.end(JSON.stringify({ type: 'complete', result: { user: { id: input.id, role: 'user', text: input.text, at: new Date().toISOString() }, message: { id: 'r-' + input.id, role: 'assistant', text: answer, at: new Date().toISOString() } } }) + '\n')
      return
    }
    const handler = routes[`${req.method} ${path}`]
    if (!handler) { res.writeHead(404, { 'content-type': 'application/json' }); res.end('{"error":"not_found"}'); return }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(handler())); return
  }
  const file = normalize(join(root, url.pathname === '/' ? 'index.html' : url.pathname))
  if (!file.startsWith(root)) { res.writeHead(403); res.end(); return }
  try { const data = await readFile(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }); res.end(data) }
  catch { res.writeHead(404); res.end() }
}).listen(port, '127.0.0.1', () => console.log(`MOCK_CORE http://127.0.0.1:${port} (pc ${pcOnline ? 'online' : 'offline'})`))
