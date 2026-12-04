/** A second echo check for Safari/WebAudio. Audio is retained only in
 * memory for a few seconds. It never records or uploads the microphone.
 * Browser AEC remains primary; this only rejects strongly correlated
 * residual playback leakage, allowing unrelated foreground speech through.
 */
export class PlaybackEchoReference {
  private chunks: { start: number; samples: Float32Array }[] = []
  enqueue(source: Float32Array, rate: number, start: number) {
    if (!source.length || !(rate > 0)) return
    const len = Math.ceil(source.length * 16000 / rate)
    const samples = new Float32Array(len)
    for (let i = 0; i < len; i++) {
      const j = i * rate / 16000
      const index = Math.min(source.length - 1, Math.floor(j))
      const fract = j - index
      samples[i] = source[index] * (1 - fract) + source[Math.min(source.length - 1, index + 1)] * fract
    }
    this.chunks.push({ start, samples })
    this.chunks = this.chunks.filter(c => c.start + c.samples.length / 16000 >= start - 3)
  }
  looksLikeEcho(mic: Int16Array, now: number): boolean {
    if (mic.length < 120 || !this.chunks.length) return false
    const frames = this.chunks.filter(c => c.start <= now + .25 && c.start + c.samples.length / 16000 >= now - .55)
    if (!frames.length) return false
    let inputEnergy = 0
    for (let i = 0; i < mic.length; i += 8) inputEnergy += (mic[i] / 32768) ** 2
    if (inputEnergy < 0.006) return false
    const startTime = now - mic.length / 16000
    let best = 0
    for (const chunk of frames) {
      // Latency of speaker+mic loopback varies across iPhone routes.
      // Search a broad bounded window; never infer echo from amplitude alone.
      for (let delay = -.28; delay <= .16; delay += .016) {
        const offset = Math.round((startTime + delay - chunk.start) * 16000)
        let dot = 0, outputEnergy = 0, matched = 0
        for (let i = 0; i < mic.length; i += 8) {
          const index = offset + i
          if (index < 0 || index >= chunk.samples.length) continue
          const value = chunk.samples[index]
          dot += (mic[i] / 32768) * value
          outputEnergy += value * value
          matched++
        }
        if (matched < Math.max(12, mic.length / 8 * .72) || outputEnergy < 0.0003) continue
        const match = Math.abs(dot) / Math.sqrt(inputEnergy * outputEnergy)
        if (match > best) best = match
        if (best >= .78) return true
      }
    }
    return false
  }
  reset() { this.chunks.length = 0 }
}
