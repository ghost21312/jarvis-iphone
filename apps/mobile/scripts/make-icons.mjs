#!/usr/bin/env node
/**
 * Gera o ícone (1024) e a splash (2732) do app com o orbe do Jarvis
 * (mesmo desenho da interface). Uso: node scripts/make-icons.mjs
 */
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const assets = fileURLToPath(new URL('../ios/App/App/Assets.xcassets/', import.meta.url))

const html = (size, scale, background) => `<!doctype html><html><body style="margin:0;background:${background}">
<canvas id="c" width="${size}" height="${size}"></canvas><script>
const c = document.getElementById('c').getContext('2d'), S = ${size}, m = S / 2, r = S * ${scale} / 2
const rgba = (k, a) => 'rgba(' + k.join(',') + ',' + a + ')'
const bg = c.createRadialGradient(m, S * .2, 0, m, m, S * .8)
bg.addColorStop(0, '#16204a'); bg.addColorStop(.6, '#080b18'); bg.addColorStop(1, '#05070c')
c.fillStyle = bg; c.fillRect(0, 0, S, S)
const halo = c.createRadialGradient(m, m, r * .6, m, m, r * 1.6)
halo.addColorStop(0, 'rgba(70,150,255,.45)'); halo.addColorStop(.5, 'rgba(130,100,255,.14)'); halo.addColorStop(1, 'rgba(0,0,0,0)')
c.fillStyle = halo; c.fillRect(0, 0, S, S)
c.save(); c.beginPath(); c.arc(m, m, r, 0, Math.PI * 2); c.clip()
const base = c.createRadialGradient(m, m - r * .2, r * .1, m, m, r)
base.addColorStop(0, '#2a5fc0'); base.addColorStop(1, '#2a2a8a')
c.fillStyle = base; c.fillRect(m - r, m - r, r * 2, r * 2)
c.globalCompositeOperation = 'lighter'
const lights = [[[64,156,255],-.45,-.2],[[56,225,255],.25,-.35],[[140,100,255],.35,.3],[[40,110,230],-.3,.38]]
for (const [k, dx, dy] of lights) {
  const x = m + dx * r, y = m + dy * r, g = c.createRadialGradient(x, y, 0, x, y, r * .9)
  g.addColorStop(0, rgba(k, .8)); g.addColorStop(.55, rgba(k, .28)); g.addColorStop(1, rgba(k, 0))
  c.fillStyle = g; c.fillRect(m - r, m - r, r * 2, r * 2)
}
c.globalCompositeOperation = 'source-over'
const rim = c.createRadialGradient(m, m, r * .78, m, m, r)
rim.addColorStop(0, 'rgba(150,230,255,0)'); rim.addColorStop(1, 'rgba(190,240,255,.55)')
c.fillStyle = rim; c.fillRect(m - r, m - r, r * 2, r * 2)
const shine = c.createRadialGradient(m - r * .3, m - r * .42, 0, m - r * .3, m - r * .42, r * .55)
shine.addColorStop(0, 'rgba(255,255,255,.35)'); shine.addColorStop(1, 'rgba(255,255,255,0)')
c.fillStyle = shine; c.fillRect(m - r, m - r, r * 2, r * 2)
c.restore()
</script></body></html>`

const browser = await chromium.launch()
async function render(size, scale, file, background) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 })
  await page.setContent(html(size, scale, background))
  await page.locator('#c').screenshot({ path: file, omitBackground: false })
  await page.close()
}
await render(1024, .62, assets + 'AppIcon.appiconset/AppIcon-512@2x.png', '#05070c')
for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
  await render(2732, .22, assets + 'Splash.imageset/' + name, '#05070c')
}
await browser.close()
console.log('ICONS_OK')
