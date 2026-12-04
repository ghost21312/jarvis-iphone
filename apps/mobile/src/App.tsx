import { useCallback, useEffect, useMemo, useState } from 'react'
import { Download, Phone, X } from 'lucide-react'
import { TabBar, TopBar, formatDuration } from './ui/kit'
import type { OrbMood } from './ui/Orb'
import { Pairing } from './screens/Pairing'
import { Home } from './screens/Home'
import { Chat } from './screens/Chat'
import { Call } from './screens/Call'
import { Devices } from './screens/Devices'
import { More } from './screens/More'
import * as core from './core/client'
import type { Session } from './core/types'
import { usePoll } from './core/usePoll'
import { useChat } from './core/useChat'
import { useCall } from './core/useCall'
import { mergeTasks } from './core/tasks'
import { haptic, onResume, setupStatusBar } from './core/native'
import type { Destination, Page, Tab } from './core/navigation'
import { loadCallCards, saveCallCard, type CallCard } from './core/callLog'
import { checkForUpdate, confirmWebReady, DISMISS_KEY, scarletLink, type Latest } from './core/updates'
import { primaryComputer, computerPresence } from './core/presence'

export function App() {
  const [session, setSession] = useState<Session | null>(() => core.loadSession())
  const [tab, setTab] = useState<Tab>('chat')
  const [page, setPage] = useState<Page | null>(null)
  const [callVisible, setCallVisible] = useState(false)
  const [draft, setDraft] = useState('')
  const [cards, setCards] = useState<CallCard[]>(() => loadCallCards())
  const [update, setUpdate] = useState<Latest | null>(null)

  const signOut = useCallback(() => {
    const current = core.loadSession()
    if (current) void core.revoke(current).catch(() => { /* sessão já inválida */ })
    core.saveSession(null); setSession(null); setTab('chat'); setPage(null)
  }, [])
  // 401 do Core = sessão revogada/expirada: volta ao pareamento.
  const expired = useCallback(() => { core.saveSession(null); setSession(null) }, [])

  const chat = useChat(session, expired)
  const navigate = useCallback((destination: Destination) => {
    setTab(destination.tab); setPage(destination.page ?? null); setCallVisible(false)
  }, [])
  const onEnded = useCallback((card: CallCard) => setCards(saveCallCard(card)), [])
  const call = useCall({ session, ensureChat: chat.ensureChat, onMessage: chat.append, onNavigate: navigate, onEnded })

  useEffect(() => { void setupStatusBar(); confirmWebReady() }, [])

  // Aviso de IPA novo (parte nativa mudou). Interface nova chega sozinha.
  const lookForUpdate = useCallback(() => {
    void checkForUpdate(core.deadline(undefined, 8000)).then(found => setUpdate(found?.latest ?? null)).catch(() => {})
  }, [])
  useEffect(() => { lookForUpdate() }, [lookForUpdate])

  // Status em tempo quase real. Intervalos pensados para não estourar a cota do Core.
  const health = usePoll(useMemo(() => (signal: AbortSignal) => core.health(session, signal), [session]), 30_000)
  const devices = usePoll(useMemo(() => session ? (signal: AbortSignal) => core.devices(session, signal) : null, [session]), 10_000, expired)
  const tasks = usePoll(useMemo(() => session ? async (signal: AbortSignal) => {
    const [jobs, reminders] = await Promise.all([core.backgroundJobs(session, signal), core.reminders(session, signal)])
    return mergeTasks(jobs, reminders)
  } : null, [session]), tab === 'more' && page === 'tasks' ? 5_000 : 45_000, expired)
  const notices = usePoll(useMemo(() => session ? (signal: AbortSignal) => core.notifications(session, signal) : null, [session]), 60_000, expired)
  const memory = usePoll(useMemo(() => session && tab === 'more' && page === 'memory' ? (signal: AbortSignal) => core.memories(session, signal) : null, [session, tab, page]), 120_000, expired)

  // Voltou do segundo plano: atualiza presença do PC na hora.
  useEffect(() => {
    let dispose: (() => void) | null = null
    void onResume(() => { devices.refresh(); health.refresh(); lookForUpdate() }).then(remove => { dispose = remove })
    return () => dispose?.()
  }, [devices.refresh, health.refresh, lookForUpdate])

  const startCall = useCallback(() => {
    setCallVisible(true)
    if (!call.open) void call.start()
  }, [call])
  useEffect(() => { if (!call.open) setCallVisible(false) }, [call.open])

  const ask = useCallback((text: string) => { setDraft(text); setTab('chat'); void haptic('light') }, [])
  const forget = useCallback(async (id: string) => {
    if (!session) return
    await core.deleteMemory(session, id)
    memory.refresh()
  }, [session, memory])

  if (!session) return <Pairing onPaired={next => { core.saveSession(next); setSession(next) }} />

  const callMode: OrbMood = call.open ? (call.state as OrbMood) : 'idle'
  const coreOnline = health.data ? health.data.ok : null
  const mood: OrbMood = call.open ? (call.answeredAt ? (call.muted ? 'muted' : call.state as OrbMood) : 'connecting') : coreOnline === false ? 'offline' : 'idle'
  const pc = devices.data ? primaryComputer(devices.data) : null
  const presence = computerPresence(devices.data)
  const pcLabel = pc ? `${pc.label || 'PC'} · ${presence === 'online' ? 'ligado e conectado' : 'desconectado'}` : undefined
  const openTab = (next: Tab) => { setTab(next); if (next !== 'more') setPage(null); void haptic('light') }
  return (
    <div className={'app tab-' + tab}>
      <div className="backdrop" aria-hidden />
      {tab !== 'chat' && <TopBar coreOnline={coreOnline} />}
      {update && (
        <div className="update-banner" role="status">
          <div><strong>Atualização disponível</strong><small>{update.notes || `Versão ${update.version} (build ${update.build}) com melhorias no app.`}</small></div>
          <a className="update-go" href={scarletLink(update.ipaUrl)}>Atualizar</a>
          <a className="icon-button" href={update.ipaUrl} target="_blank" rel="noreferrer" aria-label="Baixar o IPA no Safari"><Download size={18} /></a>
          <button type="button" className="icon-button" aria-label="Agora não" onClick={() => { localStorage.setItem(DISMISS_KEY, String(update.build)); setUpdate(null) }}><X size={18} /></button>
        </div>
      )}
      {call.open && !callVisible && (
        <button type="button" className="call-pill" onClick={() => setCallVisible(true)}>
          <Phone size={14} /> {call.answeredAt ? <>Em ligação · {call.muted ? 'mudo' : call.state === 'speaking' ? 'Jarvis falando' : 'ouvindo'} · <CallTimer since={call.answeredAt} /></> : 'Ligando…'}
        </button>
      )}
      <div className="content">
        {tab === 'chat' && <Chat chat={chat} onCall={startCall} onMenu={() => openTab('more')} draft={draft} onDraftUsed={() => setDraft('')}
          cards={cards} mood={mood} level={call.level} online={coreOnline} calling={call.open}
          status={coreOnline === false ? 'Core fora do ar' : coreOnline === null ? 'Conectando…' : presence === 'online' ? 'Online · PC conectado' : 'Online · PC desligado'} />}
        {tab === 'home' && <Home devices={devices.data} devicesError={devices.error} core={health.data} tasks={tasks.data} notices={notices.data}
          calling={call.open} callMode={callMode} level={call.level} onCall={startCall} onAsk={ask} onOpen={navigate} />}
        {tab === 'devices' && <Devices devices={devices.data} error={devices.error} updatedAt={devices.updatedAt} loading={devices.loading} core={health.data} sessionExpires={session.expiresAt} onRefresh={() => { devices.refresh(); health.refresh() }} />}
        {tab === 'more' && <More page={page} onPage={setPage} tasks={tasks} notices={notices} memory={memory} onForget={forget} onVolume={call.setVolume} onSignOut={signOut} sessionExpires={session.expiresAt}
          onDevices={() => openTab('devices')} pcLabel={pcLabel} />}
      </div>
      <TabBar tab={tab} onTab={openTab} mood={mood} />
      {call.open && callVisible && <Call call={call} onMinimize={() => setCallVisible(false)} />}
    </div>
  )
}

function CallTimer({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  return <>{formatDuration(now - since)}</>
}
