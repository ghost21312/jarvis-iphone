/**
 * WEB COMPATIBILITY: browser AEC varies across Safari/WebViews. Suppress input
 * while Web Audio plays and during its acoustic tail. This is conservative
 * half-duplex, not speaker recognition or native VoiceProcessingIO.
 * Native Live must not use this guard; its audio policy lives in apps/mobile/ios.
 */
export class WebEchoGuard {
  private until = 0
  constructor(private clock = () => performance.now()) {}
  hold(durationMs: number) { this.until = Math.max(this.until, this.clock() + durationMs + 350) }
  blocksInput(playing: boolean) { return playing || this.clock() < this.until }
  interrupted() { this.until = this.clock() + 250 }
  reset() { this.until = 0 }
}
