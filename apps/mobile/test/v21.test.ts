import { test } from 'node:test'
import assert from 'node:assert/strict'
import { collectTurn, summarizeCall, saveCallCard, loadCallCards, type CallTurn } from '../src/core/callLog.ts'
import { ringSamples, RING_PERIOD_S } from '../src/core/ringtone.ts'
import { needsIpa, parseLatest } from '../src/core/updates.ts'
import { deadline, health } from '../src/core/client.ts'
import { appDestination } from '../src/core/navigation.ts'

const memory = () => { const data = new Map<string, string>(); return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } } as unknown as Storage }

test('ligação: legendas viram trocas e resumo curto', () => {
  let turns: CallTurn[] = []
  turns = collectTurn(turns, 'heard', 'Jarvis')
  turns = collectTurn(turns, 'heard', 'Jarvis, abre o Spotify')
  turns = collectTurn(turns, 'spoken', 'Abrindo o Spotify no PC, senhor.')
  turns = collectTurn(turns, 'heard', 'Valeu')
  assert.equal(turns.length, 2)
  assert.equal(turns[0].heard, 'Jarvis, abre o Spotify')
  const summary = summarizeCall(turns)
  assert.match(summary, /Você: “Jarvis, abre o Spotify”/)
  assert.match(summary, /Jarvis: “Abrindo o Spotify no PC, senhor\.”/)
  assert.match(summary, /2 trocas/)
  assert.equal(summarizeCall([]), 'Ligação sem conversa.')
  assert.ok(summarizeCall([{ heard: 'x'.repeat(300), spoken: '' }]).length < 120)
})

test('cartões de chamada: salvam, substituem pelo id e ignoram lixo', () => {
  const storage = memory()
  storage.setItem('jarvis.mobile.call-cards', '{quebrado')
  assert.deepEqual(loadCallCards(storage), [])
  const card = { id: 'c1', chatId: 'chat-1', at: '2026-12-04T12:00:00Z', durationMs: 65_000, summary: 'oi', turns: 1 }
  saveCallCard(card, storage); saveCallCard({ ...card, summary: 'novo' }, storage)
  const cards = loadCallCards(storage)
  assert.equal(cards.length, 1); assert.equal(cards[0].summary, 'novo')
})

test('toque de chamada: som limitado, sem estourar e com pausa', () => {
  const samples = ringSamples(24_000)
  assert.equal(samples.length, Math.round(RING_PERIOD_S * 24_000))
  const peak = samples.reduce((max, value) => Math.max(max, Math.abs(value)), 0)
  assert.ok(peak > 0.1 && peak < 1, 'pico ' + peak)
  const tail = samples.slice(Math.round(1.6 * 24_000))
  assert.ok(tail.every(value => Math.abs(value) < 0.01), 'termina em silêncio')
})

test('atualização: só pede IPA quando a parte nativa mudou', () => {
  const latest = parseLatest({ version: '2.1.0', build: 9, nativeApi: 2, ipaUrl: 'https://github.com/ghost21312/jarvis-iphone/releases/download/ipa-latest/JARVIS.ipa' })
  assert.ok(latest)
  assert.equal(needsIpa({ version: '2.0.0', build: 1, nativeApi: 1, webBuild: '' }, latest!), true)
  assert.equal(needsIpa({ version: '2.1.0', build: 9, nativeApi: 2, webBuild: '' }, latest!), false)
  assert.equal(parseLatest({ build: 9, nativeApi: 2, ipaUrl: 'https://evil.example/x.ipa' }), null)
  assert.equal(parseLatest(null), null)
})

test('prazo: cancela por tempo e repassa cancelamento do chamador', async () => {
  const timed = deadline(undefined, 10)
  await new Promise(resolve => setTimeout(resolve, 30))
  assert.equal(timed.aborted, true)
  assert.equal((timed.reason as Error).name, 'TimeoutError')
  const parent = new AbortController()
  const child = deadline(parent.signal, 10_000)
  parent.abort()
  assert.equal(child.aborted, true)
})

test('saúde do Core: 401 conta como de pé, erro de rede como fora', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = (async () => new Response('{}', { status: 401 })) as typeof fetch
    assert.equal((await health(null)).ok, true)
    globalThis.fetch = (async () => new Response('{}', { status: 503 })) as typeof fetch
    assert.equal((await health(null)).ok, false)
    globalThis.fetch = (async () => { throw new TypeError('Load failed') }) as typeof fetch
    assert.equal((await health(null)).ok, false)
  } finally { globalThis.fetch = original }
})

test('navegação: "início" agora é a conversa e "painel" o painel', () => {
  assert.deepEqual(appDestination('abre o início'), { tab: 'chat' })
  assert.deepEqual(appDestination('mostra o painel'), { tab: 'home' })
})

test('versão nativa: Info.plist e package.json andam juntos', async () => {
  const { readFile } = await import('node:fs/promises')
  const plist = await readFile(new URL('../ios/App/App/Info.plist', import.meta.url), 'utf8')
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const api = Number(/<key>JarvisNativeAPI<\/key>\s*<integer>(\d+)<\/integer>/.exec(plist)?.[1])
  assert.equal(api, pkg.jarvisNativeApi, 'mudou o Swift? suba JarvisNativeAPI nos dois lugares')
})
