import { useEffect, useRef } from 'react'

export type OrbMood = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'offline' | 'error'

type RGB = [number, number, number]
/** Quatro luzes que se misturam dentro do orbe, por estado. */
const PALETTES: Record<OrbMood, { colors: RGB[]; base: RGB; speed: number; glow: number }> = {
  idle: { colors: [[64, 156, 255], [56, 225, 255], [122, 92, 255], [24, 92, 220]], base: [6, 18, 48], speed: 0.35, glow: 0.45 },
  connecting: { colors: [[80, 150, 255], [120, 110, 255], [56, 200, 255], [40, 80, 200]], base: [8, 16, 46], speed: 0.9, glow: 0.55 },
  listening: { colors: [[40, 220, 255], [70, 255, 214], [70, 150, 255], [140, 240, 255]], base: [4, 30, 48], speed: 0.8, glow: 0.75 },
  thinking: { colors: [[150, 100, 255], [90, 120, 255], [220, 120, 255], [60, 200, 255]], base: [18, 10, 50], speed: 1.4, glow: 0.65 },
  speaking: { colors: [[70, 170, 255], [120, 235, 255], [160, 130, 255], [255, 255, 255]], base: [8, 24, 60], speed: 1.1, glow: 0.9 },
  muted: { colors: [[110, 130, 160], [90, 110, 140], [130, 150, 180], [70, 90, 120]], base: [14, 18, 26], speed: 0.2, glow: 0.2 },
  offline: { colors: [[90, 100, 120], [70, 80, 100], [110, 120, 140], [60, 70, 90]], base: [10, 12, 18], speed: 0.12, glow: 0.12 },
  error: { colors: [[255, 90, 80], [255, 150, 90], [220, 60, 110], [255, 200, 160]], base: [40, 8, 12], speed: 0.6, glow: 0.6 },
}

