import { useCallback, useEffect, useMemo, useState } from 'react'
import { Phone } from 'lucide-react'
import { TabBar, TopBar, formatDuration } from './ui/kit'
import type { ReactorMode } from './ui/Reactor'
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

export function App() {
  const [session, setSession] = useState<Session | null>(() => core.loadSession())
  const [tab, setTab] = useState<Tab>('home')
  const [page, setPage] = useState<Page | null>(null)
  const [callVisible, setCallVisible] = useState(false)
  const [draft, setDraft] = useState('')

  const signOut = useCallback(() => {
    const current = core.loadSession()
    if (current) void core.revoke(current).catch(() => { /* sessão já inválida */ })
    core.saveSession(null); setSession(null); setTab('home'); setPage(null)
  }, [])
  // 401 do Core = sessão revogada/expirada: volta ao pareamento.
  const expired = useCallback(() => { core.saveSession(null); setSession(null) }, [])

  const chat = useChat(session, expired)
  const navigate = useCallback((destination: Destination) => {
    setTab(destination.tab); setPage(destination.page ?? null); setCallVisible(false)
  }, [])
  const call = useCall({ session, ensureChat: chat.ensureChat, onMessage: chat.append, onNavigate: navigate })

  useEffect(() => { void setupStatusBar() }, [])

  // Status em tempo quase real. Intervalos pensados para não estourar a cota do Core.
  const health = usePoll(useMemo(() => (signal: AbortSignal) => core.health(signal), []), 30_000)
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
    void onResume(() => { devices.refresh(); health.refresh() }).then(remove => { dispose = remove })
    return () => dispose?.()
  }, [devices.refresh, health.refresh])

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

  const callMode: ReactorMode = call.open ? (call.state as ReactorMode) : 'idle'
  return (
    <div className="app">
      <div className="backdrop" aria-hidden />
      <TopBar coreOnline={health.data ? health.data.ok : null} />
      {call.open && !callVisible && (
        <button type="button" className="call-pill" onClick={() => setCallVisible(true)}>
          <Phone size={14} /> Em chamada · {call.muted ? 'mudo' : call.state === 'speaking' ? 'Jarvis falando' : 'ouvindo'} · <CallTimer since={call.startedAt} />
        </button>
      )}
      <div className="content">
        {tab === 'home' && <Home devices={devices.data} devicesError={devices.error} core={health.data} tasks={tasks.data} notices={notices.data}
          calling={call.open} callMode={callMode} level={call.level} onCall={startCall} onAsk={ask} onOpen={navigate} />}
        {tab === 'chat' && <Chat chat={chat} onCall={startCall} draft={draft} onDraftUsed={() => setDraft('')} />}
        {tab === 'devices' && <Devices devices={devices.data} error={devices.error} updatedAt={devices.updatedAt} loading={devices.loading} core={health.data} sessionExpires={session.expiresAt} onRefresh={() => { devices.refresh(); health.refresh() }} />}
        {tab === 'more' && <More page={page} onPage={setPage} tasks={tasks} notices={notices} memory={memory} onForget={forget} onVolume={call.setVolume} onSignOut={signOut} sessionExpires={session.expiresAt} />}
      </div>
      <TabBar tab={tab} onTab={next => { setTab(next); if (next !== 'more') setPage(null); void haptic('light') }} onCall={startCall} calling={call.open} />
      {call.open && callVisible && <Call call={call} onMinimize={() => setCallVisible(false)} />}
    </div>
  )
}

function CallTimer({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  return <>{formatDuration(now - since)}</>
}
