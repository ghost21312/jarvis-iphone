import { useEffect, useRef } from 'react'
import gsap from 'gsap'
import type { VoiceState } from './voice'

export function JarvisMark({ className = '' }: { className?: string }) {
  return <svg className={className} width="40" height="40" viewBox="0 0 80 80" fill="none" aria-hidden="true"><path d="M18 23h44M40 23v30c0 12-20 12-20 0" stroke="currentColor" strokeWidth="6" strokeLinecap="round"/><path d="M55 37v18M66 42v8" stroke="currentColor" strokeWidth="4" strokeLinecap="round"/></svg>
}

/** A small living voice signal; no WebGL or multi-megabyte geometry download. */
export function Signal({ state, audio }: { state: VoiceState; audio: React.RefObject<{ microphoneLevel(): number } | null> }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = root.current
    if (!element) return
    const mm = gsap.matchMedia()
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const bars = element.querySelectorAll('.signal-bar')
      const active = ['listening', 'thinking', 'speaking', 'connecting'].includes(state)
      const animation = active ? gsap.to(bars, { scaleY: state === 'speaking' ? .32 : .68, duration: state === 'speaking' ? .38 : 1.2,
        repeat: -1, yoyo: true, stagger: { each: .12, from: 'center' }, ease: 'sine.inOut' }) : null
      const tick = () => {
        if (!document.hidden && state === 'listening') element.style.setProperty('--energy', String(audio.current?.microphoneLevel() || 0))
      }
      const visibility = () => { if (document.hidden) { animation?.pause(); gsap.ticker.remove(tick) } else { animation?.resume(); gsap.ticker.add(tick) } }
      visibility(); document.addEventListener('visibilitychange', visibility)
      return () => { animation?.kill(); gsap.ticker.remove(tick); document.removeEventListener('visibilitychange', visibility) }
    }, element)
    return () => mm.revert()
  }, [state, audio])
  return <div className="voice-signal" ref={root} data-state={state} aria-hidden="true"><div className="signal-core">{[36, 72, 104, 72, 36].map((height, i) => <span key={i} className="signal-bar" style={{ height }}/>)}</div></div>
}
