import { Cpu, Cloud, ListChecks, Bell, ChevronRight, Sparkles } from 'lucide-react'
import { Reactor, type ReactorMode } from '../ui/Reactor'
import { Dot, Panel } from '../ui/kit'
import { computerPresence, greeting, primaryComputer, sinceLabel } from '../core/presence'
import type { CoreDevice, Notice } from '../core/types'
import type { TaskItem } from '../core/tasks'
import type { Destination } from '../core/navigation'

type Props = {
  devices: CoreDevice[] | null
  devicesError: string
  core: { ok: boolean; latencyMs: number } | null
  tasks: TaskItem[] | null
  notices: Notice[] | null
  calling: boolean
  callMode: ReactorMode
  level: () => number
  onCall: () => void
  onAsk: (text: string) => void
  onOpen: (destination: Destination) => void
}

const SUGGESTIONS = [
  'Como está meu PC agora?',
  'O que tenho na agenda hoje?',
  'Quais tarefas estão pendentes?',
  'Me dá um resumo das notícias de hoje',
]

export function Home({ devices, devicesError, core, tasks, notices, calling, callMode, level, onCall, onAsk, onOpen }: Props) {
  const pc = devices ? primaryComputer(devices) : null
  const presence = computerPresence(devices)
  const active = tasks?.filter(task => task.status === 'active') || []
  const coreOk = core?.ok ?? null
  const mode: ReactorMode = calling ? callMode : coreOk === false ? 'offline' : 'idle'
  const status = coreOk === null ? 'Verificando sistemas…'
    : !coreOk ? 'Core fora do ar. Funções na nuvem indisponíveis.'
    : presence === 'online' ? 'Todos os sistemas operacionais.'
    : presence === 'offline' ? 'Core online. PC desligado ou desconectado.' : 'Core online.'

  return (
    <main className="screen home">
      <section className="hero">
        <Reactor mode={mode} size={232} level={level} onClick={onCall} label={calling ? 'Voltar para a chamada' : 'Iniciar chamada com o Jarvis'} />
        <h1>{greeting()}, senhor.</h1>
        <p className={'status-line' + (coreOk === false ? ' bad' : '')}>{status}</p>
        <button className="primary call-cta" type="button" onClick={onCall}>{calling ? 'Voltar para a chamada' : 'Ligar para o Jarvis'}</button>
      </section>

      <div className="grid-2">
        <Panel title="COMPUTADOR" tone={presence === 'online' ? 'green' : presence === 'offline' ? 'red' : 'dim'} onClick={() => onOpen({ tab: 'devices' })}>
          <div className="stat">
            <Cpu size={20} />
            <div>
              <strong><Dot tone={presence === 'online' ? 'green' : presence === 'offline' ? 'red' : 'dim'} />{presence === 'online' ? 'Conectado' : presence === 'offline' ? 'Desconectado' : '—'}</strong>
              <small>{pc ? pc.label : devicesError ? 'Sem resposta do Core' : 'Nenhum PC pareado'}</small>
              {pc && <small>{pc.online ? 'ativo ' : 'visto '}{sinceLabel(pc.lastSeen)}</small>}
            </div>
          </div>
        </Panel>
        <Panel title="JARVIS CORE" tone={coreOk === false ? 'red' : coreOk ? 'cyan' : 'dim'} onClick={() => onOpen({ tab: 'devices' })}>
          <div className="stat">
            <Cloud size={20} />
            <div>
              <strong><Dot tone={coreOk === null ? 'dim' : coreOk ? 'green' : 'red'} />{coreOk === null ? '—' : coreOk ? 'Online' : 'Fora do ar'}</strong>
              <small>Cloudflare</small>
              {core && <small>{core.latencyMs} ms</small>}
            </div>
          </div>
        </Panel>
        <Panel title="TAREFAS" tone={active.length ? 'amber' : 'dim'} onClick={() => onOpen({ tab: 'more', page: 'tasks' })}>
          <div className="stat">
            <ListChecks size={20} />
            <div>
              <strong>{tasks ? active.length : '—'} {active.length === 1 ? 'ativa' : 'ativas'}</strong>
              <small>{active[0]?.title || 'Nada em andamento'}</small>
            </div>
          </div>
        </Panel>
        <Panel title="AVISOS" tone="dim" onClick={() => onOpen({ tab: 'more', page: 'notifications' })}>
          <div className="stat">
            <Bell size={20} />
            <div>
              <strong>{notices?.[0] ? sinceLabel(notices[0].at) : '—'}</strong>
              <small>{notices?.[0]?.title || 'Sem avisos recentes'}</small>
            </div>
          </div>
        </Panel>
      </div>

      <Panel title="PEDIDOS RÁPIDOS" right={<Sparkles size={14} />}>
        <ul className="suggestions">
          {SUGGESTIONS.map(text => (
            <li key={text}><button type="button" onClick={() => onAsk(text)}>{text}<ChevronRight size={16} /></button></li>
          ))}
        </ul>
      </Panel>
    </main>
  )
}
