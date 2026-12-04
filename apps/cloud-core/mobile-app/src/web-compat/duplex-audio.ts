/** Small, synchronous WebAudio helpers. Never store, upload or persist PCM. */
export class DuplexMicGate {
  private floor = 0.006
  private evidenceMs = 0
  private quietMs = 0
  private open = false
  private lastSpeechMs = -Infinity
  private readonly preroll: Int16Array[] = []
  private prerollSamples = 0
  constructor(private clock = () => performance.now()) {}

  /** Before/after AEC gating: always return audio frames (silence is 0 PCM).
   * Retain 220ms of pre-roll so a legitimate barge-in does not lose syllables.
   */
  filter(pcm: Int16Array, playing: boolean, outputRms: number): Int16Array[] {
    if (!pcm.length) return []
    const duration = pcm.length / 16
    let sum = 0
    for (let i = 0; i < pcm.length; i++) sum += (pcm[i] / 32768) ** 2
    const rms = Math.sqrt(sum / pcm.length)
    if (!playing) {
      this.floor = Math.max(0.003, Math.min(0.03, this.floor * 0.99 + Math.min(rms, 0.03) * 0.01))
      this.evidenceMs = 0
      this.quietMs = 0
      this.open = false
      this.preroll.length = 0
      this.prerollSamples = 0
      return [pcm]
    }
    // During assistant playback microphone AEC normally removes its own audio.
    // Guard low-level residual echo and TV/background before the provider VAD.
    const threshold = Math.max(0.023, this.floor * 3.5, Math.min(0.08, outputRms * 0.5))
    const vocal = rms >= threshold
    this.evidenceMs = vocal ? Math.min(400, this.evidenceMs + duration) : Math.max(0, this.evidenceMs - duration * 1.8)
    if (this.open) {
      if (vocal) { this.lastSpeechMs = this.clock(); this.quietMs = 0 }
      else this.quietMs += duration
      if (this.quietMs > 380) {
        this.open = false
        this.evidenceMs = 0
        this.quietMs = 0
      } else return [pcm]
    }
    this.preroll.push(pcm)
    this.prerollSamples += pcm.length
    while (this.prerollSamples > 3520 && this.preroll.length > 1) {
      this.prerollSamples -= this.preroll.shift()!.length
    }
    if (this.evidenceMs >= 125) {
      this.open = true
      this.quietMs = 0
      this.lastSpeechMs = this.clock()
      const frames = this.preroll.splice(0)
      this.prerollSamples = 0
      return frames
    }
    return [new Int16Array(pcm.length)]
  }

  // Acoustic evidence is NOT proof of speaker identity.
  recentSpeechEvidence(windowMs = 650): boolean {
    return this.clock() - this.lastSpeechMs <= windowMs
  }
  reset() {
    this.evidenceMs = this.quietMs = this.prerollSamples = 0
    this.lastSpeechMs = -Infinity
    this.open = false
    this.preroll.length = 0
  }
}

/** A conservative, slow envelope normalizer. Do not track single syllables:
 * fast gain riding creates the 1-second "volume waves" being reported.
 */
export class SlowPlaybackLeveler {
  private envelope = 0.105
  private gain = 1
  readonly maximumGain = 1.23
  analyze(channel: Float32Array, sampleRate: number): { gain: number; rms: number } {
    let sum = 0
    for (let i = 0; i < channel.length; i++) sum += channel[i] ** 2
    const rms = Math.sqrt(sum / Math.max(1, channel.length))
    if (rms >= 0.018) {
      const duration = channel.length / Math.max(1, sampleRate)
      const alpha = 1 - Math.exp(-duration / 2.8)
      this.envelope += (Math.min(0.25, rms) - this.envelope) * alpha
      const target = Math.max(0.81, Math.min(this.maximumGain, 0.105 / this.envelope))
      this.gain += (target - this.gain) * (1 - Math.exp(-duration / 1.5))
    }
    return { gain: this.gain, rms }
  }
  reset() { this.envelope = 0.105; this.gain = 1 }
}

/** Word-level caption approximation from actual scheduled audio playback time.
 * Gemini Live emits output text without word timestamps, so this is bounded
 * synchronization, not a claim of exact phoneme alignment.
 */
export class PlaybackCaptionClock {
  private text = ''
  private shown = 0
  private startAt = -1
  private endAt = 0
  private done = false
  queue(value: string) { this.text += value }
  started(at: number) { if (this.startAt < 0) this.startAt = at }
  extended(endAt: number) { this.endAt = Math.max(this.endAt, endAt) }
  completed() { this.done = true }
  update(now: number): string | null {
    if (this.startAt < 0) return null
    const tokens = this.text.match(/\S+\s*/g) || []
    const elapsed = Math.max(0, now - this.startAt - 0.08)
    // Keep words attached to playback, not to a free-running 15 chars/s timer.
    const pace = this.done && this.endAt > this.startAt && tokens.length > 0
      ? Math.max(0.18, Math.min(0.62, (this.endAt - this.startAt) / tokens.length))
      : 0.29
    const finished = this.done && now >= this.endAt - 0.02
    const target = finished ? tokens.length : Math.min(tokens.length, Math.floor(elapsed / pace))
    const safeTarget = Math.max(this.shown, target)
    if (safeTarget === this.shown) return null
    this.shown = safeTarget
    return tokens.slice(0, this.shown).join('')
  }
  flush(): string { this.shown = (this.text.match(/\S+\s*/g) || []).length; return this.text }
  reset() { this.text = ''; this.shown = 0; this.startAt = -1; this.endAt = 0; this.done = false }
}
