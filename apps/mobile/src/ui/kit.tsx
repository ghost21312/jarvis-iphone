import { useEffect, useState, type ReactNode } from 'react'
import { Home, LayoutGrid } from 'lucide-react'
import { Mascot, type MascotMood } from './Mascot'
import type { Tab } from '../core/navigation'

/** Cartão HUD com cantos marcados. */
export function Panel({ title, right, children, tone = 'cyan', className = '', onClick }: { title?: string; right?: ReactNode; children: ReactNode; tone?: 'cyan' | 'amber' | 'red' | 'green' | 'dim'; className?: string; onClick?: () => void }) {
  const Tag = onClick ? 'button' : 'section'
  return (
    <Tag className={`panel tone-${tone} ${className}`} onClick={onClick} type={onClick ? 'button' : undefined}>
      <i className="corner tl" /><i className="corner tr" /><i className="corner bl" /><i className="corner br" />
      {(title || right) && <header className="panel-head"><span>{title}</span>{right}</header>}
      {children}
    </Tag>
  )
}

export function Dot({ tone }: { tone: 'green' | 'red' | 'amber' | 'dim' | 'cyan' }) {
  return <span className={`dot dot-${tone}`} aria-hidden />
}

export function Clock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 15_000); return () => clearInterval(t) }, [])
  return (
    <div className="clock" aria-label="Hora atual">
      <strong>{now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</strong>
      <small>{now.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }).replace('.', '')}</small>
    </div>
  )
}

export function TopBar({ coreOnline, title }: { coreOnline: boolean | null; title?: string }) {
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark">J.A.R.V.I.S</span>
        <small><Dot tone={coreOnline === null ? 'dim' : coreOnline ? 'green' : 'red'} />{title || (coreOnline === null ? 'verificando Core' : coreOnline ? 'Core online' : 'Core indisponível')}</small>
      </div>
      <Clock />
    </header>
  )
}

/**
 * Barra inferior com três botões: Início (a conversa), o mascote no centro
 * (painel do Jarvis: PC, Core, tarefas) e Mais (dispositivos, tarefas,
 * memória, avisos, ajustes).
 */
export function TabBar({ tab, onTab, mood }: { tab: Tab; onTab: (tab: Tab) => void; mood: MascotMood }) {
  const active = (id: Tab) => tab === id || (id === 'more' && tab === 'devices')
  return (
    <nav className="tabbar" aria-label="Navegação">
      <button type="button" className={'tab' + (active('chat') ? ' active' : '')} onClick={() => onTab('chat')} aria-current={active('chat') ? 'page' : undefined}>
        <Home size={22} strokeWidth={1.8} /><span>Início</span>
      </button>
      <button type="button" className={'tab-mascot' + (active('home') ? ' active' : '')} onClick={() => onTab('home')} aria-label="Painel do Jarvis" aria-current={active('home') ? 'page' : undefined}>
        <Mascot mood={mood} size={58} />
      </button>
      <button type="button" className={'tab' + (active('more') ? ' active' : '')} onClick={() => onTab('more')} aria-current={active('more') ? 'page' : undefined}>
        <LayoutGrid size={22} strokeWidth={1.8} /><span>Mais</span>
      </button>
    </nav>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>
}

export function ErrorLine({ text, onRetry }: { text: string; onRetry?: () => void }) {
  if (!text) return null
  return <p className="error-line" role="alert">{text}{onRetry && <button type="button" onClick={onRetry}>Tentar de novo</button>}</p>
}

export function formatDuration(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const m = Math.floor(total / 60), s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}
