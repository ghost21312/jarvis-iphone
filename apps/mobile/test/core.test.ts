import { test } from 'node:test'
import assert from 'node:assert/strict'
import { capabilityGroups, computerPresence, primaryComputer, sinceLabel, greeting } from '../src/core/presence.ts'
import { appDestination } from '../src/core/navigation.ts'
import { mergeTasks } from '../src/core/tasks.ts'
import { friendlyVoiceError } from '../src/core/voice-errors.ts'
import { CoreError, describeError, loadSession, normalizePairingCode, readReplyStream } from '../src/core/client.ts'

const now = Date.parse('2026-12-04T12:00:00Z')
const pc = (over = {}) => ({ id: 'main-pc', label: 'PC', online: true, capabilities: [], lastSeen: '2026-12-04T11:59:50Z', ...over })

test('presença: PC online, offline e sem dados', () => {
  assert.equal(computerPresence(null), 'unknown')
  assert.equal(computerPresence([]), 'offline')
  assert.equal(computerPresence([pc()]), 'online')
  assert.equal(computerPresence([pc({ online: false })]), 'offline')
})

test('presença: prefere o Windows online ao visto por último', () => {
  const chosen = primaryComputer([pc({ id: 'main-pc-old', online: false, lastSeen: '2026-12-04T11:59:59Z' }), pc({ id: 'main-pc', lastSeen: '2026-12-03T10:00:00Z' })])
  assert.equal(chosen?.id, 'main-pc')
  assert.equal(primaryComputer([{ id: 'sensor', label: 'Sensor', online: true, capabilities: [] }])?.id, 'sensor')
})

test('rótulo de tempo relativo', () => {
  assert.equal(sinceLabel('2026-12-04T11:59:40Z', now), 'agora')
  assert.equal(sinceLabel('2026-12-04T11:47:00Z', now), 'há 13 min')
  assert.equal(sinceLabel('2026-12-04T09:00:00Z', now), 'há 3 h')
  assert.equal(sinceLabel('2026-12-03T11:00:00Z', now), 'ontem')
  assert.equal(sinceLabel(null, now), 'sem registro')
  assert.equal(sinceLabel('lixo', now), 'sem registro')
})

test('capacidades agrupadas e legíveis', () => {
  assert.deepEqual(capabilityGroups(['remote_mouse', 'screen_preview', 'abrir_aplicativo', 'fechar_aplicativo', 'xyz']), ['Aplicativos', 'Mouse remoto', 'Tela', 'Outros'])
})

test('saudação por horário', () => {
  assert.equal(greeting(new Date(2026, 0, 1, 9)), 'Bom dia')
  assert.equal(greeting(new Date(2026, 0, 1, 15)), 'Boa tarde')
  assert.equal(greeting(new Date(2026, 0, 1, 21)), 'Boa noite')
})

test('navegação por voz só aceita comandos explícitos de tela', () => {
  assert.deepEqual(appDestination('Jarvis, abre os dispositivos'), { tab: 'devices' })
  assert.deepEqual(appDestination('mostra minhas tarefas'), { tab: 'more', page: 'tasks' })
  assert.deepEqual(appDestination('abre a tela de memória pra mim'), { tab: 'more', page: 'memory' })
  assert.deepEqual(appDestination('Abre os ajustes'), { tab: 'more', page: 'settings' })
  // Ações no PC e perguntas NUNCA viram navegação local.
  assert.equal(appDestination('abre o Spotify'), null)
  assert.equal(appDestination('abre o bloco de notas no PC'), null)
  assert.equal(appDestination('quais são minhas tarefas de hoje?'), null)
  assert.equal(appDestination('abre as tarefas do Google e cria uma nova'), null)
})

