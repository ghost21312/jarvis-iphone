import { AutoModel, AutoProcessor, env } from '@huggingface/transformers'
import { normalizeEmbedding, SPEAKER_MODEL, SPEAKER_REVISION } from '../../packages/voice-identity/src/matcher'

env.allowLocalModels = false
env.backends.onnx.wasm!.numThreads = 1
env.backends.onnx.wasm!.wasmPaths = {
  mjs: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/ort-wasm-simd-threaded.mjs',
  wasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/ort-wasm-simd-threaded.wasm',
}
let engine: Promise<{ processor: any; model: any }> | null = null
let busy = false
self.onmessage = async (event: MessageEvent<{ id: number; samples: Float32Array }>) => {
  const { id, samples } = event.data
  if (busy) { self.postMessage({ id, error: 'speaker_worker_busy' }); return }
  busy = true
  try {
    if (samples.length < 32000 || samples.length > 128000) throw new Error('speaker_audio_requires_2_to_8_seconds')
    engine ??= Promise.all([
      AutoProcessor.from_pretrained(SPEAKER_MODEL, { revision: SPEAKER_REVISION }),
      AutoModel.from_pretrained(SPEAKER_MODEL, { revision: SPEAKER_REVISION, dtype: 'q8', device: 'wasm' }),
    ]).then(([processor, model]) => ({ processor, model })).catch(error => { engine = null; throw error })
    const { processor, model } = await engine
    const { embeddings } = await model(await processor(samples))
    self.postMessage({ id, embedding: normalizeEmbedding(Array.from(embeddings.data)) })
  } catch (error) { self.postMessage({ id, error: error instanceof Error ? error.message : String(error) }) }
  finally { busy = false }
}
