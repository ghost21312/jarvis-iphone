import { useMemo, useState } from 'react'
import { Bell, Brain, ChevronLeft, ChevronRight, ListChecks, LogOut, MonitorSmartphone, RefreshCw, Search, Settings, Trash2 } from 'lucide-react'
import { Empty, ErrorLine, Panel } from '../ui/kit'
import type { Page } from '../core/navigation'
import type { TaskItem } from '../core/tasks'
import type { Memory, Notice } from '../core/types'
import type { PollState } from '../core/usePoll'
import { sinceLabel } from '../core/presence'
import { KEEP_AWAKE_KEY, readVoiceGain } from '../core/useCall'
import { CORE_HOST } from '../core/client'

type Props = {
  page: Page | null
  onPage: (page: Page | null) => void
  tasks: PollState<TaskItem[]>
  notices: PollState<Notice[]>
  memory: PollState<{ memories?: Memory[]; updatedAt?: string }>
  onForget: (id: string) => Promise<void>
  onVolume: (value: number) => void
  onSignOut: () => void
  onDevices: () => void
  pcLabel?: string
  sessionExpires?: string
}

const ITEMS: { page: Page; label: string; hint: string; icon: typeof Bell }[] = [
  { page: 'tasks', label: 'Tarefas', hint: 'Jobs em segundo plano e lembretes', icon: ListChecks },
  { page: 'memory', label: 'Memória', hint: 'O que o Jarvis lembra sobre você', icon: Brain },
  { page: 'notifications', label: 'Avisos', hint: 'Notificações enviadas pelo Core', icon: Bell },
  { page: 'settings', label: 'Ajustes', hint: 'Voz, tela, sessão e versão', icon: Settings },
]

export function More(props: Props) {
  const { page, onPage } = props
  if (!page) {
    return (
      <main className="screen more">
        <header className="screen-head"><span /><h2>Mais</h2><span /></header>
        <nav className="menu">
          <button type="button" onClick={props.onDevices}>
            <MonitorSmartphone size={22} /><span><strong>Dispositivos</strong><small>{props.pcLabel || 'PC, Core e este iPhone'}</small></span><ChevronRight size={18} />
          </button>
          {ITEMS.map(item => {
            const Icon = item.icon
            return (
              <button key={item.page} type="button" onClick={() => onPage(item.page)}>
                <Icon size={22} /><span><strong>{item.label}</strong><small>{item.hint}</small></span><ChevronRight size={18} />
              </button>
            )
          })}
        </nav>
      </main>
    )
  }
  const title = ITEMS.find(item => item.page === page)?.label
  return (
    <main className={'screen more page-' + page}>
      <header className="screen-head">
        <button type="button" className="icon-button" onClick={() => onPage(null)} aria-label="Voltar"><ChevronLeft size={24} /></button>
        <h2>{title}</h2>
        {page !== 'settings'
          ? <button type="button" className="icon-button" onClick={() => (page === 'tasks' ? props.tasks : page === 'memory' ? props.memory : props.notices).refresh()} aria-label="Atualizar"><RefreshCw size={19} /></button>
          : <span />}
      </header>
      {page === 'tasks' && <Tasks state={props.tasks} />}
      {page === 'memory' && <Memories state={props.memory} onForget={props.onForget} />}
      {page === 'notifications' && <Notices state={props.notices} />}
      {page === 'settings' && <SettingsPage onVolume={props.onVolume} onSignOut={props.onSignOut} sessionExpires={props.sessionExpires} />}
    </main>
  )
}

function Tasks({ state }: { state: PollState<TaskItem[]> }) {
  const [tab, setTab] = useState<'active' | 'history'>('active')
  const items = (state.data || []).filter(item => tab === 'active' ? item.status === 'active' : item.status !== 'active')
  return (
    <>
      <div className="segmented" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'active'} onClick={() => setTab('active')}>Em andamento</button>
        <button type="button" role="tab" aria-selected={tab === 'history'} onClick={() => setTab('history')}>Histórico</button>
      </div>
      <ErrorLine text={state.error} onRetry={state.refresh} />
      {state.data && !items.length && <Empty>{tab === 'active' ? 'Nenhuma tarefa em andamento. Peça algo como “pesquise…” ou “me lembra de…”.' : 'Nada no histórico ainda.'}</Empty>}
      {items.map(item => (
        <Panel key={item.key} tone={item.status === 'active' ? 'amber' : item.status === 'done' ? 'cyan' : 'red'} className="task">
          <div className="task-head"><strong>{item.title}</strong><span className={'badge ' + item.status}>{item.label}</span></div>
          {item.percent !== null && item.status === 'active' && <div className="bar" aria-label={`${item.percent}%`}><i style={{ width: item.percent + '%' }} /></div>}
          {item.detail && <p>{item.detail}</p>}
          <small>{item.origin}{item.at ? ' · ' + sinceLabel(item.at) : ''}</small>
        </Panel>
      ))}
    </>
  )
}

