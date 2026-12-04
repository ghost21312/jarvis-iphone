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
}

export function useCall({ session, ensureChat, onMessage, onNavigate }: Options) {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<CallState>('idle')
  const [heard, setHeard] = useState('')
  const [spoken, setSpoken] = useState('')
  const [muted, setMuted] = useState(false)
  const [error, setError] = useState('')
  const [route, setRoute] = useState('')
  const [startedAt, setStartedAt] = useState(0)
  const controller = useRef<VoiceController | null>(null)
  const generation = useRef(0)
  const handlers = useRef({ onMessage, onNavigate })
  handlers.current = { onMessage, onNavigate }

  const level = useCallback(() => controller.current?.microphoneLevel() ?? 0, [])

  const start = useCallback(async () => {
    if (!session || controller.current) return
    const current = ++generation.current
    setOpen(true); setError(''); setHeard(''); setSpoken(''); setMuted(false); setRoute('')
    setState('connecting'); setStartedAt(Date.now())
    void haptic('medium')
    if (localStorage.getItem(KEEP_AWAKE_KEY) !== 'false') void keepAwake(true)
    try {
      const chatId = await ensureChat()
      if (current !== generation.current) return
      const voice = new VoiceController(session as any, chatId, {
        state: next => {
          setState(next)
          if (next === 'error') void haptic('error')
        },
        heard: setHeard,
        spoken: setSpoken,
        error: message => setError(friendlyVoiceError(message)),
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
      setState('error'); setError(friendlyVoiceError(failure instanceof Error ? failure.message : String(failure)))
    }
  }, [session, ensureChat])

  const stop = useCallback(async () => {
    ++generation.current
    const voice = controller.current
    controller.current = null
    setOpen(false); setMuted(false); setState('idle')
    void keepAwake(false)
    void haptic('light')
    await voice?.stop()
  }, [])

  const toggleMute = useCallback(async () => {
    const next = !muted
    try { await controller.current?.mute(next); setMuted(next); void haptic('light') }
    catch (failure) { setError(friendlyVoiceError(failure instanceof Error ? failure.message : String(failure))) }
  }, [muted])

  const setVolume = useCallback((value: number) => { writeVoiceGain(value); controller.current?.setOutputVolume(value) }, [])

  // Sessão trocada/encerrada: nunca deixar microfone aberto.
  useEffect(() => { if (!session && controller.current) void stop() }, [session, stop])
  useEffect(() => () => { ++generation.current; void controller.current?.stop(); void keepAwake(false) }, [])

  return { open, state, heard, spoken, muted, error, route, startedAt, level, start, stop, toggleMute, setVolume }
}
