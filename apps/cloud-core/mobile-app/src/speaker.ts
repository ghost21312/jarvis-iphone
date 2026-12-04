import { SpeakerInference } from '../../../../src/lib/speaker-inference'
import { api, post, type Session } from './api'

export class SpeakerMonitor {
  private inference = new SpeakerInference()
  private parts: Float32Array[] = []
  private count = 0
  private busy = false
  private enabled = false
  private generation = 0
  private embedding: number[] | null = null
  constructor(private session: Session) {}
  async start() {
    const body = await api(this.session, '/speaker/config')
    this.enabled = Boolean(body.configured)
    return this.enabled
  }
  push(samples: Float32Array) {
    if (!this.enabled || this.busy) return
    this.parts.push(samples); this.count += samples.length
    if (this.count < 48000) return
    const window = new Float32Array(this.count)
    let offset = 0; for (const part of this.parts) { window.set(part, offset); offset += part.length }
    this.parts = []; this.count = 0
    const energy = Math.sqrt(window.reduce((sum, x) => sum + x * x, 0) / window.length)
    if (energy < 0.008) { void this.clear(); return }
    this.busy = true; const generation = this.generation
    void this.inference.embed(window.slice(0, 64000)).then(async embedding => {
      if (generation === this.generation) { this.embedding = embedding; await post(this.session, '/identity/speaker', { embedding }) }
    }).catch(() => this.clear()).finally(() => { this.busy = false })
  }
  speechStart() { this.generation++; this.embedding = null; this.parts = []; this.count = 0; void this.clear() }
  currentEmbedding() { return this.embedding }
  async clear() { await post(this.session, '/identity/speaker', {}).catch(() => {}) }
  async stop() { this.enabled = false; this.generation++; this.embedding = null; this.parts = []; this.count = 0; this.inference.dispose(); await this.clear() }
}

/** Enrollment is explicit, bounded and never stores raw recordings. */
export async function recordSpeakerSample(): Promise<Float32Array> {
  const native = (window as any).Capacitor?.Plugins?.JarvisNative
  if (native?.startNativeCapture) {
    const chunks: Float32Array[] = []
    const listener = await native.addListener('audioChunk', (event: any) => {
      const bytes = Uint8Array.from(atob(event.data), c => c.charCodeAt(0)), data = new DataView(bytes.buffer)
      chunks.push(Float32Array.from({ length: bytes.length / 2 }, (_, i) => data.getInt16(i * 2, true) / 32768))
    })
    try {
      await native.configureVoiceSession(); await native.startNativeCapture()
      await new Promise(resolve => setTimeout(resolve, 4000))
      const samples = new Float32Array(chunks.reduce((sum, c) => sum + c.length, 0)); let offset = 0
      for (const chunk of chunks) { samples.set(chunk, offset); offset += chunk.length }
      return samples.slice(0, 64000)
    } finally { await native.stopNativeCapture(); await listener.remove(); await native.stopVoiceSession() }
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
  const context = new AudioContext({ sampleRate: 16000 }), samples: Float32Array[] = []
  const source = context.createMediaStreamSource(stream), capture = context.createScriptProcessor(1024, 1, 1), silence = context.createGain()
  silence.gain.value = 0
  capture.onaudioprocess = event => {
    const input = event.inputBuffer.getChannelData(0), ratio = context.sampleRate / 16000
    samples.push(Float32Array.from({ length: Math.floor(input.length / ratio) }, (_, i) => input[Math.floor(i * ratio)]))
  }
  try {
    source.connect(capture); capture.connect(silence); silence.connect(context.destination); await context.resume()
    await new Promise(resolve => setTimeout(resolve, 4000))
    const result = new Float32Array(samples.reduce((sum, x) => sum + x.length, 0)); let offset = 0
    for (const sample of samples) { result.set(sample, offset); offset += sample.length }
    return result.slice(0, 64000)
  } finally { capture.disconnect(); source.disconnect(); stream.getTracks().forEach(track => track.stop()); await context.close() }
}