function Memories({ state, onForget }: { state: PollState<{ memories?: Memory[] }>; onForget: (id: string) => Promise<void> }) {
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState('')
  const list = useMemo(() => {
    const q = query.trim().toLowerCase()
    return (state.data?.memories || []).filter(item => !q || item.content.toLowerCase().includes(q) || item.category.toLowerCase().includes(q))
  }, [state.data, query])
  return (
    <>
      <label className="field search"><Search size={16} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar na memória" aria-label="Buscar na memória" /></label>
      <ErrorLine text={state.error} onRetry={state.refresh} />
      {state.data && !list.length && <Empty>{query ? 'Nada encontrado.' : 'Nenhuma memória compartilhada ainda.'}</Empty>}
      {list.map(item => (
        <Panel key={item.id} tone="dim" className="memory">
          <p>{item.content}</p>
          <footer>
            <small>{item.category} · {sinceLabel(item.createdAt)}</small>
            <button type="button" className="icon-button" disabled={busy === item.id} aria-label="Esquecer"
              onClick={async () => { if (!window.confirm('O Jarvis vai esquecer isso. Continuar?')) return; setBusy(item.id); try { await onForget(item.id) } finally { setBusy('') } }}>
              <Trash2 size={16} />
            </button>
          </footer>
        </Panel>
      ))}
    </>
  )
}

function Notices({ state }: { state: PollState<Notice[]> }) {
  return (
    <>
      <ErrorLine text={state.error} onRetry={state.refresh} />
      {state.data && !state.data.length && <Empty>Nenhum aviso ainda.</Empty>}
      {(state.data || []).map(item => (
        <Panel key={item.id} tone="dim" className="notice">
          <strong>{item.title}</strong>
          <p>{item.body}</p>
          <small>{sinceLabel(item.at)}{item.delivered === 0 ? ' · não entregue como push' : ''}</small>
        </Panel>
      ))}
    </>
  )
}

function SettingsPage({ onVolume, onSignOut, sessionExpires }: { onVolume: (value: number) => void; onSignOut: () => void; sessionExpires?: string }) {
  const [volume, setVolume] = useState(readVoiceGain)
  const [awake, setAwake] = useState(() => localStorage.getItem(KEEP_AWAKE_KEY) !== 'false')
  return (
    <>
      <Panel title="VOZ">
        <label className="slider">
          <span>Volume do Jarvis <b>{Math.round(volume * 100)}%</b></span>
          <input type="range" min={0.5} max={1.4} step={0.05} value={volume} onChange={event => { const value = Number(event.target.value); setVolume(value); onVolume(value) }} />
        </label>
        <label className="toggle">
          <span>Manter a tela ligada durante a chamada</span>
          <input type="checkbox" checked={awake} onChange={event => { setAwake(event.target.checked); localStorage.setItem(KEEP_AWAKE_KEY, String(event.target.checked)) }} />
        </label>
      </Panel>
      <Panel title="SESSÃO">
        <p className="note">Este iPhone está pareado com o Jarvis Core{sessionExpires ? ' até ' + new Date(sessionExpires).toLocaleDateString('pt-BR') : ''}. Desconectar revoga a sessão no Core.</p>
        <button type="button" className="danger" onClick={() => { if (window.confirm('Desconectar este iPhone do Jarvis?')) onSignOut() }}><LogOut size={18} /> Desconectar iPhone</button>
      </Panel>
      <Panel title="SOBRE">
        <dl className="about">
          <dt>Versão</dt><dd>{__APP_VERSION__} (build {__APP_BUILD__})</dd>
          <dt>Commit</dt><dd>{__APP_COMMIT__}</dd>
          <dt>Core</dt><dd>{CORE_HOST.replace('https://', '')}</dd>
        </dl>
      </Panel>
    </>
  )
}
