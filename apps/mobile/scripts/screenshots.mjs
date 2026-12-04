#!/usr/bin/env node
/**
 * Screenshots do app contra o Core SIMULADO (scripts/mock-core.mjs), em tamanho
 * de iPhone 14 Pro. Uso: npm run build && node scripts/screenshots.mjs [pasta]
 * A chamada de voz usa um WebSocket falso do Gemini Live: nada sai para a rede.
 */
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const out = process.argv[2] || fileURLToPath(new URL('../screenshots/', import.meta.url))
await mkdir(out, { recursive: true })

async function withMock(port, flags, run) {
  const server = spawn(process.execPath, [fileURLToPath(new URL('./mock-core.mjs', import.meta.url)), String(port), ...flags], { stdio: ['ignore', 'pipe', 'inherit'] })
  await new Promise((resolve, reject) => { server.stdout.once('data', resolve); server.once('exit', reject) })
  try { await run(`http://127.0.0.1:${port}`) } finally { server.kill() }
}

const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
const errors = []
async function phone(base, { paired = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'pt-BR', permissions: ['microphone'] })
  if (paired) await context.addInitScript(() => {
    localStorage.setItem('jarvis.cloud.session', JSON.stringify({ clientId: 'iphone-mock', token: 'mock-token', expiresAt: new Date(Date.now() + 25 * 86400_000).toISOString() }))
    localStorage.setItem('jarvis.mobile.chat-id', 'chat-1')
  })
  // Garante que nada sai para a internet: só o Core simulado local responde.
  await context.route(url => !/^http:\/\/127\.0\.0\.1[:/]/.test(url.href), route => route.abort())
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await fakeLive(page) // registrado ANTES de carregar: nada sai para o Gemini real
  await page.goto(base)
  return page
}
const tone = (() => { // 2,5 s de PCM 24 kHz (tom suave) para o Jarvis "falar"
  const samples = new Int16Array(24000 * 2.5)
  for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(i / 24000 * 2 * Math.PI * 180) * 2500 * Math.sin(i / samples.length * Math.PI)
  return Buffer.from(samples.buffer).toString('base64')
})()
async function fakeLive(page) {
  await page.routeWebSocket(/generativelanguage/, ws => {
    ws.onMessage(raw => {
      if (!String(raw).includes('"setup"')) return
      ws.send(JSON.stringify({ setupComplete: {} }))
      setTimeout(() => ws.send(JSON.stringify({ serverContent: { inputTranscription: { text: 'Jarvis, qual a previsão do tempo pra hoje em São Paulo?' } } })), 600)
      setTimeout(() => ws.send(JSON.stringify({ serverContent: {
        outputTranscription: { text: 'Céu parcialmente nublado em São Paulo, máxima de 29 graus e chance de chuva no fim da tarde, senhor.' },
        modelTurn: { parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: tone } }] },
      } })), 1000)
    })
  })
}
const shot = (page, name) => page.screenshot({ path: `${out}/${name}.png` })
const settle = (page, ms = 900) => page.waitForTimeout(ms)

await withMock(8791, [], async base => {
  const pairing = await phone(base, { paired: false })
  await settle(pairing); await pairing.fill('input', 'a1b2c3d4e5f60718'); await shot(pairing, '01-pareamento')
  await pairing.context().close()

  const page = await phone(base)
  await page.waitForSelector('text=mecânico'); await settle(page, 1200); await shot(page, '02-conversa')
  await page.getByLabel('Mensagem').fill('Abre o Spotify no PC')
  await page.getByLabel('Enviar').click(); await page.waitForTimeout(350); await shot(page, '03-conversa-respondendo')
  await page.waitForSelector('text=resposta simulada'); await settle(page, 500)
  await page.getByLabel('Mais opções').click(); await settle(page, 400); await shot(page, '04-conversa-opcoes')
  await page.getByRole('dialog', { name: 'Opções' }).click({ position: { x: 20, y: 20 } }); await settle(page, 300)
  await page.getByLabel('Painel do Jarvis').click(); await page.waitForSelector('text=Conectado'); await settle(page, 1200); await shot(page, '05-painel')
  await page.getByRole('button', { name: 'Mais' }).click(); await settle(page, 400); await shot(page, '06-mais')
  await page.getByRole('button', { name: /Dispositivos/ }).click(); await page.waitForSelector('text=Ligado e conectado'); await settle(page); await shot(page, '07-dispositivos')
  await page.getByRole('button', { name: 'Mais' }).click(); await page.getByRole('button', { name: /Tarefas/ }).click(); await page.waitForSelector('text=pneus'); await settle(page); await shot(page, '08-tarefas')
  await page.getByLabel('Voltar').click(); await page.getByRole('button', { name: /Memória/ }).click(); await page.waitForSelector('text=sedã'); await settle(page); await shot(page, '09-memoria')
  await page.getByLabel('Voltar').click(); await page.getByRole('button', { name: /Ajustes/ }).click(); await settle(page); await shot(page, '10-ajustes')

  // Ligação com Gemini Live falso: chamando → atende → conversa → encerra.
  await page.getByRole('button', { name: 'Início' }).click(); await settle(page, 400)
  await page.getByLabel('Ligar para o Jarvis').click()
  await page.waitForTimeout(500); await shot(page, '11-ligando')
  await page.waitForSelector('text=/^0:0\\d|^00:0\\d/', { timeout: 10_000 }).catch(() => {})
  await settle(page, 2600); await shot(page, '12-chamada')
  await page.getByLabel('Minimizar chamada').click(); await settle(page, 600); await shot(page, '13-chamada-minimizada')
  await page.getByLabel('Voltar para a chamada').first().click(); await settle(page, 300)
  await page.getByLabel('Encerrar chamada').click(); await page.waitForSelector('text=Chamada encerrada'); await settle(page, 500); await shot(page, '14-chamada-encerrada')
  await page.context().close()
})

await withMock(8792, ['--pc-offline'], async base => {
  const page = await phone(base)
  await page.getByLabel('Painel do Jarvis').click(); await page.waitForSelector('text=Desconectado'); await settle(page, 1200); await shot(page, '15-painel-pc-offline')
  await page.getByRole('button', { name: 'Mais' }).click(); await page.getByRole('button', { name: /Dispositivos/ }).click(); await settle(page); await shot(page, '16-dispositivos-pc-offline')
  await page.context().close()
})

await browser.close()
const relevant = errors.filter(text => !/favicon|ERR_|Failed to load resource|speaker|onnx|wasm/i.test(text))
console.log('SCREENSHOTS_OK', out, relevant.length ? '\nERROS:\n' + relevant.join('\n') : '(sem erros de console)')
