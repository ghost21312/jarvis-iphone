#!/usr/bin/env node
/**
 * Gera o manifesto da interface publicada para atualização automática.
 * Uso: node scripts/web-manifest.mjs <pasta-dist> <build> > web.json
 * Cada arquivo leva SHA-256 e tamanho; o app confere antes de usar.
 */
import { createHash } from 'node:crypto'
import { readFile, readdir, stat } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const [dir, build] = process.argv.slice(2)
const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
async function walk(folder) {
  const out = []
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const full = join(folder, entry.name)
    if (entry.isDirectory()) out.push(...await walk(full))
    else out.push(full)
  }
  return out
}
const files = []
for (const full of (await walk(dir)).sort()) {
  const data = await readFile(full)
  files.push({ path: relative(dir, full).split(sep).join('/'), sha256: createHash('sha256').update(data).digest('hex'), bytes: (await stat(full)).size })
}
if (!files.some(file => file.path === 'index.html')) throw new Error('dist sem index.html')
process.stdout.write(JSON.stringify({ webBuild: Number(build), version: pkg.version, minNativeApi: pkg.jarvisNativeApi, files }, null, 1) + '\n')
