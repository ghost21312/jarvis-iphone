import { useEffect, useRef } from 'react'

export type ReactorMode = 'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'muted' | 'error' | 'offline'

type Props = { mode: ReactorMode; size: number; level?: () => number; onClick?: () => void; label?: string }

const PALETTE: Record<ReactorMode, [number, number, number]> = {
  idle: [95, 212, 255], connecting: [120, 190, 255], listening: [90, 230, 255], thinking: [255, 186, 92],
  speaking: [170, 240, 255], muted: [120, 150, 175], error: [255, 92, 92], offline: [90, 120, 140],
}
const SPEED: Record<ReactorMode, number> = { idle: .35, connecting: 1.4, listening: .7, thinking: 2.2, speaking: 1, muted: .15, error: .2, offline: .1 }

/**
 * Núcleo holográfico desenhado em canvas 2D: anéis segmentados, marcações de
 * mira, órbita de partículas e um anel de onda que segue o microfone/voz.
 * Pausa quando o app vai para segundo plano; respeita "reduzir movimento".
 */
export function Reactor({ mode, size, level, onClick, label }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const state = useRef({ mode, level })
  state.current = { mode, level }

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const ctx = el.getContext('2d')
    if (!ctx) return
    const dpr = Math.min(3, window.devicePixelRatio || 1)
    el.width = size * dpr; el.height = size * dpr
    ctx.scale(dpr, dpr)
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const particles = Array.from({ length: 46 }, (_, i) => ({ angle: (i / 46) * Math.PI * 2 + Math.random() * .3, radius: .36 + Math.random() * .1, speed: .15 + Math.random() * .35, size: .6 + Math.random() * 1.4 }))
    let frame = 0, last = performance.now(), phase = 0, energy = 0, colour = [...PALETTE[mode]] as number[]
    const c = size / 2

    const ring = (r: number, width: number, alpha: number, segments: number, gap: number, offset: number, rgb: number[]) => {
      ctx.lineWidth = width
      ctx.strokeStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${alpha})`
      const step = (Math.PI * 2) / segments
      for (let i = 0; i < segments; i++) {
        ctx.beginPath()
        ctx.arc(c, c, r, offset + i * step, offset + (i + 1) * step - gap)
        ctx.stroke()
      }
    }

    const draw = (now: number) => {
      const dt = Math.min(.05, (now - last) / 1000); last = now
      const { mode: m, level: lv } = state.current
      const target = PALETTE[m]
      for (let i = 0; i < 3; i++) colour[i] += (target[i] - colour[i]) * Math.min(1, dt * 4)
      const rgb = colour.map(Math.round)
      const live = lv ? Math.max(0, Math.min(1, lv())) : 0
      const synthetic = m === 'speaking' ? .35 + .25 * Math.sin(now / 140) * Math.sin(now / 380) : m === 'thinking' ? .2 : 0
      energy += (Math.max(live, synthetic) - energy) * Math.min(1, dt * 10)
      phase += dt * (reduced ? .1 : SPEED[m])

      ctx.clearRect(0, 0, size, size)
      // Halo
      const halo = ctx.createRadialGradient(c, c, size * .05, c, c, size * .5)
      halo.addColorStop(0, `rgba(${rgb},${.32 + energy * .3})`)
      halo.addColorStop(.35, `rgba(${rgb},${.08 + energy * .08})`)
      halo.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = halo; ctx.fillRect(0, 0, size, size)

      // Anéis externos (sentidos opostos)
      ring(size * .47, 1, .22, 96, .02, -phase * .3, rgb)
      ring(size * .44, 2, .55, 3, .5, phase * .6, rgb)
      ring(size * .405, 1, .35, 60, .06, -phase * .9, rgb)
      // Marcações de mira
      ctx.strokeStyle = `rgba(${rgb},.7)`; ctx.lineWidth = 1.5
      for (let i = 0; i < 4; i++) {
        const a = phase * .25 + i * Math.PI / 2
        ctx.beginPath()
        ctx.moveTo(c + Math.cos(a) * size * .455, c + Math.sin(a) * size * .455)
        ctx.lineTo(c + Math.cos(a) * size * .49, c + Math.sin(a) * size * .49)
        ctx.stroke()
      }

      // Anel de onda (voz)
      ctx.beginPath()
      const points = 120
      for (let i = 0; i <= points; i++) {
        const a = (i / points) * Math.PI * 2
        const wobble = Math.sin(a * 6 + now / 180) * .5 + Math.sin(a * 11 - now / 260) * .5
        const r = size * (.325 + energy * .045 * wobble + energy * .02)
        const x = c + Math.cos(a) * r, y = c + Math.sin(a) * r
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y)
      }
      ctx.strokeStyle = `rgba(${rgb},${.55 + energy * .4})`; ctx.lineWidth = 1.6 + energy * 2
      ctx.shadowColor = `rgba(${rgb},.9)`; ctx.shadowBlur = 12 + energy * 18
      ctx.stroke(); ctx.shadowBlur = 0

      // Partículas em órbita
      for (const p of particles) {
        p.angle += dt * p.speed * (reduced ? .2 : SPEED[m]) * (p.radius > .41 ? -1 : 1)
        const r = size * (p.radius + energy * .03)
        ctx.fillStyle = `rgba(${rgb},${.35 + energy * .5})`
        ctx.beginPath(); ctx.arc(c + Math.cos(p.angle) * r, c + Math.sin(p.angle) * r, p.size, 0, Math.PI * 2); ctx.fill()
      }

      // Arcos internos de "processamento"
      ring(size * .25, 3, .8, 6, .35, phase * (m === 'thinking' ? 2.4 : 1.1), rgb)
      ring(size * .205, 1, .5, 24, .08, -phase * 1.6, rgb)

      // Núcleo hexagonal
      const core = size * (.13 + energy * .015)
      ctx.beginPath()
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3 + phase * .2
        const x = c + Math.cos(a) * core, y = c + Math.sin(a) * core
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y)
      }
      ctx.closePath()
      const fill = ctx.createRadialGradient(c, c, 0, c, c, core)
      fill.addColorStop(0, 'rgba(255,255,255,.95)')
      fill.addColorStop(.45, `rgba(${rgb},.85)`)
      fill.addColorStop(1, `rgba(${rgb},.15)`)
      ctx.fillStyle = fill
      ctx.shadowColor = `rgba(${rgb},1)`; ctx.shadowBlur = 25 + energy * 30
      ctx.fill(); ctx.shadowBlur = 0
      ctx.strokeStyle = `rgba(${rgb},.9)`; ctx.lineWidth = 1.2; ctx.stroke()

      frame = requestAnimationFrame(draw)
    }
    const visibility = () => {
      cancelAnimationFrame(frame)
      if (!document.hidden) { last = performance.now(); frame = requestAnimationFrame(draw) }
    }
    document.addEventListener('visibilitychange', visibility)
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', visibility) }
    // O canvas é recriado só quando o tamanho muda; modo/nível vêm por ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size])

  return (
    <button type="button" className="reactor" style={{ width: size, height: size }} onClick={onClick} aria-label={label || 'Núcleo do Jarvis'} disabled={!onClick}>
      <canvas ref={canvas} style={{ width: size, height: size }} />
    </button>
  )
}
