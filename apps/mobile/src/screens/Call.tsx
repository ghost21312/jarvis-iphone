import { useEffect, useState } from 'react'
import { ChevronDown, Mic, MicOff, PhoneOff, RotateCcw } from 'lucide-react'
import { Reactor, type ReactorMode } from '../ui/Reactor'
import { formatDuration } from '../ui/kit'
import type { CallApi } from '../core/useCall'

const LABEL: Record<string, string> = {
  idle: 'Encerrada', connecting: 'Estabelecendo canal…', listening: 'Ouvindo', thinking: 'Processando',
  speaking: 'Jarvis falando', muted: 'Microfone mudo', error: 'Conexão perdida',
}

/** Chamada em tela cheia. "Minimizar" mantém a chamada e volta para o app. */
export function Call({ call, onMinimize }: { call: CallApi; onMinimize: () => void }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])
  const size = Math.min(320, Math.round(window.innerWidth * .78))
  const mode = call.state as ReactorMode
  const failed = call.state === 'error'

  return (
    <div className="call" role="dialog" aria-modal="true" aria-label="Chamada com o Jarvis">
      <header className="call-head">
        <button type="button" className="icon-button" onClick={onMinimize} aria-label="Minimizar chamada"><ChevronDown size={24} /></button>
        <div>
          <small>CANAL DE VOZ · JARVIS</small>
          <strong>{formatDuration(now - call.startedAt)}</strong>
        </div>
        <span className="call-route">{call.route}</span>
      </header>

      <div className="call-core">
        <Reactor mode={mode} size={size} level={call.level} />
        <p className={'call-state state-' + call.state}>{LABEL[call.state] || call.state}</p>
      </div>

      <section className="captions" aria-live="polite">
        {call.heard && <p className="heard"><span>VOCÊ</span>{call.heard}</p>}
        {call.spoken && <p className="spoken"><span>JARVIS</span>{call.spoken}</p>}
        {!call.heard && !call.spoken && !failed && <p className="hint">{call.state === 'connecting' ? 'Conectando ao Core e liberando o microfone…' : 'Pode falar. Interrompa quando quiser.'}</p>}
        {call.error && <p className="call-error" role="alert">{call.error}</p>}
      </section>

      <footer className="call-controls">
        <button type="button" className={'round' + (call.muted ? ' on' : '')} onClick={() => void call.toggleMute()} disabled={failed || call.state === 'connecting'} aria-pressed={call.muted} aria-label={call.muted ? 'Ativar microfone' : 'Silenciar microfone'}>
          {call.muted ? <MicOff size={26} /> : <Mic size={26} />}<span>{call.muted ? 'Mudo' : 'Microfone'}</span>
        </button>
        {failed
          ? <button type="button" className="round retry" onClick={() => { void call.stop().then(call.start) }} aria-label="Tentar de novo"><RotateCcw size={28} /><span>Religar</span></button>
          : null}
        <button type="button" className="round hangup" onClick={() => void call.stop()} aria-label="Encerrar chamada">
          <PhoneOff size={30} /><span>Encerrar</span>
        </button>
      </footer>
    </div>
  )
}
