import { GoogleGenAI, type Session as LiveSession } from '@google/genai'
import { api, post, type Session } from './api'
import { SpeakerMonitor } from './speaker'
import { WebEchoGuard } from './web-compat/echo-guard'
import { DuplexMicGate, PlaybackCaptionClock } from './web-compat/duplex-audio'
import { ForegroundSpeechGate } from './web-compat/foreground-speech'
import { PlaybackEchoReference } from './web-compat/playback-echo'

export type VoiceState = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'error'
type Handlers = { navigate?: (text: string) => boolean; state: (state: VoiceState) => void; heard: (text: string) => void; spoken: (text: string) => void; error: (message: string) => void; message: (message: any) => void; latency?: (milliseconds: number) => void }
const plugin = () => (window as any).Capacitor?.Plugins?.JarvisNative
const b64 = (data: Uint8Array) => { let text = ''; for (const value of data) text += String.fromCharCode(value); return btoa(text) }

/** Native PCM stays outside the WebView; both transports use the Core's tools. */
export class VoiceController {
  /** Liga o modo full duplex rápido também no app nativo (só o app iPhone novo). */
  static fastNative = false
  private visualEnergy = 0
  private visualStamp = 0
  /** Local envelope only: no new capture, upload or React render per PCM packet. */
  private updateVisualEnergy(samples: ArrayLike<number>) {
    let sum = 0
    for (let i = 0; i < samples.length; i++) sum += samples[i] ** 2
    this.visualEnergy = Math.min(1, Math.max(0, Math.sqrt(sum / Math.max(1, samples.length)) - .008) * 12)
    this.visualStamp = performance.now()
  }
  microphoneLevel() {
    return this.active && !this.muted && !this.isOutputGuarded() && performance.now() - this.visualStamp < 250 ? this.visualEnergy : 0
  }
  private live: LiveSession | null = null
  private active = false
  private muted = false
  private generation = 0
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private capture: ScriptProcessorNode | null = null
  private listeners: { remove: () => Promise<void> }[] = []
  private sources = new Set<AudioBufferSourceNode>()
  private queuedUntil = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private playbackTimer: ReturnType<typeof setTimeout> | null = null
  private connectTimer: ReturnType<typeof setTimeout> | null = null
  private nativePlaying = false
  private retries = 0
  private closeCode = 0
  private handle = ''
  private calls = new Map<string, AbortController>()
  private pendingWebJobs = new Set<string>()
  private webJobPoll: ReturnType<typeof setInterval> | null = null
  private webJobPolling = false
  private accepted = new Set<string>()
  private speaker: SpeakerMonitor | null = null
  private localSpeech = false
  private quietSamples = 0
  private lastSpeechAt = 0
  private awaitingAudio = false
  private spokenPending = ''
  private spokenVisible = ''
  private spokenClock: ReturnType<typeof setInterval> | null = null
  private webEcho = new WebEchoGuard()
  private micGate = new DuplexMicGate()
  private foreground = new ForegroundSpeechGate()
  private playbackEcho = new PlaybackEchoReference()
  private caption = new PlaybackCaptionClock()
  private outputNode: GainNode | null = null
  private limiter: WaveShaperNode | null = null
  private outputVolume = 1
  private captureRequest = 0
  private lastOutputRms = 0.09
  private turnClosed = false
  private lastAcceptedInterruptionAt = -Infinity
  private fastDirect = false
  private navigationInput = ''
  private directInput = ''
  private directOutput = ''
  private usedCoreInTurn = false
  private directTurnCounter = 0
  constructor(private session: Session, private chatId: string, private handlers: Handlers) {}
  private closeBrowserCapture() {
    this.captureRequest++
    this.capture?.disconnect(); this.capture = null
    this.stream?.getTracks().forEach(track => track.stop()); this.stream = null
  }
  setOutputVolume(value: number) {
    this.outputVolume = Math.min(1.4, Math.max(0.5, Number.isFinite(value) ? value : 1))
    // Constant analog-like gain: no per-packet normalization or AGC pumping.
    if (this.context && this.outputNode) this.outputNode.gain.setTargetAtTime(this.outputVolume, this.context.currentTime, 0.025)
  }
  async start() {
    this.active = true; this.context = new AudioContext(); await this.context.resume()
    this.speaker = new SpeakerMonitor(this.session)
    void this.speaker.start().catch(() => {})
    try { await this.connect() } catch (error) {
      await this.stop(); this.handlers.state('error'); this.handlers.error(error instanceof Error ? error.message : String(error))
    }
  }
  private async connect() {
    if (!this.active) return
    const generation = ++this.generation; this.handlers.state('connecting')
    // Full duplex rápido: o Live responde direto a conversa simples e só
    // chama o Core para memória, ações, dados atuais e pesquisas. O app iPhone
    // novo liga isso com VoiceController.fastNative; a casca antiga continua
    // no protocolo "tudo pelo Core".
    this.fastDirect = !plugin()?.startNativeLive || VoiceController.fastNative
    const creds = await api(this.session, '/voice/live-token', {
      method: 'POST',
      headers: this.fastDirect ? { 'x-jarvis-voice-mode': 'duplex-fast-v1' } : {},
      body: JSON.stringify({ mode: this.fastDirect ? 'duplex-fast-v1' : 'core-only', sessionId: this.chatId }),
      signal: AbortSignal.timeout(10000),
    })
    if (!this.active || generation !== this.generation) return
    if (!creds.token || !creds.client_config || !creds.model) throw new Error('Voz indisponivel no Core.')
    const config = { ...creds.client_config, sessionResumption: this.handle ? { handle: this.handle } : {} }
    if (this.connectTimer) clearTimeout(this.connectTimer)
    this.connectTimer = setTimeout(() => this.reconnect(), 12000)
    const native = plugin()
    if (native?.startNativeLive && native?.sendNativeLiveToolResponse) {
      if (!this.listeners.length) {
        this.listeners.push(await native.addListener('nativeAudioLevel', (event: any) => {
          if (!this.active || this.muted || !Number.isFinite(event.level)) return
          this.visualEnergy = Math.max(0, Math.min(1, event.level)); this.visualStamp = performance.now()
        }))
        this.listeners.push(await native.addListener('liveMessage', (event: any) => { if (this.active) this.onMessage(event.message) }))
        this.listeners.push(await native.addListener('nativeLiveState', (event: any) => {
          if (this.active && event.state === 'connected') { if (this.connectTimer) clearTimeout(this.connectTimer); this.handlers.state(this.muted ? 'muted' : 'listening') }
        }))
        this.listeners.push(await native.addListener('nativeLiveClosed', () => this.reconnect()))
        this.listeners.push(await native.addListener('nativeLiveError', () => this.reconnect()))
        this.listeners.push(await native.addListener('nativeBargeIn', () => { if (this.canBargeIn()) this.interrupt(true) }))
        this.listeners.push(await native.addListener('nativeVad', (event: any) => {
          if (this.active && event.event === 'speechStart' && this.canBargeIn()) this.speaker?.speechStart()
          // O VAD nativo declara fim de fala após 700 ms de silêncio: a
          // latência real conta do último som da pessoa.
          if (this.active && event.event === 'speechEnd') { this.lastSpeechAt = performance.now() - 700; this.awaitingAudio = true }
        }))
        this.listeners.push(await native.addListener('nativePlaybackDrained', () => {
          this.flushSpoken()
          this.nativePlaying = false
          if (this.active) this.handlers.state(this.muted ? 'muted' : 'listening')
        }))
        this.listeners.push(await native.addListener('speakerAudio', (event: any) => {
          if (!this.active || this.muted) return
          const raw = Uint8Array.from(atob(event.data), c => c.charCodeAt(0)), view = new DataView(raw.buffer)
          const samples = Float32Array.from({ length: raw.length / 2 }, (_, i) => view.getInt16(i * 2, true) / 32768)
          this.updateVisualEnergy(samples)
          this.speaker?.push(samples)
        }))
      }
      await native.configureVoiceSession(); await native.startNativeLive({ token: creds.token, model: creds.model, config, direct: this.fastDirect })
      if (this.muted) await native.stopNativeCapture()
      return
    }
    const ai = new GoogleGenAI({ apiKey: creds.token, httpOptions: { apiVersion: 'v1alpha' } })
    const live = await ai.live.connect({ model: creds.model, config, callbacks: {
      onmessage: (message: any) => { if (generation === this.generation && this.active) this.onMessage(message) },
      onerror: () => { if (generation === this.generation) this.reconnect() },
      onclose: (event: any) => { if (generation === this.generation) { this.closeCode = Number(event?.code || 0); if (event?.code === 1008) this.handle = ''; this.reconnect() } },
    } })
    if (!this.active || generation !== this.generation) { live.close(); return }
    if (this.connectTimer) clearTimeout(this.connectTimer)
    this.live = live
    await this.startBrowserCapture()
    this.handlers.state(this.muted ? 'muted' : 'listening')
  }
  /** WEB COMPAT: browser capture/resampling; native Live never calls this. */
  private async startBrowserCapture() {
    if (this.stream || !this.active || !this.live) return
    const request = ++this.captureRequest
    let timer: ReturnType<typeof setTimeout> | undefined
    // iOS may offer system voiceIsolation in addition to standard WebRTC AEC.
    // Unsupported constraints are ignored by the browser; never request AGC,
    // which previously made perceived volume pump in Safari.
    const focusConstraints = { echoCancellation: true, noiseSuppression: true,
      autoGainControl: false, channelCount: 1, voiceIsolation: true } as MediaTrackConstraints
    const opening = navigator.mediaDevices.getUserMedia({ audio: focusConstraints, video: false })
      .then(stream => { if (!this.active) stream.getTracks().forEach(track => track.stop()); return stream })
    let stream: MediaStream
    try { stream = await Promise.race([opening, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('O microfone nao respondeu. Verifique a permissao.')), 8000) })]) }
    finally { if (timer) clearTimeout(timer) }
    if (!this.active || request !== this.captureRequest) {
      stream.getTracks().forEach(track => track.stop()); return
    }
    this.stream = stream
    const ctx = this.context!, source = ctx.createMediaStreamSource(stream)
    this.capture = ctx.createScriptProcessor(1024, 1, 1)
    // Safari PWA: maintain ONE microphone capture for the entire Live session.
    // Browser AEC removes speaker output; the Gemini server VAD decides when
    // speech really interrupts generation. Never mute upstream PCM on playback.
    const silence = ctx.createGain(); silence.gain.value = 0
    this.capture.onaudioprocess = event => {
      if (!this.active || this.muted || !this.live) return
      const input = event.inputBuffer.getChannelData(0), ratio = ctx.sampleRate / 16000
      const pcm = new Int16Array(Math.floor(input.length / ratio))
      for (let i = 0; i < pcm.length; i++) {
        let sum = 0, count = 0
        for (let j = Math.floor(i * ratio); j < Math.min(input.length, Math.floor((i + 1) * ratio)); j++) { sum += input[j]; count++ }
        pcm[i] = Math.max(-1, Math.min(1, sum / Math.max(1, count))) * 32767
      }
      if (!pcm.length) return
      const outputActive = this.isOutputGuarded()
      // Always-on full duplex, no touch control. Browser AEC + optional OS
      // voiceIsolation runs before near-field gating and residual echo gating.
      // Ambient, low-level TV and assistant leakage become PCM silence, but the
      // connection stays alive for natural real-time interruption.
      const echo = outputActive && this.playbackEcho.looksLikeEcho(pcm, ctx.currentTime)
      const nearField = this.foreground.filter(echo ? new Int16Array(pcm.length) : pcm)
      for (const candidate of nearField) {
        const gated = this.micGate.filter(candidate, outputActive, this.lastOutputRms)
        for (const frame of gated) this.live.sendRealtimeInput({ audio: { data: b64(new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength)), mimeType: 'audio/pcm;rate=16000' } })
      }
      const admitted = !echo && this.foreground.recentSpeech() && (!outputActive || this.micGate.recentSpeechEvidence())
      if (admitted) {
        if (!outputActive) this.updateVisualEnergy(input)
        this.lastSpeechAt = performance.now(); this.awaitingAudio = true
        this.quietSamples = 0
        if (!this.localSpeech) { this.localSpeech = true; this.speaker?.speechStart() }
      } else if (this.localSpeech && (this.quietSamples += pcm.length) > 11200) this.localSpeech = false
      if (admitted) this.speaker?.push(Float32Array.from(pcm, x => x / 32768))
    }
    source.connect(this.capture); this.capture.connect(silence); silence.connect(ctx.destination)
  }
  private onMessage(message: any) {
    const update = message.sessionResumptionUpdate
    if (update?.resumable && update.newHandle) this.handle = update.newHandle
    if (message.goAway) this.reconnect()
    const content = message.serverContent || {}
    // Gemini can mistake its own speaker leakage or TV speech for barge-in.
    // A server interruption only clears already-playing audio when the local
    // microphone observed sustained foreground speech during playback.
    if (content.interrupted && (plugin()?.startNativeLive || !this.isOutputGuarded() || (this.foreground.recentSpeech() && this.micGate.recentSpeechEvidence()))) {
      this.lastAcceptedInterruptionAt = performance.now()
      this.interrupt(true)
    }
    if (content.inputTranscription?.text && (!this.isOutputGuarded() || (this.foreground.recentSpeech() && this.micGate.recentSpeechEvidence()) || performance.now() - this.lastAcceptedInterruptionAt < 1200)) {
      const fragment = String(content.inputTranscription.text)
      this.navigationInput = fragment.startsWith(this.navigationInput) ? fragment : this.navigationInput + fragment
      this.directInput = fragment
      this.handlers.heard(this.directInput)
    }
    if (content.outputTranscription?.text) {
      this.directOutput += String(content.outputTranscription.text)
      this.queueSpoken(content.outputTranscription.text)
    }
    for (const call of message.toolCall?.functionCalls || []) void this.tool(call)
    for (const id of message.toolCallCancellation?.ids || []) { this.calls.get(id)?.abort(); this.calls.delete(id); this.accepted.delete(id) }
    if (content.nativeAudioPlayed) {
      if (this.awaitingAudio && this.lastSpeechAt) { this.handlers.latency?.(Math.round(performance.now() - this.lastSpeechAt)); this.awaitingAudio = false }
      this.retries = 0
      this.nativePlaying = true
      this.startSpokenClock()
      this.handlers.state('speaking')
    }
    if ((this.fastDirect && !this.usedCoreInTurn) || this.accepted.size) for (const part of content.modelTurn?.parts || []) {
      if (part.inlineData?.data) this.play(part.inlineData.data, part.inlineData.mimeType)
    }
    if (content.turnComplete && message.interactionStatus !== 'IN_PROGRESS') {
      this.handlers.navigate?.(this.navigationInput)
      this.navigationInput = ''
      this.turnClosed = true
      if (!plugin()?.startNativeLive) {
        this.caption.completed()
        if (!this.sources.size) this.handlers.spoken(this.caption.flush())
      }
      if (this.fastDirect && !this.usedCoreInTurn && this.directInput.trim() && this.directOutput.trim()) {
        const turnId = `direct:${this.chatId}:${Date.now()}:${++this.directTurnCounter}`
        // Core owns durable history even when Live answers a simple question
        // without the second model call. This does not block speech/playback.
        void post(this.session, '/voice/turn', {
          sessionId: this.chatId, turnId, input: this.directInput.trim(),
          output: this.directOutput.trim(),
        }, AbortSignal.timeout(8000)).then(result => {
          if (result.user) this.handlers.message(result.user)
          if (result.message) this.handlers.message(result.message)
        }).catch(() => { /* Voice remains available if history syncing fails. */ })
      }
      this.directInput = ''; this.directOutput = ''; this.usedCoreInTurn = false
      this.accepted.clear()
      const delay = Math.max(0, this.queuedUntil - (this.context?.currentTime || 0)) * 1000
      if (this.playbackTimer) clearTimeout(this.playbackTimer)
      if (!plugin()?.startNativeLive) this.webEcho.hold(delay)
      this.playbackTimer = setTimeout(() => { if (this.active && !this.nativePlaying) this.handlers.state(this.muted ? 'muted' : 'listening') }, delay)
    }
  }
  private async tool(call: any) {
    if (!call.id || this.calls.has(call.id) || !this.active) return
    const controller = new AbortController(); this.calls.set(call.id, controller)
    const generation = this.generation
    this.usedCoreInTurn = true
    let response: Record<string, unknown> = { ignora: true }
    try {
      if (call.name !== 'consultar_jarvis_core' || this.muted) return
      const text = String(call.args?.mensagem || '').trim(); if (!text) return
      if (this.handlers.navigate?.(text)) {
        this.navigationInput = ''
        response = { resposta: 'Pronto, senhor.', ignora: false }; return
      }
      this.handlers.state('thinking')
      this.handlers.heard(text)
      const message = { id: 'voice:' + call.id, sessionId: this.chatId, text,
        channel: 'ios-app-voice', surface: 'ios-app', speakerEmbedding: this.speaker?.currentEmbedding() || null }
      // Retry only transport-level fetch drops, never rejected/failed actions.
      // The SAME message ID is reused, so the Core and Windows ledger remain
      // idempotent even if the first response was lost after dispatch.
      let body: any
      try {
        body = await post(this.session, '/chat/respond', message,
          AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]))
      } catch (error) {
        const transient = error instanceof TypeError || /failed to fetch|networkerror/i.test(String((error as Error)?.message || error))
        if (!transient || controller.signal.aborted || !this.active) throw error
        await new Promise(resolve => setTimeout(resolve, 280))
        if (controller.signal.aborted || !this.active) throw error
        body = await post(this.session, '/chat/respond', message,
          AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]))
      }
      if (body.user) this.handlers.message(body.user)
      if (body.message) this.handlers.message(body.message)
      if (body.interactionId === 'core:mouse-open-ui') window.dispatchEvent(new Event('jarvis:open-mouse'))
      if (body.tool?.name === 'cloud_web_research' && body.tool.result?.job_id && body.tool.result?.status !== 'failed')
        this.watchWebJob(String(body.tool.result.job_id))
      // A fallback answer is already valid speech; do not replace it with an
      // alarming transport error while the user is listening.
      if (body.fallback && !body.interactionId && !body.message?.text) this.handlers.error('A resposta demorou mais que o esperado. Tente novamente.')
      response = { resposta: body.message?.text || '', ignora: !body.message?.text }
    } catch (error) {
      if (!controller.signal.aborted) {
        this.handlers.error(error instanceof Error ? error.message : String(error))
        response = { resposta: 'Nao consegui concluir essa consulta. Pode tentar novamente, senhor?', ignora: false }
      }
    } finally {
      this.calls.delete(call.id)
      if (this.active && generation === this.generation && !controller.signal.aborted) {
        if (response.ignora !== true) this.accepted.add(call.id)
        const result = { functionResponses: [{ id: call.id, name: call.name, response }] }
        try {
          if (plugin()?.sendNativeLiveToolResponse) await plugin().sendNativeLiveToolResponse({ response: result })
          else this.live?.sendToolResponse(result)
        } catch { this.reconnect() }
      }
    }
  }
  /** WEB COMPAT: low-latency Web Audio playback, using one slow volume stage. */
  private play(data: string, mime = '') {
    const native = plugin()
    if (native?.startNativeLive && native?.playPcm) {
      // App nativo: um único caminho de som (AVAudioEngine com cancelamento de
      // eco). WebAudio junto do motor nativo gerava estalos e eco.
      const rate = Number(/rate=(\d+)/.exec(mime)?.[1] || 24000)
      if (this.awaitingAudio && this.lastSpeechAt) { this.handlers.latency?.(Math.round(performance.now() - this.lastSpeechAt)); this.awaitingAudio = false }
      this.retries = 0
      this.nativePlaying = true
      this.startSpokenClock()
      this.handlers.state('speaking')
      void native.playPcm({ data, rate }).catch(() => {})
      return
    }
    const ctx = this.context; if (!ctx) return
    if (this.awaitingAudio && this.lastSpeechAt) { this.handlers.latency?.(Math.round(performance.now() - this.lastSpeechAt)); this.awaitingAudio = false }
    const raw = Uint8Array.from(atob(data), value => value.charCodeAt(0)), rate = Number(/rate=(\d+)/.exec(mime)?.[1] || 24000)
    const pcm = new DataView(raw.buffer), buffer = ctx.createBuffer(1, Math.floor(raw.length / 2), rate), channel = buffer.getChannelData(0)
    for (let i = 0; i < channel.length; i++) channel[i] = pcm.getInt16(i * 2, true) / 32768
    if (!this.outputNode) {
      const gain = ctx.createGain(), limiter = ctx.createWaveShaper()
      // Static smooth saturation at high peaks. Unlike a dynamics compressor,
      // this has no attack/release envelope to cause 1-second volume pumping.
      const curve = new Float32Array(2048)
      for (let i = 0; i < curve.length; i++) {
        const x = i / (curve.length - 1) * 2 - 1
        curve[i] = Math.tanh(1.12 * x) / Math.tanh(1.12)
      }
      limiter.curve = curve; limiter.oversample = 'none'
      gain.gain.value = this.outputVolume
      gain.connect(limiter); limiter.connect(ctx.destination)
      this.outputNode = gain; this.limiter = limiter
    }
    // Track echo reference only; never modulate speaker gain packet by packet.
    let sum = 0
    for (let i = 0; i < channel.length; i++) sum += channel[i] * channel[i]
    this.lastOutputRms = this.lastOutputRms * 0.94 + Math.sqrt(sum / Math.max(1, channel.length)) * 0.06
    this.retries = 0
    const source = ctx.createBufferSource(); source.buffer = buffer; source.connect(this.outputNode)
    // A long buffered response is not a barge-in. Never discard Jarvis's own
    // speech just because a larger PCM response arrived ahead of playback.
    if (this.turnClosed && !this.sources.size) { this.caption.reset(); this.turnClosed = false }
    const start = Math.max(ctx.currentTime + 0.01, this.queuedUntil); this.queuedUntil = start + buffer.duration
    this.playbackEcho.enqueue(channel, rate, start)
    this.caption.started(start); this.caption.extended(this.queuedUntil)
    this.startSpokenClock()
    this.webEcho.hold((start + buffer.duration - ctx.currentTime) * 1000)
    this.sources.add(source)
    source.onended = () => {
      this.sources.delete(source)
      this.updateWebCaption()
      if (!this.sources.size && this.turnClosed) this.handlers.spoken(this.caption.flush())
    }
    source.start(start); this.handlers.state('speaking')
  }
  private queueSpoken(delta: string) {
    if (!plugin()?.startNativeLive) {
      if (this.turnClosed && !this.sources.size) { this.caption.reset(); this.turnClosed = false }
      this.caption.queue(String(delta))
      if (this.sources.size) this.startSpokenClock()
      return
    }
    this.spokenPending += String(delta)
    if (this.nativePlaying || this.sources.size) this.startSpokenClock()
  }
  private updateWebCaption() {
    const text = this.caption.update(this.context?.currentTime || 0)
    if (text !== null) this.handlers.spoken(text)
  }
  private advanceSpoken(seconds: number) {
    if (!this.spokenPending) return
    const count = Math.max(1, Math.round(seconds * 15))
    this.spokenVisible += this.spokenPending.slice(0, count)
    this.spokenPending = this.spokenPending.slice(count)
    this.handlers.spoken(this.spokenVisible)
  }
  private startSpokenClock() {
    if (this.spokenClock) return
    this.spokenClock = setInterval(() => {
      if (!this.active || (!this.nativePlaying && !this.sources.size)) {
        if (!plugin()?.startNativeLive && this.turnClosed) this.handlers.spoken(this.caption.flush())
        clearInterval(this.spokenClock!); this.spokenClock = null; return
      }
      if (plugin()?.startNativeLive) this.advanceSpoken(.06)
      else this.updateWebCaption()
    }, 60)
  }
  private flushSpoken() {
    if (this.spokenPending) { this.spokenVisible += this.spokenPending; this.spokenPending = ''; this.handlers.spoken(this.spokenVisible) }
    if (this.spokenClock) { clearInterval(this.spokenClock); this.spokenClock = null }
  }
  private isOutputGuarded() {
    return this.nativePlaying || this.webEcho.blocksInput(this.sources.size > 0)
  }
  private canBargeIn() {
    // Native provides acoustic echo processing and a dedicated barge-in event.
    // The old guard disabled interruption during assistant playback.
    return this.active && !this.muted
  }
  private interrupt(releaseTool = false) {
    if (this.spokenClock) { clearInterval(this.spokenClock); this.spokenClock = null }
    this.spokenPending = ''; this.spokenVisible = ''; this.handlers.spoken('')
    this.caption.reset(); this.micGate.reset(); this.foreground.reset(); this.playbackEcho.reset()
    this.turnClosed = false
    this.nativePlaying = false
    this.directInput = ''; this.directOutput = ''; this.usedCoreInTurn = false
    this.webEcho.interrupted()
    this.sources.forEach(source => { try { source.stop() } catch {} }); this.sources.clear(); this.queuedUntil = 0; this.accepted.clear()
    const cancelled = [...this.calls.keys()]
    this.calls.forEach(controller => controller.abort()); this.calls.clear()
    if (releaseTool && cancelled.length && this.active) {
      const response = { functionResponses: cancelled.map(id => ({ id, name: 'consultar_jarvis_core', response: { ignora: true, cancelado: true } })) }
      try {
        if (plugin()?.sendNativeLiveToolResponse) void plugin().sendNativeLiveToolResponse({ response }).catch(() => {})
        else this.live?.sendToolResponse(response)
      } catch {}
    }
    if (this.active) this.handlers.state(this.muted ? 'muted' : 'listening')
  }
  async mute(value: boolean) {
    this.muted = value
    if (value) { this.interrupt(true); await this.speaker?.clear() }
    if (plugin()?.stopNativeCapture) { if (value) { await plugin().stopNativeCapture(); await plugin().clearPcm?.() } else await plugin().startNativeCapture() }
    else if (value) this.live?.sendRealtimeInput({ audioStreamEnd: true })
    this.handlers.state(value ? 'muted' : 'listening')
  }
  /** Active PWA voice may announce the result while the user is still in the voice dialog.
   * Closed/background PWA cannot speak: the Core sends a normal push instead.
   * Never interrupt user speech or force a second Gemini call before the job finishes. */
  private watchWebJob(id: string) {
    if (!this.active || !/^web-[a-f0-9]{36}$/.test(id)) return
    this.pendingWebJobs.add(id)
    if (!this.webJobPoll) {
      this.webJobPoll = setInterval(() => { void this.pollWebJobs() }, 5000)
      void this.pollWebJobs()
    }
  }
  private async pollWebJobs() {
    if (this.webJobPolling || !this.active || !this.pendingWebJobs.size) return
    this.webJobPolling = true
    try {
      for (const id of [...this.pendingWebJobs]) {
        const response = await api(this.session, '/jobs/' + encodeURIComponent(id),
          { signal: AbortSignal.timeout(5000) }).catch(() => null)
        const job = response?.job
        if (!job || !['completed','failed'].includes(String(job.status))) continue
        // Do not invent a USER utterance in Gemini Live. This previously
        // appeared in conversation transcripts as a forged user instruction.
        this.pendingWebJobs.delete(id)
        window.dispatchEvent(new CustomEvent('jarvis:job-complete', {
          detail: { jobId:id, status:String(job.status) }
        }))
      }
    } finally {
      this.webJobPolling = false
      if (!this.pendingWebJobs.size && this.webJobPoll) { clearInterval(this.webJobPoll); this.webJobPoll = null }
    }
  }
  private reconnect() {
    if (!this.active || this.reconnectTimer) return
    if (this.connectTimer) clearTimeout(this.connectTimer)
    this.generation++; this.live?.close(); this.live = null; this.interrupt()
    if (++this.retries > 4) { void this.stop().then(() => { this.handlers.state('error'); this.handlers.error('A voz perdeu a conexao' + (this.closeCode ? ` (codigo ${this.closeCode})` : '') + '. Toque em tentar novamente.') }); return }
    this.handlers.state('connecting')
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; void this.connect().catch(() => this.reconnect()) }, Math.min(4000, 500 * 2 ** (this.retries - 1)))
  }
  async stop() {
    this.navigationInput = ''
    this.active = false; this.generation++
    await this.speaker?.stop(); this.speaker = null
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    if (this.playbackTimer) clearTimeout(this.playbackTimer)
    if (this.connectTimer) clearTimeout(this.connectTimer)
    if (this.webJobPoll) clearInterval(this.webJobPoll)
    this.webJobPoll = null; this.pendingWebJobs.clear()
    this.reconnectTimer = null; this.interrupt(); this.live?.close(); this.live = null
    this.closeBrowserCapture()
    this.outputNode?.disconnect(); this.outputNode = null
    this.limiter?.disconnect(); this.limiter = null
    await this.context?.close().catch(() => {}); this.context = null
    await plugin()?.stopNativeLive?.().catch(() => {}); await plugin()?.stopVoiceSession?.().catch(() => {})
    for (const listener of this.listeners) await listener.remove().catch(() => {})
    this.listeners = []; this.handlers.state('idle')
    this.webEcho.reset()
  }
}
