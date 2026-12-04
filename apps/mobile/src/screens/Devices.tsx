import { Cloud, Cpu, RefreshCw, Smartphone, Server } from 'lucide-react'
import { Dot, Empty, ErrorLine, Panel } from '../ui/kit'
import { capabilityGroups, primaryComputer, sinceLabel } from '../core/presence'
import type { CoreDevice } from '../core/types'
import { CORE_HOST } from '../core/client'
import { isNativeApp } from '../core/native'

type Props = {
  devices: CoreDevice[] | null
  error: string
  updatedAt: number
  loading: boolean
  core: { ok: boolean; latencyMs: number } | null
  sessionExpires?: string
  onRefresh: () => void
}

const when = (iso?: string | null) => iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'

export function Devices({ devices, error, updatedAt, loading, core, sessionExpires, onRefresh }: Props) {
  const pc = devices ? primaryComputer(devices) : null
  const others = (devices || []).filter(device => device.id !== pc?.id)

  return (
    <main className="screen devices">
      <header className="screen-head">
        <span />
        <h2>Dispositivos</h2>
        <button type="button" className={'icon-button' + (loading ? ' spinning' : '')} onClick={onRefresh} aria-label="Atualizar"><RefreshCw size={20} /></button>
      </header>
      <ErrorLine text={error} onRetry={onRefresh} />

      {pc ? <DeviceCard device={pc} primary /> : devices && <Panel title="COMPUTADOR" tone="dim"><Empty>Nenhum PC registrado no Core. Inicie o Windows Node no PC (npm run cloud:node) para ele aparecer aqui.</Empty></Panel>}

      <Panel title="JARVIS CORE" tone={core?.ok === false ? 'red' : 'cyan'}>
        <div className="device-row">
          <Cloud size={26} />
          <div>
            <strong><Dot tone={core === null ? 'dim' : core.ok ? 'green' : 'red'} />{core === null ? 'Verificando…' : core.ok ? 'Online' : 'Fora do ar'}</strong>
            <small>{CORE_HOST.replace('https://', '')}</small>
          </div>
          {core && <span className="metric">{core.latencyMs}<small>ms</small></span>}
        </div>
        <p className="note">Memória, agenda, pesquisas e tarefas continuam funcionando com o PC desligado. Ações no computador ficam indisponíveis até o PC voltar.</p>
      </Panel>

      <Panel title="ESTE IPHONE" tone="cyan">
        <div className="device-row">
          <Smartphone size={26} />
          <div>
            <strong><Dot tone="green" />Pareado</strong>
            <small>{isNativeApp() ? 'App JARVIS' : 'Navegador (desenvolvimento)'} · sessão até {when(sessionExpires)}</small>
          </div>
        </div>
      </Panel>

      {others.map(device => <DeviceCard key={device.id} device={device} />)}
      <small className="fine center">{updatedAt ? 'Atualizado ' + sinceLabel(new Date(updatedAt).toISOString()) + ' · a cada 10 s' : 'Carregando…'}</small>
    </main>
  )
}

function DeviceCard({ device, primary = false }: { device: CoreDevice; primary?: boolean }) {
  const Icon = primary ? Cpu : Server
  const groups = capabilityGroups(device.capabilities || [])
  return (
    <Panel title={primary ? 'COMPUTADOR PRINCIPAL' : 'NODE'} tone={device.online ? 'green' : 'red'} className={primary ? 'device-primary' : ''}>
      <div className="device-row">
        <div className={'presence-ring ' + (device.online ? 'on' : 'off')}><Icon size={primary ? 30 : 24} /></div>
        <div>
          <strong className="big"><Dot tone={device.online ? 'green' : 'red'} />{device.online ? 'Ligado e conectado' : 'Desconectado'}</strong>
          <small>{device.label}</small>
          <small>{device.online ? `Conectado desde ${when(device.connectedAt)}` : `Último contato ${sinceLabel(device.lastSeen)} (${when(device.lastSeen)})`}</small>
        </div>
      </div>
      {groups.length > 0 && <ul className="chips">{groups.map(group => <li key={group}>{group}</li>)}</ul>}
      {!device.online && primary && <p className="note warn">Com o PC desligado, pedidos de ação nele ficam indisponíveis. O Jarvis avisa em vez de fingir que executou.</p>}
    </Panel>
  )
}
