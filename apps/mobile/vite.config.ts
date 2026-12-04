import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// O motor de voz (eco, VAD, Gemini Live nativo e reconhecimento do dono) é o
// mesmo já validado no Core: importado de apps/cloud-core/mobile-app/src, sem
// cópia. As dependências dele são resolvidas a partir DESTE pacote para o CI
// precisar de um único `npm ci`.
const pkg = JSON.parse(readFileSync(here('./package.json'), 'utf8'))

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_BUILD__: JSON.stringify(process.env.JARVIS_BUILD_NUMBER || 'dev'),
    __APP_COMMIT__: JSON.stringify((process.env.GITHUB_SHA || 'local').slice(0, 7)),
  },
  plugins: [react(), {
    // O ORT carrega o runtime WASM por wasmPaths; o fallback emitido é enorme e não é usado.
    name: 'drop-unused-wasm',
    generateBundle(_options, bundle) { for (const name of Object.keys(bundle)) if (name.endsWith('.wasm')) delete bundle[name] },
  }],
  resolve: {
    alias: {
      '@engine': here('../cloud-core/mobile-app/src'),
      '@google/genai': here('./node_modules/@google/genai/dist/web/index.mjs'),
      '@huggingface/transformers': here('./node_modules/@huggingface/transformers/dist/transformers.web.js'),
    },
    dedupe: ['react', 'react-dom'],
  },
  optimizeDeps: { include: ['@huggingface/transformers'] },
  worker: { format: 'es' },
  build: { outDir: 'dist', emptyOutDir: true, target: 'safari15', chunkSizeWarningLimit: 1500 },
  server: {
    host: '127.0.0.1',
    port: 5180,
    fs: { allow: [here('../../')] },
    proxy: { '/agents': { target: process.env.JARVIS_CORE_URL || 'http://127.0.0.1:8787', changeOrigin: true } },
  },
})