const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
const rgba = (c: RGB, alpha: number) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${alpha})`

/**
 * Orbe do Jarvis: uma esfera de luz líquida. Respira em repouso, acende e
 * acompanha a sua voz quando ouve, gira em violeta quando pensa e pulsa com a
 * fala quando responde. Desenhado em canvas, pausa com o app em segundo plano.
 */
export function Orb({ mood = 'idle', size = 160, level, onClick, label }: { mood?: OrbMood; size?: number; level?: () => number; onClick?: () => void; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const target = useRef(mood)
  const levelRef = useRef(level)
  target.current = mood
  levelRef.current = level

  useEffect(() => {
    const element = canvas.current
    const ctx = element?.getContext('2d')
    if (!element || !ctx) return
    const ratio = Math.min(3, window.devicePixelRatio || 1)
    // Espaço extra em volta para o brilho.
    const pad = size * 0.35, full = size + pad * 2
    element.width = Math.round(full * ratio); element.height = Math.round(full * ratio)
    ctx.scale(ratio, ratio)
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let palette = PALETTES[target.current]
    let current = { colors: palette.colors.map(c => [...c] as RGB), base: [...palette.base] as RGB, speed: palette.speed, glow: palette.glow }
    let frame = 0, time = Math.random() * 100, last = performance.now(), energy = 0

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now
      palette = PALETTES[target.current]
      const k = Math.min(1, dt * 3)
      current = {
        colors: current.colors.map((c, i) => mix(c, palette.colors[i], k)),
        base: mix(current.base, palette.base, k),
        speed: current.speed + (palette.speed - current.speed) * k,
        glow: current.glow + (palette.glow - current.glow) * k,
      }
      const mode = target.current
      const raw = mode === 'speaking' ? 0.35 + 0.3 * Math.abs(Math.sin(time * 6.3)) * Math.abs(Math.sin(time * 2.1 + 1))
        : mode === 'listening' ? Math.min(1, (levelRef.current?.() ?? 0) * 3) : 0
      energy += (raw - energy) * Math.min(1, dt * (raw > energy ? 14 : 5))
      time += dt * (current.speed + energy * 1.6)

      const m = full / 2
      const breathe = mode === 'connecting' ? 0.03 * Math.sin(time * 3) : 0.018 * Math.sin(time * 1.4)
      const r = (size / 2) * (0.92 + breathe + energy * 0.08)
      ctx.clearRect(0, 0, full, full)

      // Brilho externo.
      const halo = ctx.createRadialGradient(m, m, r * 0.6, m, m, r * 1.6)
      halo.addColorStop(0, rgba(current.colors[0], 0.5 * current.glow + energy * 0.3))
      halo.addColorStop(0.5, rgba(current.colors[2], 0.12 * current.glow))
      halo.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = halo; ctx.fillRect(0, 0, full, full)

      ctx.save()
      ctx.beginPath(); ctx.arc(m, m, r, 0, Math.PI * 2); ctx.clip()
      const base = ctx.createRadialGradient(m, m - r * 0.2, r * 0.1, m, m, r)
      base.addColorStop(0, rgba(mix(current.base, current.colors[0], 0.45), 1))
      base.addColorStop(1, rgba(mix(current.base, current.colors[2], 0.25), 1))
      ctx.fillStyle = base; ctx.fillRect(m - r, m - r, r * 2, r * 2)

      // Luzes líquidas em órbita, misturadas por adição.
      ctx.globalCompositeOperation = 'lighter'
      current.colors.forEach((color, i) => {
        const angle = time * (0.6 + i * 0.23) * (i % 2 ? -1 : 1) + i * 1.7
        const wobble = 0.42 + 0.16 * Math.sin(time * (0.9 + i * 0.31) + i)
        const x = m + Math.cos(angle) * r * wobble, y = m + Math.sin(angle * 1.13) * r * wobble
        const blob = r * (0.82 + 0.14 * Math.sin(time * 1.3 + i * 2) + energy * 0.22)
        const light = ctx.createRadialGradient(x, y, 0, x, y, blob)
        const strength = i === 3 && mode === 'speaking' ? 0.3 + energy * 0.45 : 0.78
        light.addColorStop(0, rgba(color, strength))
        light.addColorStop(0.55, rgba(color, strength * 0.35))
        light.addColorStop(1, rgba(color, 0))
        ctx.fillStyle = light; ctx.fillRect(m - r, m - r, r * 2, r * 2)
      })
      ctx.globalCompositeOperation = 'source-over'

      // Volume de esfera: sombra embaixo e reflexo em cima.
      const shade = ctx.createRadialGradient(m, m - r * 0.3, r * 0.55, m, m, r)
      shade.addColorStop(0, 'rgba(0,0,0,0)'); shade.addColorStop(1, 'rgba(0,0,10,.22)')
      ctx.fillStyle = shade; ctx.fillRect(m - r, m - r, r * 2, r * 2)
      // Luz de borda (vidro iluminado por dentro).
      const rim = ctx.createRadialGradient(m, m, r * 0.78, m, m, r)
      rim.addColorStop(0, rgba(current.colors[1], 0)); rim.addColorStop(1, rgba(mix(current.colors[1], [255, 255, 255], 0.4), 0.55 + energy * 0.3))
      ctx.fillStyle = rim; ctx.fillRect(m - r, m - r, r * 2, r * 2)
      const shine = ctx.createRadialGradient(m - r * 0.3, m - r * 0.42, 0, m - r * 0.3, m - r * 0.42, r * 0.55)
      shine.addColorStop(0, 'rgba(255,255,255,.32)'); shine.addColorStop(1, 'rgba(255,255,255,0)')
      ctx.fillStyle = shine; ctx.fillRect(m - r, m - r, r * 2, r * 2)
      ctx.restore()

      if (!reduce && !document.hidden) frame = requestAnimationFrame(draw)
    }
    const resume = () => { if (!document.hidden && !reduce) { cancelAnimationFrame(frame); last = performance.now(); frame = requestAnimationFrame(draw) } }
    draw(performance.now())
    document.addEventListener('visibilitychange', resume)
    return () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', resume) }
  }, [size])

  const pad = size * 0.35
  const style = { width: size + pad * 2, height: size + pad * 2, margin: -pad }
  const body = <canvas ref={canvas} className={'orb orb-' + mood} style={style} aria-hidden={!label} role={label ? 'img' : undefined} aria-label={label} />
  return onClick ? <button type="button" className="orb-button" onClick={onClick} aria-label={label}>{body}</button> : body
}