test('tarefas: junta jobs e lembretes, ignora testes e duplicatas, ativas primeiro', () => {
  const items = mergeTasks([
    { job_id: 'web-1', status: 'running', task_type: 'web_search', runner: 'cloud_search', payload: { goal: 'pneus' }, progress: 55, created_at: '2026-12-04T11:00:00Z' },
    { job_id: 'web-1', status: 'running', task_type: 'web_search' },
    { job_id: 'test-123', status: 'completed' },
    { job_id: 'job-2', status: 'failed', task_type: 'deep', runner: 'github_actions', error: 'sem planilha', created_at: '2026-12-04T11:30:00Z' },
    { job_id: 'job-3', status: 'completed', result: { summary: 'ok\nlinha 2' }, created_at: '2026-12-04T11:50:00Z' },
  ], [{ id: 't1', title: 'Ligar', status: 'pending', createdAt: '2026-12-04T10:00:00Z' }])
  assert.deepEqual(items.map(item => item.key), ['job:web-1', 'task:t1', 'job:job-3', 'job:job-2'])
  assert.equal(items[0].title, 'Pesquisa: pneus')
  assert.equal(items[0].percent, 55)
  assert.equal(items[0].origin, 'Nuvem')
  assert.equal(items[2].detail, 'ok')
  assert.equal(items[3].detail, 'sem planilha')
  assert.equal(items[3].status, 'failed')
})

test('código de pareamento: normaliza igual ao Core (hex, 16)', () => {
  assert.equal(normalizePairingCode('a1b2-c3d4 e5f6.0718'), 'A1B2C3D4E5F60718')
  assert.equal(normalizePairingCode('PAIRING_CODE=a1b2c3d4e5f60718'), 'A1B2C3D4E5F60718')
  assert.equal(normalizePairingCode('a1b2c3d4e5f6071899'), 'A1B2C3D4E5F60718')
})

test('erros do Core viram mensagens em português', () => {
  assert.equal(describeError(401, {}).unauthorized, true)
  assert.match(describeError(503, { error: 'cloudflare_free_tier_limit' }).message, /limite diário/)
  assert.match(describeError(502, {}).message, /indisponível/)
  assert.match(describeError(403, { error: 'owner_required' }).message, /dono/)
  assert.match(describeError(400, { detail: 'Contato ambíguo' }).message, /Contato ambíguo/)
  assert.match(describeError(400, { error: 'some_internal_code' }).message, /Falha/)
})

test('erros de voz amigáveis', () => {
  assert.match(friendlyVoiceError('TypeError: Failed to fetch'), /Sem conexão/)
  assert.match(friendlyVoiceError('NotAllowedError: Permission denied'), /microfone/)
  assert.equal(friendlyVoiceError('Voz indisponivel no Core.'), 'Voz indisponivel no Core.')
})

test('sessão: ignora vazia, inválida e expirada', () => {
  const store = (value: unknown) => ({ getItem: () => (value === undefined ? null : JSON.stringify(value)) })
  assert.equal(loadSession(store(undefined)), null)
  assert.equal(loadSession(store({ clientId: 'x', token: '' })), null)
  assert.equal(loadSession(store({ clientId: 'x', token: 't', expiresAt: '2000-01-01T00:00:00Z' })), null)
  assert.deepEqual(loadSession(store({ clientId: 'x', token: 't', expiresAt: '2999-01-01T00:00:00Z' })), { clientId: 'x', token: 't', expiresAt: '2999-01-01T00:00:00Z' })
  assert.equal(loadSession({ getItem: () => '{quebrado' }), null)
})

const stream = (chunks: string[]) => new ReadableStream<Uint8Array>({
  start(controller) { for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk)); controller.close() },
})

test('stream NDJSON: prévias, linhas quebradas no meio e resultado final', async () => {
  const previews: string[] = []
  const result = await readReplyStream(stream(['{"type":"preview","te', 'xt":"Ol"}\n{"type":"preview","text":"Olá"}\n', '{"type":"complete","result":{"message":{"id":"r","role":"assistant","text":"Olá!","at":"x"}}}']), text => previews.push(text))
  assert.deepEqual(previews, ['Ol', 'Olá'])
  assert.equal(result.message?.text, 'Olá!')
})

test('stream NDJSON: erro do Core e corte de conexão', async () => {
  await assert.rejects(readReplyStream(stream(['{"type":"error","status":429,"error":"x"}\n']), () => {}), (error: CoreError) => error.status === 429)
  await assert.rejects(readReplyStream(stream(['{"type":"preview","text":"a"}\n']), () => {}), /interrompida/)
  await assert.rejects(readReplyStream(stream(['nao-json\n']), () => {}), /corrompida/)
})
