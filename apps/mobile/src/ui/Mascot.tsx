import { useEffect, useRef, useState } from 'react'

export type MascotMood = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'offline' | 'error'

/**
 * Mascote próprio do Jarvis: um pequeno robô-orbe flutuante com visor, olhos
 * de luz, antena e "aletas" laterais. Respira (flutua), pisca sozinho e reage
 * ao estado: ouvindo (olhos abertos, antena pulsando), pensando (olhos olhando
 * para cima, pontinhos), falando (boca em equalizador guiada pelo nível do
 * som), mudo, sem conexão e erro.
 */
export function Mascot({ mood = 'idle', size = 120, level }: { mood?: MascotMood; size?: number; level?: () => number }) {
  const [blink, setBlink] = useState(false)
  const mouth = useRef<SVGGElement>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const schedule = () => {
      timer = setTimeout(() => {
        setBlink(true)
        setTimeout(() => setBlink(false), 140)
        schedule()
      }, 2200 + Math.random() * 3200)
    }
    schedule()
    return () => clearTimeout(timer)
  }, [])

  // Boca acompanha o som real quando fala, sem re-renderizar o React.
  useEffect(() => {
    const bars = mouth.current?.querySelectorAll('rect')
    if (!bars?.length) return
    let frame = 0, phase = 0
    const tick = () => {
      phase += 0.22
      const talking = mood === 'speaking'
      const base = talking ? Math.max(0.25, Math.min(1, (level?.() ?? 0) * 3.2)) : mood === 'listening' ? Math.min(0.6, (level?.() ?? 0) * 2.4) : 0
      bars.forEach((bar, index) => {
        const wave = talking ? 0.55 + 0.45 * Math.sin(phase * 1.7 + index * 1.3) : 1
        const height = 2 + 12 * base * wave
        bar.setAttribute('height', String(height))
        bar.setAttribute('y', String(118 - height / 2))
      })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [mood, level])

  const eyesClosed = blink || mood === 'offline'
  const eyeRy = eyesClosed ? 1.2 : mood === 'listening' ? 11 : mood === 'thinking' ? 7 : 9
  const eyeShiftY = mood === 'thinking' ? -5 : 0
  return (
    <svg className={'mascot mood-' + mood} width={size} height={size} viewBox="0 0 200 200" role="img" aria-label={'Jarvis ' + mood}>
      <defs>
        <radialGradient id="m-body" cx="38%" cy="30%" r="75%">
          <stop offset="0" stopColor="var(--m-hi)" />
          <stop offset=".55" stopColor="var(--m-mid)" />
          <stop offset="1" stopColor="var(--m-lo)" />
        </radialGradient>
        <linearGradient id="m-visor" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#06131f" />
          <stop offset="1" stopColor="#0b2236" />
        </linearGradient>
        <radialGradient id="m-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" stopColor="var(--m-eye)" stopOpacity=".55" />
          <stop offset="1" stopColor="var(--m-eye)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse className="m-shadow" cx="100" cy="186" rx="46" ry="7" />
      <g className="m-float">
        <circle cx="100" cy="104" r="92" fill="url(#m-glow)" className="m-aura" />
        {/* antena */}
        <line x1="100" y1="44" x2="100" y2="22" className="m-antenna" />
        <circle cx="100" cy="18" r="7" className="m-antenna-tip" />
        {/* aletas */}
        <path d="M30 100 q-16 4 -14 24 q10 -4 18 -10z" className="m-fin" />
        <path d="M170 100 q16 4 14 24 q-10 -4 -18 -10z" className="m-fin" />
        {/* corpo */}
        <circle cx="100" cy="108" r="66" fill="url(#m-body)" className="m-body" />
        <ellipse cx="78" cy="70" rx="22" ry="11" className="m-shine" />
        {/* visor */}
        <rect x="50" y="78" width="100" height="58" rx="29" fill="url(#m-visor)" className="m-visor" />
        <g className="m-eyes" transform={`translate(0 ${eyeShiftY})`}>
          <ellipse cx="80" cy="100" rx="8" ry={eyeRy} className="m-eye" />
          <ellipse cx="120" cy="100" rx="8" ry={eyeRy} className="m-eye" />
          {!eyesClosed && <><circle cx="83" cy="96" r="2.4" className="m-eye-spark" /><circle cx="123" cy="96" r="2.4" className="m-eye-spark" /></>}
        </g>
        <g ref={mouth} className="m-mouth">
          {[0, 1, 2, 3, 4].map(index => <rect key={index} x={86 + index * 6} y="117" width="4" height="2" rx="2" />)}
        </g>
        {mood === 'thinking' && <g className="m-dots"><circle cx="146" cy="52" r="4" /><circle cx="160" cy="40" r="5" /><circle cx="176" cy="26" r="6" /></g>}
        {mood === 'muted' && <g className="m-muted"><line x1="64" y1="146" x2="136" y2="70" /></g>}
        {/* bochechas */}
        <ellipse cx="62" cy="128" rx="8" ry="4" className="m-cheek" />
        <ellipse cx="138" cy="128" rx="8" ry="4" className="m-cheek" />
      </g>
    </svg>
  )
}
