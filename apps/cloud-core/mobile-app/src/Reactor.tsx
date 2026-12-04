import { useEffect, useRef } from 'react'
import type { VoiceState } from './voice'

/** The desktop's arc-reactor identity, rendered as lightweight SVG on mobile. */
export function Reactor({state, audio}: {state: VoiceState; audio: React.RefObject<{microphoneLevel(): number} | null>}) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (state !== 'listening' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const element = root.current
    let frame = 0
    const tick = () => {
      if (!document.hidden) element?.style.setProperty('--energy', String(audio.current?.microphoneLevel() || 0))
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(frame); element?.style.setProperty('--energy','0') }
  }, [state, audio])
  return <div className="hud-reactor" ref={root} data-state={state} aria-hidden="true"><div className="reactor-glow"/><svg viewBox="0 0 320 320" fill="none">
    <circle className="reactor-orbit" cx="160" cy="160" r="146" strokeDasharray="34 8 2 8"/>
    <circle className="reactor-ring" cx="160" cy="160" r="124"/>
    <g className="reactor-segments">{Array.from({length:36},(_,i)=><path key={i} d="M160 51V63" transform={`rotate(${i*10} 160 160)`}/>)}</g>
    <circle className="reactor-inner" cx="160" cy="160" r="91"/>
    <path className="reactor-triangle" d="M160 98L219 199H101Z"/>
    <path className="reactor-triangle inner" d="M160 119L201 189H119Z"/>
    <path className="reactor-heart" d="M150 157L160 174L170 157"/>
  </svg></div>
}
