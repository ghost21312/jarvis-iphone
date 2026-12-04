/** Foreground speech focus for hands-free voice on mobile browsers.
 *
 * Browser acoustic echo cancellation / voiceIsolation runs FIRST. This is a
 * lightweight second-stage near-field energy/noise gate. It is NOT speaker
 * identification: another loud, nearby person or TV may still pass.
 *
 * Incoming PCM is 16kHz mono. We send silence rather than closing the
 * microphone, preserving full-duplex Gemini Live and uninterrupted playback.
 */
export class ForegroundSpeechGate {
  private floor = 0.004
  private evidenceMs = 0
  private quietMs = 0
  private active = false
  private lastForegroundMs = -Infinity
  private readonly preroll: Int16Array[] = []
  private prerollCount = 0
  private observed = 0
  private previousInput = 0
  private previousOutput = 0
  constructor(private clock = () => performance.now()) {}

  filter(pcm: Int16Array): Int16Array[] {
    if (pcm.length === 0) return []
    // Remove DC and low-frequency rumble before detecting speech. Persistent
    // filter state prevents clicks at packet boundaries; cutoff is 80 Hz at 16 kHz.
    const filtered = new Int16Array(pcm.length)
    for (let i = 0; i < pcm.length; i++) {
      const value = 0.96907 * (this.previousOutput + pcm[i] - this.previousInput)
      this.previousInput = pcm[i]; this.previousOutput = value
      filtered[i] = Math.max(-32768, Math.min(32767, Math.round(value)))
    }
    pcm = filtered
    const durationMs = pcm.length / 16
    this.observed += durationMs
    let sum = 0
    for (let i = 0; i < pcm.length; i++) {
      const s = pcm[i] / 32768
      sum += s * s
    }
    const rms = Math.sqrt(sum / pcm.length)
    // Estimate quiet/ambient floor primarily during low-energy frames; don't
    // let an ongoing utterance lift the threshold and chop the user's sentence.
    if (!this.active && rms < Math.max(0.018, this.floor * 2)) {
      this.floor += (Math.min(0.025, rms) - this.floor) * 0.016
    } else if (!this.active) {
      this.floor += (Math.min(0.020, rms) - this.floor) * 0.0005
    }
    this.floor = Math.max(0.0025, Math.min(0.025, this.floor))
    // Near-field speech should dominate a stable room/background by > 7 dB.
    // The absolute minimum is purposely conservative; in quiet rooms, audible
    // speech usually clears it without an explicit wake phrase.
    const threshold = Math.max(0.0105, this.floor * 2.35)
    const foreground = rms >= (this.active ? threshold * 0.68 : threshold)
    if (this.active) {
      if (foreground) {
        this.quietMs = 0
        this.lastForegroundMs = this.clock()
      } else this.quietMs += durationMs
      if (this.quietMs <= 450) return [pcm]
      this.active = false
      this.evidenceMs = this.quietMs = 0
    }
    // 192 ms of pre-roll preserves the first syllable of a barge-in.
    this.preroll.push(pcm)
    this.prerollCount += pcm.length
    while (this.prerollCount > 3200 && this.preroll.length > 1) {
      this.prerollCount -= this.preroll.shift()!.length
    }
    // 100-140 ms of reliable foreground speech before releasing PCM.
    this.evidenceMs = foreground
      ? Math.min(400, this.evidenceMs + durationMs)
      : Math.max(0, this.evidenceMs - durationMs * 1.5)
    if (this.evidenceMs >= 120) {
      this.active = true
      this.lastForegroundMs = this.clock()
      this.quietMs = 0
      const result = this.preroll.splice(0)
      this.prerollCount = 0
      return result
    }
    return [new Int16Array(pcm.length)]
  }

  recentSpeech(windowMs = 650) {
    return this.clock() - this.lastForegroundMs <= windowMs
  }
  reset() {
    this.previousInput = this.previousOutput = 0
    this.floor = 0.004
    this.evidenceMs = this.quietMs = this.observed = this.prerollCount = 0
    this.active = false
    this.lastForegroundMs = -Infinity
    this.preroll.length = 0
  }
}
