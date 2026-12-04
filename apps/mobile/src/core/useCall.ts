/**
 * Chamada de voz com o Jarvis.
 *
 * O motor de áudio é o VoiceController já validado do Core (Gemini Live nativo
 * no iPhone, cancelamento de eco, interrupção por voz e reconhecimento do dono).
 * Aqui fica só o ciclo de vida da chamada para a interface.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { VoiceController, type VoiceState } from '@engine/voice'
import type { Message, Session } from './types'
import { haptic, keepAwake, voiceRoute } from './native'
import { appDestination, type Destination } from './navigation'
import { friendlyVoiceError } from './voice-errors'
import { startRingtone } from './ringtone'
import { collectTurn, summarizeCall, type CallCard, type CallTurn } from './callLog'

/** Tempo mínimo "chamando" antes de atender, para soar como uma ligação. */
const MIN_RING_MS = 1200

// Modo full duplex rápido: conversa simples responde direto pela voz (como os
// apps de voz em tempo real); memória, ações e pesquisas continuam no Core.
VoiceController.fastNative = true

export type CallState = VoiceState
export type CallApi = ReturnType<typeof useCall>

const GAIN_KEY = 'jarvis.voice.output-gain'
export const readVoiceGain = () => {
  const value = Number(localStorage.getItem(GAIN_KEY) || '1')
  return Number.isFinite(value) ? Math.max(0.5, Math.min(1.4, value)) : 1
}
export const writeVoiceGain = (value: number) => localStorage.setItem(GAIN_KEY, String(value))
export const KEEP_AWAKE_KEY = 'jarvis.mobile.keep-awake'

type Options = {
  session: Session | null
  ensureChat: () => Promise<string>
  onMessage: (message: Message) => void
  onNavigate: (destination: Destination) => void
  onEnded?: (card: CallCard) => void
}

export function useCall({ session, ensureChat, onMessage, onNavigate, onEnded }: Options) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<CallState>('idle')
  const [heard, setHeard] = useState('')
  const [spoken, setSpoken] = useState('')
  const [muted, setMuted] = useState(false)
  const [error, setError] = useState('')
  const [route, setRoute] = useState('')
  const [startedAt, setStartedAt] = useState(0)
  /** 0 = ainda chamando; depois, a hora em que o Jarvis "atendeu". */
  const [answeredAt, setAnsweredAt] = useState(0)
  /** Tempo entre você parar de falar e o Jarvis começar a responder. */
  const [latencyMs, setLatencyMs] = useState(0)
  const controller = useRef<VoiceController | null>(null)
  const generation = useRef(0)
  const handlers = useRef({ onMessage, onNavigate, onEnded })
  handlers.current = { onMessage, onNavigate, onEnded }
  const ring = useRef<(() => void) | null>(null)
  const answerTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const turns = useRef<CallTurn[]>([])
  const call = useRef({ chatId: '', startedAt: 0, answeredAt: 0 })

  const stopRing = useCallback(() => { ring.current?.(); ring.current = null }, [])
  const answer = useCallback((current: number) => {
    if (call.current.answeredAt || answerTimer.current) return
    const wait = Math.max(0, call.current.startedAt + MIN_RING_MS - Date.now())
    answerTimer.current = setTimeout(() => {
      answerTimer.current = null
      if (current !== generation.current || call.current.answeredAt) return
      stopRing()
      call.current.answeredAt = Date.now()
      setAnsweredAt(call.current.answeredAt)
      void haptic('success')
    }, wait)
  }, [stopRing])

  const level = useCallback(() => controller.current?.microphoneLevel() ?? 0, [])

  const start = useCallback(async () => {
    if (!session || controller.current) return
    const current = ++generation.current
    setOpen(true); setError(''); setHeard(''); setSpoken(''); setMuted(false); setRoute('')
    const began = Date.now()
    setState('connecting'); setStartedAt(began); setAnsweredAt(0); setLatencyMs(0)
    turns.current = []
    call.current = { chatId: '', startedAt: began, answeredAt: 0 }
    stopRing(); ring.current = startRingtone()
    void haptic('medium')
    if (localStorage.getItem(KEEP_AWAKE_KEY) !== 'false') void keepAwake(true)
    try {
      const chatId = await ensureChat()
      if (current !== generation.current) return
      call.current.chatId = chatId
      const voice = new VoiceController(session as any, chatId, {
        state: next => {
          setState(next)
          if (next === 'error') { stopRing(); void haptic('error') }
          else if (next !== 'connecting' && next !== 'idle') answer(current)
        },
        heard: text => { setHeard(text); turns.current = collectTurn(turns.current, 'heard', text) },
        spoken: text => { setSpoken(text); turns.current = collectTurn(turns.current, 'spoken', text) },
        error: message => setError(friendlyVoiceError(message)),
        latency: ms => { if (ms > 0 && ms < 30_000) setLatencyMs(ms) },
        message: (message: any) => handlers.current.onMessage(message),
        navigate: (text: string) => {
          const destination = appDestination(text)
          if (!destination) return false
          handlers.current.onNavigate(destination)
          return true
        },
      })
      voice.setOutputVolume(readVoiceGain())
      controller.current = voice
      await voice.start()
      if (current === generation.current) setRoute(await voiceRoute())
    } catch (failure) {
      if (current !== generation.current) return
      controller.current = null
      stopRing()
      setState('error'); setError(friendlyVoiceError(failure instanceof Error ? failure.message : String(failure)))
    }
  }, [session, ensureChat, answer, stopRing])

  const stop = useCallback(async () => {
    ++generation.current
    const voice = controller.current
    controller.current = null
    stopRing()
    if (answerTimer.current) { clearTimeout(answerTimer.current); answerTimer.current = null }
    const ended = call.current
    if (ended.answeredAt && ended.chatId) {
      handlers.current.onEnded?.({
        id: 'call-' + ended.startedAt, chatId: ended.chatId, at: new Date().toISOString(),
        durationMs: Date.now() - ended.answeredAt, summary: summarizeCall(turns.current), turns: turns.current.length,
      })
    }
    call.current = { chatId: '', startedAt: 0, answeredAt: 0 }
    setOpen(false); setMuted(false); setState('idle'); setAnsweredAt(0)
    void keepAwake(false)
    void haptic('light')
    await voice?.stop()
  }, [stopRing])

  const toggleMute = useCallback(async () => {
    const next = !muted
    try { await controller.current?.mute(next); setMuted(next); void haptic('light') }
    catch (failure) { setError(friendlyVoiceError(failure instanceof Error ? failure.message : String(failure))) }
  }, [muted])

  const setVolume = useCallback((value: number) => { writeVoiceGain(value); controller.current?.setOutputVolume(value) }, [])

  // Sessão trocada/encerrada: nunca deixar microfone aberto.
  useEffect(() => { if (!session && controller.current) void stop() }, [session, stop])
  useEffect(() => () => { ++generation.current; ring.current?.(); void controller.current?.stop(); void keepAwake(false) }, [])

  return { open, state, heard, spoken, muted, error, route, startedAt, answeredAt, latencyMs, level, start, stop, toggleMute, setVolume }
}
