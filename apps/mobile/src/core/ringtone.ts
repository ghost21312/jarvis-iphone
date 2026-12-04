/**
 * Toque de "chamando" próprio do Jarvis, sintetizado na hora: dois toques
 * curtos de sino suave (quinta ascendente) e uma pausa, repetidos até a
 * chamada ser atendida. Toca por WebAudio só ANTES da voz conectar; para no
 * instante em que o Live atende, então não disputa o áudio com o motor nativo.
 */
export const RING_PERIOD_S = 2.2
const NOTES = [{ at: 0, freq: 659.25 }, { at: 0.2, freq: 987.77 }, { at: 0.55, freq: 659.25 }, { at: 0.75, freq: 987.77 }]

/** Amostras do toque (Float32, -1..1) para um ciclo. Exportado para teste. */
export function ringSamples(rate = 24_000): Float32Array {
  const out = new Float32Array(Math.round(RING_PERIOD_S * rate))
  for (const note of NOTES) {
    const start = Math.round(note.at * rate), length = Math.round(0.32 * rate)
    for (let i = 0; i < length && start + i < out.length; i++) {
      const t = i / rate
      const envelope = Math.min(1, t / 0.008) * Math.exp(-t * 9)
      const tone = Math.sin(2 * Math.PI * note.freq * t) * 0.7 + Math.sin(2 * Math.PI * note.freq * 2 * t) * 0.18 + Math.sin(2 * Math.PI * note.freq * 3.01 * t) * 0.06
      out[start + i] += tone * envelope * 0.32
    }
  }
  return out
}

export function startRingtone(): () => void {
  const Context = (window as any).AudioContext || (window as any).webkitAudioContext
  if (!Context) return () => {}
  let ctx: AudioContext | null = null
  let timer: ReturnType<typeof setInterval> | null = null
  try {
    ctx = new Context() as AudioContext
    const rate = ctx.sampleRate
    const samples = ringSamples(rate)
    const buffer = ctx.createBuffer(1, samples.length, rate)
    buffer.getChannelData(0).set(samples)
    const play = () => {
      if (!ctx) return
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.start()
    }
    void ctx.resume().catch(() => {})
    play()
    timer = setInterval(play, RING_PERIOD_S * 1000)
  } catch { /* sem som de chamada: segue a chamada normalmente */ }
  return () => {
    if (timer) clearInterval(timer)
    timer = null
    const current = ctx
    ctx = null
    void current?.close().catch(() => {})
  }
}
