import { useEffect, useState } from 'react'
import { ChevronDown, Mic, MicOff, PhoneOff, RotateCcw, Volume2 } from 'lucide-react'
import { Orb, type OrbMood } from '../ui/Orb'
import { formatDuration } from '../ui/kit'
import { readVoiceGain, type CallApi } from '../core/useCall'

const LABEL: Record<string, string> = {
  listening: 'Ouvindo', thinking: 'Pensando…', speaking: 'Falando', muted: 'Microfone mudo', error: 'Conexão perdida',
}

/** Ligação em tela cheia. "Minimizar" mantém a ligação e volta para a conversa. */
export function Call({ call, onMinimize }: { call: CallApi; onMinimize: () => void }) {
  const [now, setNow] = useState(Date.now())
  const [audio, setAudio] = useState(false)
  const [volume, setVolume] = useState(readVoiceGain)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])
  const failed = call.state === 'error'
  const ringing = !call.answeredAt && !failed
  const mood: OrbMood = failed ? 'error' : ringing ? 'connecting' : call.muted ? 'muted' : (call.state as OrbMood)
  const size = Math.min(230, Math.round(window.innerWidth * .58))

  return (
    <div className={'call' + (ringing ? ' ringing' : '')} role="dialog" aria-modal="true" aria-label="Ligação com o Jarvis">
      <header className="call-head">
        <button type="button" className="icon-button" onClick={onMinimize} aria-label="Minimizar chamada"><ChevronDown size={26} /></button>
        <span className="call-route">{call.route}</span>
      </header>

      <div className="call-hero">
        <div className="call-orb"><Orb mood={mood} size={size} level={call.level} /></div>
        <h1>Jarvis</h1>
        <p className="call-status" aria-live="polite">
          {failed ? 'Conexão perdida' : ringing ? <>Ligando<span className="ellipsis" /></> : formatDuration(now - call.answeredAt)}
        </p>
        {!ringing && !failed && <p className={'call-state state-' + call.state}>{LABEL[call.state] || ''}{call.latencyMs > 0 && <span className="latency"> · resposta em {(call.latencyMs / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} s</span>}</p>}
      </div>

      <section className="captions" aria-live="polite">
        {!ringing && call.heard && <p className="heard"><span>Você</span>{call.heard}</p>}
        {!ringing && call.spoken && <p className="spoken"><span>Jarvis</span>{call.spoken}</p>}
        {!call.heard && !call.spoken && !failed && !ringing && <p className="hint">Pode falar. Interrompa quando quiser.</p>}
        {call.error && <p className="call-error" role="alert">{call.error}</p>}
      </section>

      {audio && (
        <div className="call-audio" role="group" aria-label="Volume da voz">
          <Volume2 size={18} />
          <input type="range" min={0.5} max={1.4} step={0.05} value={volume} aria-label="Volume da voz do Jarvis"
            onChange={event => { const value = Number(event.target.value); setVolume(value); call.setVolume(value) }} />
        </div>
      )}

      <footer className="call-controls">
        <button type="button" className={'round' + (audio ? ' on' : '')} onClick={() => setAudio(value => !value)} aria-pressed={audio} aria-label="Áudio">
          <span className="round-icon"><Volume2 size={26} /></span><span>Áudio</span>
        </button>
        {failed
          ? <button type="button" className="round retry" onClick={() => { void call.stop().then(call.start) }} aria-label="Tentar de novo"><span className="round-icon"><RotateCcw size={28} /></span><span>Religar</span></button>
          : <button type="button" className="round hangup" onClick={() => void call.stop()} aria-label="Encerrar chamada"><span className="round-icon"><PhoneOff size={30} /></span><span>Encerrar</span></button>}
        <button type="button" className={'round' + (call.muted ? ' on' : '')} onClick={() => void call.toggleMute()} disabled={failed || ringing} aria-pressed={call.muted} aria-label={call.muted ? 'Ativar microfone' : 'Silenciar microfone'}>
          <span className="round-icon">{call.muted ? <MicOff size={26} /> : <Mic size={26} />}</span><span>{call.muted ? 'Mudo' : 'Silenciar'}</span>
        </button>
      </footer>
      {failed && <button type="button" className="call-hangup-link" onClick={() => void call.stop()}>Encerrar</button>}
    </div>
  )
}
