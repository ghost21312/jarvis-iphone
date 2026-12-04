#!/usr/bin/env node
/**
 * Gera o ícone (1024) e a splash (2732) do app a partir do mesmo desenho do
 * núcleo usado na interface. Uso: node scripts/make-icons.mjs
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const assets = fileURLToPath(new URL('../ios/App/App/Assets.xcassets/', import.meta.url))

const html = (size, scale, background) => `<!doctype html><html><body style="margin:0;background:${background}">
<canvas id="c" width="${size}" height="${size}"></canvas><script>
const c = document.getElementById('c').getContext('2d'), S = ${size}, k = ${scale}, m = S / 2, rgb = '95,212,255'
const bg = c.createRadialGradient(m, m, 0, m, m, S * .75)
bg.addColorStop(0, '#0b2a3d'); bg.addColorStop(.55, '#04121c'); bg.addColorStop(1, '#010509')
c.fillStyle = bg; c.fillRect(0, 0, S, S)
const R = S * k
const halo = c.createRadialGradient(m, m, R * .05, m, m, R * .5)
halo.addColorStop(0, 'rgba(' + rgb + ',.45)'); halo.addColorStop(.4, 'rgba(' + rgb + ',.10)'); halo.addColorStop(1, 'rgba(0,0,0,0)')
c.fillStyle = halo; c.fillRect(0, 0, S, S)
function ring(r, w, a, n, gap, off) {
  c.lineWidth = w; c.strokeStyle = 'rgba(' + rgb + ',' + a + ')'
  const step = Math.PI * 2 / n
  for (let i = 0; i < n; i++) { c.beginPath(); c.arc(m, m, r, off + i * step, off + (i + 1) * step - gap); c.stroke() }
}
ring(R * .44, R * .012, .7, 3, .5, -.3)
ring(R * .40, R * .004, .45, 60, .06, 0)
c.shadowColor = 'rgba(' + rgb + ',1)'; c.shadowBlur = R * .04
c.beginPath(); c.arc(m, m, R * .33, 0, Math.PI * 2); c.lineWidth = R * .008; c.strokeStyle = 'rgba(' + rgb + ',.85)'; c.stroke()
c.shadowBlur = 0
ring(R * .25, R * .022, .9, 6, .35, .2)
ring(R * .205, R * .004, .55, 24, .08, 0)
const core = R * .14
c.beginPath()
for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + Math.PI / 6; const x = m + Math.cos(a) * core, y = m + Math.sin(a) * core; i ? c.lineTo(x, y) : c.moveTo(x, y) }
c.closePath()
const fill = c.createRadialGradient(m, m, 0, m, m, core)
fill.addColorStop(0, 'rgba(255,255,255,1)'); fill.addColorStop(.45, 'rgba(' + rgb + ',.9)'); fill.addColorStop(1, 'rgba(' + rgb + ',.2)')
c.fillStyle = fill; c.shadowColor = 'rgba(' + rgb + ',1)'; c.shadowBlur = R * .08; c.fill(); c.shadowBlur = 0
c.lineWidth = R * .006; c.strokeStyle = 'rgba(' + rgb + ',1)'; c.stroke()
</script></body></html>`

const browser = await chromium.launch()
async function render(size, scale, file, background) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 })
  await page.setContent(html(size, scale, background))
  await page.locator('#c').screenshot({ path: file, omitBackground: false })
  await page.close()
}
await render(1024, .98, assets + 'AppIcon.appiconset/AppIcon-512@2x.png', '#02060a')
for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
  await render(2732, .34, assets + 'Splash.imageset/' + name, '#02060a')
}
await browser.close()
console.log('ICONS_OK')
