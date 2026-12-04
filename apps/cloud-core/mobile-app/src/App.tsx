import { useEffect, useRef, useState } from 'react'
import { ArrowUp, AudioLines, Check, ChevronRight, CircleAlert, Brain, ArrowDown, FlaskConical, GitPullRequest, History, ListChecks, LogOut, MessageSquare, Mic, MicOff, Plus, RefreshCw, Settings, ShieldCheck, X } from 'lucide-react'
import { api, ApiError, CHAT_KEY, importLocalLinkFromHash, loadSession, loadLocalLink, localRead, post, streamChat, SESSION_KEY, type Message, type Session } from './api'
import { getOrCreateLocalChatId, loadLocalChatMessages, persistLocalChatMessages, removeLocalChat } from './local-conversation'
import { VoiceController, type VoiceState } from './voice'
import { RemoteMouse } from './RemoteMouse'
import { startAuthentication, startRegistration } from '@simplewebauthn/browser'
import { SpeakerInference } from '../../../../src/lib/speaker-inference'
import { recordSpeakerSample } from './speaker'
import './styles.css'
import { taskList, taskTab, taskTitle, taskLabel, taskOrigin, taskPercent, taskStatus, type Job, type TaskTab } from './task-presentation'
import { JarvisMark } from './Signal'
import { Reactor } from './Reactor'
import { hudDestination } from './hud-navigation'
import './hud-mobile.css'
import { SiteEditor } from './SiteEditor'
import { ConnectedDevices } from './ConnectedDevices'

// Pair before initial session hydration. QR parameters live only in the URL
// fragment and are stripped immediately; never sent to Cloudflare Workers.
if (typeof window !== 'undefined') importLocalLinkFromHash()
type Chat = { id: string; title: string; created_at?: string; updated_at?: string; last_message_at?: string }
const chatPeriod = (chat: Chat) => {
  const at = new Date(chat.last_message_at || chat.updated_at || chat.created_at || 0)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const days = Math.floor((today.getTime() - at.getTime()) / 86400000)
  return days <= 0 ? 'Hoje' : days === 1 ? 'Ontem' : days < 7 ? 'Últimos 7 dias' : days < 30 ? 'Últimos 30 dias' : 'Anteriores'
}
const voiceLabels: Record<VoiceState, string> = { idle: 'Voz', connecting: 'Conectando', listening: 'Ouvindo', thinking: 'Consultando', speaking: 'Falando', muted: 'Microfone mutado', error: 'Voz desconectada' }

function App() {
  const [session, setSession] = useState(loadSession)
  const [chatId, setChatId] = useState(() => localStorage.getItem(CHAT_KEY) || '')
  const [messages, setMessages] = useState<Message[]>([]), [chats, setChats] = useState<Chat[]>([])
  const [view, setView] = useState<'chat' | 'tasks' | 'memory' | 'settings' | 'mouse'>('chat')
  const [panelOpen, setPanelOpen] = useState(false)
  const swipeStart = useRef<number | null>(null)
  const [panelNotice, setPanelNotice] = useState('')
  const [showNucleus, setShowNucleus] = useState(false)
  const [memories, setMemories] = useState<{id: string; content: string; category: string; createdAt: string}[]>([])
  const [memoryLoading, setMemoryLoading] = useState(false), [memoryError, setMemoryError] = useState('')
  const [memoryRefresh, setMemoryRefresh] = useState(0), [memoryStamp, setMemoryStamp] = useState('')
  const [memoryDeleting, setMemoryDeleting] = useState('')
  const [jobDeleting, setJobDeleting] = useState('')
  const [awayFromBottom, setAwayFromBottom] = useState(false)
  const followScroll = useRef(true)
  const [code, setCode] = useState(''), [text, setText] = useState(''), [error, setError] = useState('')
  const [loading, setLoading] = useState(false), [sending, setSending] = useState(false)
  const [replyPreview, setReplyPreview] = useState('')
  const [jobs, setJobs] = useState<Job[]>([]), [jobsLoading, setJobsLoading] = useState(false)
  const [taskFilter, setTaskFilter] = useState<TaskTab>('now')
  const [jobRefresh, setJobRefresh] = useState(0), [jobsError, setJobsError] = useState(false)
  const [online, setOnline] = useState(navigator.onLine)
  const [coreAvailable, setCoreAvailable] = useState(false)
  const [localActive, setLocalActive] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false), [voiceState, setVoiceState] = useState<VoiceState>('idle')
  const [muted, setMuted] = useState(false), [heard, setHeard] = useState(''), [spoken, setSpoken] = useState('')
  const [voiceDiagnostics, setVoiceDiagnostics] = useState('')
  const [keepScreenAwake, setKeepScreenAwake] = useState(() => localStorage.getItem('jarvis.mobile.keep-awake') !== 'false')
  const [wakeStatus, setWakeStatus] = useState<'active'|'blocked'|'unsupported'|'off'>('off')
  // Until speaker ownership is enrolled, default to explicit turn input. Acoustic
  // VAD alone cannot distinguish the owner from a TV presenter.
  const [voiceVolume, setVoiceVolume] = useState(() => {
    const configured = Number(localStorage.getItem('jarvis.voice.output-gain') || '1')
    return Number.isFinite(configured) ? Math.max(0.5, Math.min(1.4, configured)) : 1
  })
  const [showHistory, setShowHistory] = useState(false), [selectedJob, setSelectedJob] = useState<Job | null>(null)
  const [historyQuery, setHistoryQuery] = useState('')
  const [siteRequest,setSiteRequest] = useState('')
  const [reviewed, setReviewed] = useState(false), [patchBusy, setPatchBusy] = useState(false), [jobDetailLoading, setJobDetailLoading] = useState(false)
  const [patchStatus, setPatchStatus] = useState('')
  const [patchRetry, setPatchRetry] = useState(false)
  const [person, setPerson] = useState('person:arthur'), [speakerBusy, setSpeakerBusy] = useState(false)
  const [speakerSamples, setSpeakerSamples] = useState<number[][]>([]), [consent, setConsent] = useState(false)
  const [speakerStatus, setSpeakerStatus] = useState(''), [people, setPeople] = useState<{ personId: string; displayName: string }[]>([])
  const scroll = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const voice = useRef<VoiceController | null>(null), request = useRef<AbortController | null>(null), chatRef = useRef(chatId)
  const pendingChat = useRef<Promise<string> | null>(null), voiceGeneration = useRef(0)
  const retryMessage = useRef<{ id: string; text: string; chatId: string } | null>(null)
  const detailGeneration = useRef(0), patchPending = useRef(false)
  function chooseChat(id: string) { followScroll.current = true; chatRef.current = id; setChatId(id); localStorage.setItem(CHAT_KEY, id); setShowHistory(false) }
  function report(error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    setError(error instanceof Error ? error.message : String(error))
    if (error instanceof TypeError || error instanceof ApiError && error.status >= 500) setCoreAvailable(localActive)
    if (error instanceof ApiError && error.status === 401 && !localActive && !!session?.token) { localStorage.removeItem(SESSION_KEY); setSession(null); void stopVoice() }
  }
  async function ensureChat(sess: Session) {
    if (chatRef.current) return chatRef.current
    if (loadLocalLink()) {
      try {
        const pc = await localRead('/pc/status')
        if (pc?.online && pc?.source === 'direct-local') {
          const id = getOrCreateLocalChatId()
          chooseChat(id); setLocalActive(true)
          return id
        }
      } catch { /* PC offline; use cloud session only when needed */ }
    }
    if (!pendingChat.current) pendingChat.current = post(sess, '/chat/sessions', { title: 'Nova conversa', surface: 'ios-app' })
      .then(body => { chooseChat(body.session.id); return body.session.id as string })
      .finally(() => { pendingChat.current = null })
    return pendingChat.current
  }
  async function pair() {
    if (loading || !code.trim()) return
    setLoading(true); setError('')
    try {
      let clientId = localStorage.getItem('jarvis.cloud.client-id')
      if (!clientId) { clientId = 'iphone-' + crypto.randomUUID(); localStorage.setItem('jarvis.cloud.client-id', clientId) }
      const result = await api(null, '/client/exchange', { method: 'POST', body: JSON.stringify({ code: code.trim(), clientId, label: 'iPhone do Arthur' }) })
      if (!result.session?.token) throw new Error('Pareamento recusado.')
      localStorage.setItem(SESSION_KEY, JSON.stringify(result.session)); setSession(result.session); setCode('')
    } catch (error) { report(error) } finally { setLoading(false) }
  }
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update); window.addEventListener('offline', update)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update); request.current?.abort(); void voice.current?.stop() }
  }, [])
  useEffect(() => {
    const openMouse=()=>{setPanelOpen(true);setView('mouse');setShowHistory(false)}
    window.addEventListener('jarvis:open-mouse',openMouse)
    return ()=>window.removeEventListener('jarvis:open-mouse',openMouse)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    let disposed = false, wake: WakeLockSentinel | null = null, pending = false
    let retryCount = 0, retryTimer: ReturnType<typeof setTimeout> | null = null
    if (!keepScreenAwake) { setWakeStatus('off'); return }
    const requestWake = async () => {
      if (disposed || wake || pending || document.visibilityState !== 'visible') return
      if (!('wakeLock' in navigator)) { setWakeStatus('unsupported'); return }
      pending = true
      try {
        const held = await navigator.wakeLock.request('screen')
        if (disposed || document.visibilityState !== 'visible') { await held.release(); return }
        wake = held; retryCount = 0
        setWakeStatus('active')
        held.addEventListener('release', () => {
          if(wake !== held) return
          wake = null
          if(disposed) return
          setWakeStatus('blocked')
          if(document.visibilityState === 'visible' && retryCount < 4) {
            retryCount++
            retryTimer = setTimeout(() => void requestWake(), 700 * retryCount)
          }
        })
      } catch {
        if (!disposed) setWakeStatus('blocked')
        if(!disposed && document.visibilityState==='visible' && retryCount<4){
          retryCount++
          retryTimer=setTimeout(()=>void requestWake(),1000*retryCount)
        }
      }
      finally { pending = false }
    }
    const handleVisible = () => { if (document.visibilityState === 'visible') { retryCount=0; void requestWake() } }
    const handleGesture = () => { if (document.visibilityState === 'visible' && !wake) { retryCount=0;void requestWake() } }
    void requestWake()
    document.addEventListener('visibilitychange', handleVisible)
    document.addEventListener('pointerdown', handleGesture, { passive: true })
    document.addEventListener('touchstart', handleGesture, { passive: true })
    window.addEventListener('pageshow',handleVisible)
    window.addEventListener('focus',handleVisible)
    return () => { disposed = true; if(retryTimer)clearTimeout(retryTimer); document.removeEventListener('visibilitychange', handleVisible); document.removeEventListener('pointerdown', handleGesture); document.removeEventListener('touchstart', handleGesture); window.removeEventListener('pageshow',handleVisible);window.removeEventListener('focus',handleVisible); if (wake) void wake.release() }
  }, [keepScreenAwake])
  useEffect(() => {
    const viewport = window.visualViewport, root = document.documentElement
    const fit = () => {
      if (viewport && viewport.scale !== 1) return
      root.style.setProperty('--app-height', `${viewport?.height || window.innerHeight}px`)
      root.style.setProperty('--app-top', `${viewport?.offsetTop || 0}px`)
      root.dataset.keyboard = window.innerHeight - (viewport?.height || window.innerHeight) > 120 ? 'open' : 'closed'
    }
    fit(); viewport?.addEventListener('resize', fit); viewport?.addEventListener('scroll', fit); window.addEventListener('resize', fit)
    return () => { viewport?.removeEventListener('resize', fit); viewport?.removeEventListener('scroll', fit); window.removeEventListener('resize', fit); root.style.removeProperty('--app-height'); root.style.removeProperty('--app-top'); delete root.dataset.keyboard }
  }, [])
  useEffect(() => {
    if (!session) return
    const controller = new AbortController(); setLoading(true)
    void (async () => {
      try {
        // The PC must remain usable while the Core's Durable Object SQL quota
        // is exhausted. NEVER bootstrap a healthy direct PC via Core SQL.
        if (loadLocalLink()) {
          try {
            const status = await localRead('/pc/status')
            if (controller.signal.aborted) return
            if (status?.online && status?.source === 'direct-local') {
              const id = getOrCreateLocalChatId()
              chatRef.current = id
              localStorage.setItem(CHAT_KEY, id)
              setChatId(id)
              setMessages(loadLocalChatMessages(id))
              setChats([{ id, title: 'Conversa no PC', updated_at: new Date().toISOString() }])
              setLocalActive(true)
              setCoreAvailable(true)
              setError('')
              return
            }
          } catch (error) {
            if (error instanceof ApiError && [401,403].includes(error.status)) {
              setError('O pareamento HTTPS do PC precisa ser atualizado nos Ajustes.')
            }
          }
        }
        setLocalActive(false)
        const list = await api(session, '/chat/sessions', { signal: controller.signal })
        if (controller.signal.aborted) return
        setChats(list.sessions || []); setCoreAvailable(true)
        const id = await ensureChat(session)
        const body = await api(session, '/chat/sessions/' + encodeURIComponent(id), { signal: controller.signal })
        if (!controller.signal.aborted) setMessages(body.messages || [])
      } catch (error) { if (!controller.signal.aborted) report(error) }
      finally { if (!controller.signal.aborted) setLoading(false) }
    })()
    return () => controller.abort()
    // This bootstrap is intentionally keyed by the committed session and chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, chatId, online])
  useEffect(() => {
    if (localActive && !loading && chatId.startsWith('pc-local:')) {
      persistLocalChatMessages(chatId, messages)
    }
  }, [localActive, chatId, loading, messages])
  useEffect(() => { if (followScroll.current) scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: 'instant' }) }, [messages, replyPreview, view])
  useEffect(() => {
    if (!session || view !== 'memory') return
    const controller = new AbortController()
    setMemoryLoading(true); setMemoryError('')
    void api(session, '/memory/shared', { signal: controller.signal }).then(body => {
      if (!controller.signal.aborted) { setMemories(body.memories || []); setMemoryStamp(body.updatedAt || '') }
    }).catch(error => { if (!controller.signal.aborted) setMemoryError(error.message) })
      .finally(() => { if (!controller.signal.aborted) setMemoryLoading(false) })
    return () => controller.abort()
  }, [session, view, memoryRefresh, online])
  useEffect(() => {
    const el = input.current
    if (el) { el.style.height = 'auto'; el.style.height = Math.min(160, el.scrollHeight) + 'px' }
  }, [text])
  useEffect(() => { document.title = ({ chat: 'Conversa', tasks: 'Tarefas', memory: 'Memória', settings: 'Ajustes', mouse: 'Mouse remoto' })[view] + ' · Jarvis' }, [view])
  useEffect(() => {
    if (panelOpen) panelRef.current?.querySelector<HTMLButtonElement>('.hud-panel-close')?.focus()
    else document.querySelector<HTMLElement>('.hud-stage')?.focus({preventScroll:true})
  }, [panelOpen, view])
  function navigateHud(value: string) {
    const target = hudDestination(value)
    if (!target) return false
    setShowHistory(target === 'history')
    setPanelOpen(target !== 'home')
    if (target !== 'home') setView(target === 'history' ? 'chat' : target)
    if (target === 'chat') setShowNucleus(false)
    setPanelNotice(target === 'home' ? 'Painel fechado.' : 'Painel aberto.')
    return true
  }
  useEffect(() => {
    if (!session || view !== 'tasks') return
    let disposed = false, failed = false, controller: AbortController | null = null
    async function refresh() {
      if (document.hidden || controller || failed) return
      controller = new AbortController(); setJobsLoading(true)
      try {
        const deadline = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
        const [background, reminders] = await Promise.all([
          api(session, '/background/jobs', { signal: deadline }),
          api(session, '/tasks?status=all&limit=200', { signal: deadline }),
        ])
        const reminderJobs = (reminders.tasks || []).map((item: any) => ({
          id: item.id, source: 'cloud-reminder', status: item.status === 'pending' ? 'queued' : item.status,
          task_type: 'reminder', goal: item.title, stage: item.stage,
          progress: item.progress, created_at: item.createdAt, updated_at: item.updatedAt,
          result: item.status === 'completed' ? 'Lembrete concluído' : undefined,
        }))
        if (!disposed) { setJobs([...(background.jobs || []), ...reminderJobs]); setCoreAvailable(true); setJobsError(false) }
      } catch (error) { if (!disposed) { failed = true; setJobsError(true); report(error) } }
      finally { controller = null; if (!disposed) setJobsLoading(false) }
    }
    void refresh(); const timer = setInterval(() => void refresh(), 4000)
    return () => { disposed = true; controller?.abort(); clearInterval(timer) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, view, online, jobRefresh])
  async function send() {
    const value = text.trim(); if (!session || !value || sending) return
    if (navigateHud(value)) { setText(''); return }
    if (!online) return
    if (/^(?:jarvis[, ]+)?codex\b/i.test(value) && /\b(site|ecotyres|catálogo|catalogo)\b/i.test(value)) {
      setSiteRequest(value); setView('settings'); setText(''); return
    }
    followScroll.current = true; setAwayFromBottom(false); setShowNucleus(false); setSending(true); setReplyPreview(''); setError(''); setText('')
    const retry = retryMessage.current
    const id = retry?.text === value && retry.chatId === chatRef.current ? retry.id : 'mobile:' + crypto.randomUUID()
    retryMessage.current = { id, text: value, chatId: chatRef.current }
    setMessages(items => items.some(item => item.id === id) ? items : [...items, { id, role: 'user', text: value, at: new Date().toISOString() }])
    const controller = new AbortController(); request.current = controller
    try {
      const sessionId = await ensureChat(session)
      retryMessage.current = { id, text: value, chatId: sessionId }
      const body = await streamChat(session, { id, sessionId, text: value, channel: 'ios-app-text', surface: 'ios-app' }, preview => {
        if (!controller.signal.aborted && request.current === controller) setReplyPreview(preview)
      }, AbortSignal.any([controller.signal, AbortSignal.timeout(45000)]))
      retryMessage.current = null; setCoreAvailable(true)
      if (body.sessionId && body.sessionId !== chatRef.current && !controller.signal.aborted) {
        chooseChat(body.sessionId)
        setLocalActive(false)
      }
      if (body.message && !controller.signal.aborted) setMessages(items => [...items.filter(item => item.id !== body.message.id), body.message])
      if (body.interactionId === 'core:mouse-open-ui' && !controller.signal.aborted) setView('mouse')
    } catch (error) { if (!controller.signal.aborted) { setText(value); report(error) } }
    finally { if (request.current === controller) request.current = null; setReplyPreview(''); setSending(false); input.current?.focus() }
  }
  async function startVoice() {
    if (!session || voice.current || !online) return
    const generation = ++voiceGeneration.current
    setError(''); setVoiceOpen(true); setHeard(''); setSpoken(''); setMuted(false); setVoiceDiagnostics('')
    setVoiceState('connecting')
    try {
      const id = await ensureChat(session)
      if (generation !== voiceGeneration.current) return
      const controller = new VoiceController(session, id, { state: setVoiceState, navigate: navigateHud, heard: setHeard, spoken: setSpoken, error: setError, latency: ms => setVoiceDiagnostics(`Resposta em ${(ms / 1000).toFixed(1)} s`),
        message: message => setMessages(items => [...items.filter(item => item.id !== message.id), message]) })
      controller.setOutputVolume(voiceVolume)
      voice.current = controller; await controller.start()
      const native = (window as any).Capacitor?.Plugins?.JarvisNative
      if (native?.voiceDiagnostics) {
        const diag = await native.voiceDiagnostics().catch(() => null)
        if (generation === voiceGeneration.current && diag) {
          const route = String(diag.route || 'audio')
          const buffer = Number(diag.ioBufferDurationMs || 0)
          const input = Number(diag.inputLatencyMs || 0)
          const output = Number(diag.outputLatencyMs || 0)
          setVoiceDiagnostics([route, buffer ? `${buffer} ms buffer` : '', input || output ? `${input}/${output} ms` : ''].filter(Boolean).join(' · '))
        }
      }
    } catch (error) { if (generation === voiceGeneration.current) { report(error); setVoiceState('error') } }
  }
  async function stopVoice() { ++voiceGeneration.current; const current = voice.current; voice.current = null; setVoiceOpen(false); setMuted(false); await current?.stop() }
  async function toggleMute() { const next = !muted; try { await voice.current?.mute(next); setMuted(next) } catch (error) { report(error) } }
  function newChat() { setPanelOpen(true); request.current?.abort(); chooseChat(''); setMessages([]); setView('chat'); setShowNucleus(true) }
  async function verifyOwner() {
    if (!session || speakerBusy) return false
    setSpeakerBusy(true); setError('')
    try {
      const me = await api(session, '/identity/me'), registered = me.identity?.passkeyRegistered
      const kind = registered ? 'auth' : 'register'
      const { options } = await post(session, `/passkeys/${kind}/options`, {})
      const native = (window as any).Capacitor?.Plugins?.JarvisNative
      const response = native?.performPasskey ? await native.performPasskey({ kind, options })
        : registered ? await startAuthentication({ optionsJSON: options }) : await startRegistration({ optionsJSON: options })
      await post(session, `/passkeys/${kind}/verify`, response)
      const body = await api(session, '/identity/people'); setPeople(body.people || []); setSpeakerStatus('Identidade confirmada')
      return true
    } catch (error) { report(error); return false } finally { setSpeakerBusy(false) }
  }
  async function deleteChat(id: string) {
    if (!session || voiceOpen || sending || !window.confirm('Excluir esta conversa da lista e suas mensagens? Memórias e registros do histórico compartilhado podem continuar armazenados separadamente.')) return
    try {
      if (id.startsWith('pc-local:')) removeLocalChat(id)
      else await api(session, '/chat/sessions/' + encodeURIComponent(id) + '?hard=1', { method: 'DELETE' })
      setChats(items => items.filter(chat => chat.id !== id))
      if (chatRef.current === id) {
        localStorage.removeItem(CHAT_KEY)
        chatRef.current = ''; setChatId(''); setMessages([])
      }
    } catch (error) { report(error) }
  }
  async function deleteMemory(id: string) {
    if (!session || memoryDeleting || !window.confirm('Excluir esta memória de forma permanente? Ela também deixará de ser sincronizada com o computador. Conversas antigas não serão apagadas.')) return
    setMemoryDeleting(id)
    try {
      await api(session, '/memory/shared/' + encodeURIComponent(id), { method: 'DELETE' })
      setMemories(list => list.filter(memory => memory.id !== id))
      setMemoryRefresh(n => n + 1)
    } catch (error) { report(error) }
    finally { setMemoryDeleting('') }
  }
  async function deleteJob(job: Job) {
    if (!session || jobDeleting) return
    const id = job.job_id || job.id
    if (!id || !window.confirm('Excluir este registro de tarefa permanentemente?')) return
    setJobDeleting(id)
    try {
      const route = job.source === 'cloud-reminder' ? '/tasks/' : '/jobs/'
      await api(session, route + encodeURIComponent(id), { method: 'DELETE' })
      setJobs(items => items.filter(item => (item.job_id || item.id) !== id))
      setSelectedJob(null); setJobRefresh(n => n + 1)
    } catch (error) { report(error) }
    finally { setJobDeleting('') }
  }
  async function openJob(job: Job) {
    const generation = ++detailGeneration.current
    setSelectedJob(job); setReviewed(false); setPatchStatus(''); setPatchRetry(false)
    const id = job.job_id || job.id
    if (!session || !job.job_id || !id) return
    setJobDetailLoading(true)
    try {
      const body = await api(session, '/jobs/' + encodeURIComponent(id), { signal: AbortSignal.timeout(10000) })
      if (generation === detailGeneration.current) { setSelectedJob({ ...job, ...body.job }); setCoreAvailable(true) }
    } catch (error) { if (generation === detailGeneration.current) report(error) }
    finally { if (generation === detailGeneration.current) setJobDetailLoading(false) }
  }
  async function approvePatch() {
    const job = selectedJob, proposal = typeof job?.result === 'object' ? job.result?.proposal : null
    if (!session || !job?.job_id || !proposal || !reviewed || patchPending.current || !online || jobDetailLoading) return
    const generation = detailGeneration.current, savedToken = session.token
    patchPending.current = true; setPatchBusy(true); setError(''); setPatchStatus('Confirmando proprietario')
    try {
      if (!await verifyOwner()) { setPatchStatus('Aprovacao nao enviada'); return }
      if (generation !== detailGeneration.current || loadSession()?.token !== savedToken) { setPatchStatus('Aprovacao cancelada'); return }
      setPatchStatus('Enviando aprovacao')
      const body = await post(session, '/jobs/' + encodeURIComponent(job.job_id) + '/code-review', { approve: true, digest: proposal.digest, ...(patchRetry ? { retry: true } : {}) }, AbortSignal.timeout(15000))
      if (generation !== detailGeneration.current) return
      const execution = body.job as Job
      if (!execution?.job_id) throw new Error('O Core nao confirmou a tarefa aprovada.')
      setCoreAvailable(true)
      setJobs(items => [execution, ...items.filter(item => item.job_id !== execution.job_id)])
      setPatchStatus(execution.status === 'failed' ? 'Aprovacao registrada; executor indisponivel.' : 'Aprovacao registrada. PR em preparacao; codigo nao aplicado.')
      setPatchRetry(execution.status === 'failed')
      setReviewed(false)
    } catch (error) { report(error); setPatchStatus('Aprovacao nao confirmada. Tente novamente.') }
    finally { patchPending.current = false; setPatchBusy(false) }
  }
  async function recordProfile() {
    if (!session || speakerBusy || !consent || voiceOpen) return
    setSpeakerBusy(true); setSpeakerStatus('Gravando por quatro segundos'); setError('')
    const engine = new SpeakerInference()
    try {
      const samples = await recordSpeakerSample(); setSpeakerStatus('Analisando voz')
      const embedding = await engine.embed(samples)
      setSpeakerSamples(previous => [...previous, embedding]); setSpeakerStatus('Amostra registrada')
    } catch (error) { report(error); setSpeakerStatus('Falha no registro') }
    finally { engine.dispose(); setSpeakerBusy(false) }
  }
  async function saveProfile() {
    if (!session || speakerBusy) return
    setSpeakerBusy(true)
    try {
      await post(session, '/speaker/profiles', { personId: person, consent, embeddings: speakerSamples })
      setSpeakerSamples([]); setSpeakerStatus('Perfil de voz salvo no Core')
    } catch (error) { report(error) } finally { setSpeakerBusy(false) }
  }

  if (!session) return <main className="pair-screen">
    <div className="pair-brand"><JarvisMark className="pair-mark"/><span className="eyebrow">SEU ASSISTENTE PESSOAL</span><h1>Jarvis.</h1><p>O mesmo assistente.<br/>Onde você estiver.</p></div>
    <form noValidate onSubmit={event => { event.preventDefault(); void pair() }}>
      <label htmlFor="pair-code">Codigo de pareamento</label><input id="pair-code" autoComplete="one-time-code" value={code} onChange={event => setCode(event.target.value.toUpperCase())} maxLength={80}/>
      <button className="primary" disabled={loading || !code.trim() || !online}>{loading ? 'Conectando...' : 'Conectar'}<ChevronRight size={18}/></button>
    </form>{error && <p role="alert" className="error-banner"><CircleAlert size={18}/>{error}</p>}{!online && <p role="status">Sem conexao</p>}
  </main>
  const organizedJobs = taskList(jobs)
  const visibleJobs = organizedJobs.filter(job => taskTab(job) === taskFilter)
  const runningJobs = organizedJobs.filter(job => taskTab(job) === 'now' && taskStatus(job) === 'running').length
  const queuedJobs = organizedJobs.filter(job => taskTab(job) === 'now' && taskStatus(job) === 'queued').length
  const welcome = showNucleus || (!messages.length && !loading)
  const visibleChats = chats.filter(chat => chat.title.toLocaleLowerCase('pt-BR').includes(historyQuery.trim().toLocaleLowerCase('pt-BR')))
  const chatGroups = ['Hoje', 'Ontem', 'Últimos 7 dias', 'Últimos 30 dias', 'Anteriores']
    .map(label => ({ label, chats: visibleChats.filter(chat => chatPeriod(chat) === label) })).filter(group => group.chats.length)
  return <div className="app-shell hud-mobile">
    <header className="hud-top"><div className="hud-wordmark">J<span>·</span><strong>JARVIS<small>ESTAÇÃO PESSOAL</small></strong></div><span className="hud-link" data-online={online && (coreAvailable || localActive)}>{!online ? 'Sem conexão' : localActive ? 'PC local · independente do Core' : coreAvailable ? 'Conectado' : 'Conectando'}</span></header>
    <main className="hud-stage" aria-label="Jarvis. Deslize para cima ou pressione seta para cima para abrir os ajustes." tabIndex={0}
      onKeyDown={event => { if(event.key === 'ArrowUp') { event.preventDefault(); navigateHud('abre os ajustes') } }}
      onTouchStart={event => { swipeStart.current = event.touches[0]?.clientY ?? null }}
      onTouchEnd={event => { if(swipeStart.current !== null && swipeStart.current - (event.changedTouches[0]?.clientY ?? swipeStart.current) > 70) navigateHud('abre os ajustes'); swipeStart.current = null }}>
      <div className="hud-greeting"><span>À SUA DISPOSIÇÃO</span><h1>{voiceOpen ? voiceLabels[voiceState] : 'Aqui, com você.'}</h1></div>
      <Reactor state={voiceOpen ? voiceState : 'idle'} audio={voice}/>
      <div className="hud-live-copy"><p className="hud-heard">{voiceOpen ? heard : 'Uma ideia, uma pergunta ou um próximo passo.'}</p><p className="hud-spoken">{voiceOpen ? spoken : ''}</p></div>
      <p className="hud-hint">Diga “abre os ajustes” durante a conversa.<br/>Ou deslize para cima.</p>
    </main>
    {error && !panelOpen && <div className="error-banner hud-home-error" role="alert"><CircleAlert size={18}/><span>{error}</span><button className="icon-button" aria-label="Fechar aviso" onClick={() => setError('')}><X size={18}/></button></div>}
    <span className="hud-announcement" role="status">{panelNotice}</span>
    {panelOpen && <section ref={panelRef} className="hud-panel" aria-label="Painel do Jarvis" onKeyDown={event => { if(event.key === 'Escape') navigateHud('fecha o painel') }}>
      <header className="hud-panel-heading"><span>ESPAÇO VISUAL</span><button className="icon-button hud-panel-close" aria-label="Fechar painel" onClick={() => navigateHud('fecha o painel')}><X size={21}/></button></header>
    {showHistory && <aside className="history" aria-label="Histórico de conversas"><div className="history-heading"><h2>Conversas</h2><button className="icon-button" aria-label="Nova conversa" onClick={newChat} disabled={voiceOpen || sending}><Plus size={18}/></button><button className="icon-button" aria-label="Fechar histórico" onClick={() => setShowHistory(false)}><X size={18}/></button></div><input type="search" value={historyQuery} onChange={event => setHistoryQuery(event.target.value)} placeholder="Buscar conversas" aria-label="Buscar conversas"/>{chatGroups.length ? chatGroups.map(group => <section key={group.label}><h3>{group.label}</h3>{group.chats.map(chat => <div className="history-item" key={chat.id}><button className={chat.id === chatId ? 'active' : ''} disabled={voiceOpen || sending} onClick={() => { chooseChat(chat.id); setView('chat'); setShowNucleus(false) }}><span>{chat.title || 'Nova conversa'}<small>{new Date(chat.last_message_at || chat.updated_at || chat.created_at || 0).toLocaleString('pt-BR', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' })}</small></span><ChevronRight size={16}/></button><button className="icon-button chat-delete" disabled={voiceOpen || sending} title="Excluir conversa" aria-label="Excluir conversa" onClick={() => void deleteChat(chat.id)}><X size={16}/></button></div>)}</section>) : <p>{historyQuery ? 'Nenhuma conversa encontrada.' : 'Nenhuma conversa anterior.'}</p>}</aside>}
    {error && <div className="error-banner" role="alert"><CircleAlert size={18}/><span>{error}</span><button className="icon-button" aria-label="Fechar aviso" onClick={() => setError('')}><X size={18}/></button></div>}
    {view === 'mouse' && <RemoteMouse session={session} onClose={()=>setView('chat')} verifyOwner={verifyOwner}/>}
    {view === 'chat' && <main className="conversation">{welcome && !voiceOpen ? <div className="welcome">
      <JarvisMark className="welcome-mark"/><span className="eyebrow">À SUA DISPOSIÇÃO</span>
      <h1>O que temos<br/><span>para hoje?</span></h1><p>Uma ideia, um plano ou algo para resolver.</p>
      <button className="voice-invite" onClick={() => void startVoice()} disabled={!online}><AudioLines size={20}/>Conversar com Jarvis<span>↗</span></button>
      <div className="suggestions">{['Vamos organizar meu dia', 'O que você lembra sobre mim?', 'O que está pendente no PC?'].map(value => <button key={value} onClick={() => { setText(value); input.current?.focus() }}>{value}<ChevronRight size={15}/></button>)}</div>
    </div> : <div className="messages" ref={scroll} onScroll={event => { const el=event.currentTarget; followScroll.current=el.scrollHeight-el.scrollTop-el.clientHeight<100; setAwayFromBottom(!followScroll.current) }} aria-live="polite" aria-busy={loading}>
      {messages.map(message => <article key={message.id} className={'message ' + message.role}>{message.role === 'assistant' && <span className="message-author">JARVIS</span>}<p>{message.text}</p></article>)}
      {sending && replyPreview && <article className="message assistant" aria-label="Resposta em andamento"><span className="message-author">JARVIS</span><p>{replyPreview}</p></article>}
      {loading && <p className="quiet" role="status">Carregando conversa...</p>}
      {sending && <div className="sending" role="status"><span/>{replyPreview ? 'Respondendo' : 'Pensando…'}<button className="icon-button" aria-label="Cancelar resposta" onClick={() => request.current?.abort()}><X size={16}/></button></div>}
    </div>}{awayFromBottom && !welcome && <button className="scroll-latest icon-button" aria-label="Ir para a última mensagem" onClick={() => { followScroll.current=true; setAwayFromBottom(false); scroll.current?.scrollTo({ top: scroll.current.scrollHeight, behavior: 'smooth' }) }}><ArrowDown size={18}/></button>}<form noValidate className="composer" onSubmit={event => { event.preventDefault(); void send() }}>
      <textarea ref={input} aria-label="Mensagem para JARVIS" placeholder="Fale com o Jarvis…" rows={1} value={text} onChange={event => setText(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send() }
      }}/><div className="composer-actions">
        <button type="button" className="icon-button" title="Conversar por voz" aria-label="Conversar por voz" onClick={() => void startVoice()} disabled={!online}><AudioLines size={22}/></button>
        <button className="send-button" title="Enviar mensagem" aria-label="Enviar mensagem" disabled={!text.trim() || sending || !online}><ArrowUp size={22}/></button></div></form></main>}
    {view === 'tasks' && <main className="task-view"><div className="view-heading"><div><h1>Tarefas</h1><p>{jobsError ? 'Atualizacao indisponivel' : `${runningJobs} em execucao · ${queuedJobs} na fila`}</p></div><button className="icon-button" title="Atualizar tarefas" aria-label="Atualizar tarefas" disabled={jobsLoading || !online} onClick={() => setJobRefresh(n => n + 1)}><RefreshCw className={jobsLoading ? 'spin' : ''} size={20}/></button></div>
      <div className="task-tabs" role="group" aria-label="Filtrar tarefas">{([['now','Agora'],['history','Historico'],['tests','Testes']] as const).map(([id,label]) => <button key={id} aria-pressed={taskFilter === id} onClick={() => { setTaskFilter(id); ++detailGeneration.current; setSelectedJob(null); setJobDetailLoading(false) }}>{label}<span>{organizedJobs.filter(job => taskTab(job) === id).length}</span></button>)}</div>
      {taskFilter === 'tests' && <p className="task-note">Testes e diagnósticos executados. Exclua individualmente os registros concluídos quando desejar.</p>}
      {jobsError && <p className="task-note" role="status">Nao foi possivel atualizar. {jobs.length ? 'Os registros abaixo podem estar desatualizados.' : 'Toque em atualizar para tentar novamente.'}</p>}
      {!visibleJobs.length && !jobsError && <div className="empty">{taskFilter === 'tests' ? <FlaskConical size={36}/> : taskFilter === 'history' ? <History size={36}/> : <ListChecks size={36}/>}<h2>{jobsLoading ? 'Carregando tarefas...' : taskFilter === 'now' ? 'Tudo em dia' : taskFilter === 'history' ? 'Sem historico' : 'Nenhum teste identificado'}</h2><p>{taskFilter === 'now' ? 'Nenhuma tarefa em execucao, na fila ou aguardando voce.' : taskFilter === 'history' ? 'Resultados e falhas aparecem aqui.' : 'Diagnosticos sem marcacao de teste continuam nas outras abas.'}</p></div>}
      {visibleJobs.map((job, index) => { const progress = typeof job.progress === 'object' ? job.progress : null; const percent = taskPercent(job), status = taskStatus(job); return <button className="job" key={`${job.source || ''}:${job.job_id || job.id || index}`} onClick={() => void openJob(job)}>
        <span className="job-meta">{taskOrigin(job)}{job.updated_at && Number.isFinite(Date.parse(job.updated_at)) && <time dateTime={job.updated_at}>{new Date(job.updated_at).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}</time>}</span>
        <span className="job-title">{taskTitle(job)}<ChevronRight size={18}/></span><span className="job-summary">{job.error || progress?.summary || progress?.message || job.stage || ''}</span>
        <span className={'job-status ' + status}>{status === 'completed' ? <Check size={15}/> : status === 'failed' ? <CircleAlert size={15}/> : <span className="status-dot"/>}{taskLabel(job)}{percent !== null && <b>{percent}%</b>}</span>
        {percent !== null && status === 'running' && <progress value={percent} max={100} aria-label="Progresso da tarefa"/>}</button> })}
      {selectedJob && <section className="job-detail" aria-busy={jobDetailLoading}><button className="icon-button" aria-label="Fechar detalhes" onClick={() => { ++detailGeneration.current; setSelectedJob(null); setJobDetailLoading(false) }}><X/></button><h2>{selectedJob.payload?.goal || selectedJob.goal || 'Tarefa'}</h2>
        <p>{(typeof selectedJob.result === 'string' ? selectedJob.result : selectedJob.result?.summary) || selectedJob.error || 'Resultado ainda indisponivel.'}</p>
        {typeof selectedJob.result === 'object' && Array.isArray(selectedJob.result?.sources) && selectedJob.result.sources.length > 0 && <div className="task-sources"><h3>Fontes consultadas</h3>{selectedJob.result.sources.filter(item => /^https:\/\//i.test(item.url)).slice(0,6).map((item,index) => <a key={item.url + index} href={item.url} target="_blank" rel="noopener noreferrer">{index+1}. {item.title}</a>)}</div>}
        {jobDetailLoading && <p role="status">Carregando resultado...</p>}
        {selectedJob.stage && <p className="quiet">Etapa: {selectedJob.stage}</p>}
        <p className="quiet">Progresso reportado pelo executor: {taskPercent(selectedJob) !== null ? `${taskPercent(selectedJob)}%` : 'ainda não informado'}.</p>
        <p className="quiet">Previsão de término: ainda não disponível. O sistema não inventa prazos.</p>
        {selectedJob.created_at && <p className="quiet">Iniciada em {new Date(selectedJob.created_at).toLocaleString('pt-BR')}</p>}
        {selectedJob.updated_at && <p className="quiet">Última atualização: {new Date(selectedJob.updated_at).toLocaleString('pt-BR')}</p>}
        {(selectedJob.source === 'cloud-reminder' || ['completed','failed','cancelled'].includes(selectedJob.status.toLowerCase())) && <button className="settings-action task-delete" disabled={!!jobDeleting} onClick={() => void deleteJob(selectedJob)}><X size={16}/>{jobDeleting ? 'Excluindo…' : 'Excluir registro desta tarefa'}</button>}
        {typeof selectedJob.result === 'object' && selectedJob.result?.proposal && <div className="proposal-review">
          <h3>Proposta para revisar</h3><p className="quiet">Codigo ainda nao aplicado. A aprovacao prepara um PR em rascunho, sem merge ou deploy.</p>
          <p className="proposal-digest">SHA-256: {selectedJob.result.proposal.digest}</p>
          {selectedJob.result.proposal.edits.map(edit => <details key={edit.path}><summary>{edit.path}</summary><p className="proposal-digest">Original: {edit.beforeSha256}<br/>Proposto: {edit.afterSha256}</p><pre tabIndex={0} aria-label={'Codigo proposto: ' + edit.path}><code>{edit.content}</code></pre></details>)}
          <label className="review-consent"><input type="checkbox" checked={reviewed} disabled={patchBusy || jobDetailLoading} onChange={event => setReviewed(event.target.checked)}/>Revisei os arquivos e autorizo a verificacao e o PR em rascunho.</label>
          <button className="primary" disabled={!reviewed || patchBusy || speakerBusy || jobDetailLoading || !online} onClick={() => void approvePatch()}><GitPullRequest size={20}/>{patchBusy ? 'Confirmando...' : patchRetry ? 'Repetir preparacao do PR' : 'Aprovar preparacao do PR'}</button>
          {patchStatus && <p role="status">{patchStatus}</p>}
        </div>}
        {typeof selectedJob.result === 'object' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(selectedJob.result?.pullRequestUrl || '') && <a className="pr-link" href={selectedJob.result!.pullRequestUrl} target="_blank" rel="noopener noreferrer"><GitPullRequest size={20}/>Abrir PR para revisao</a>}
      </section>}</main>}
    {view === 'memory' && <main className="memory-view"><div className="view-heading"><div><span className="eyebrow">CONTINUIDADE</span><h1>Memória</h1><p>Fatos e preferências entre seus dispositivos.</p></div><button className="icon-button" aria-label="Atualizar memória" disabled={memoryLoading || !online} onClick={() => setMemoryRefresh(n => n + 1)}><RefreshCw className={memoryLoading ? 'spin' : ''}/></button></div>
      <p className="memory-sync" role="status"><Brain size={16}/>{memoryLoading ? 'Buscando lembranças…' : memoryError ? 'Não foi possível atualizar' : `${memories.length} lembranças disponíveis`}</p>
      {memoryStamp && <p className="quiet">Última alteração: {new Date(memoryStamp).toLocaleString('pt-BR')}</p>}
      {memoryError && <p role="alert" className="error-banner">{memoryError}. Toque em atualizar para tentar novamente.</p>}
      {!memoryLoading && !memoryError && !memories.length && <div className="empty"><Brain size={36}/><h2>Vamos construir sua memória</h2><p>Diga “lembre que…” no chat ou por voz para guardar algo importante.</p></div>}
      {memories.map(item => <article className="memory-item" key={item.id}><div className="memory-entry-top"><span className="eyebrow">{{preference:'Preferência',project:'Projeto',decision:'Decisão',person:'Pessoa',goal:'Objetivo',routine:'Rotina',lesson:'Aprendizado',context:'Contexto'}[item.category] || 'Lembrança'}</span><button className="icon-button" aria-label="Excluir memória" title="Excluir memória" disabled={!!memoryDeleting} onClick={() => void deleteMemory(item.id)}><X size={17}/></button></div><p>{item.content}</p></article>)}
    </main>}
    {view === 'settings' && <main className="settings-view"><h1>Ajustes</h1><nav className="hud-shortcuts" aria-label="Outros painéis"><button className="settings-action" onClick={() => navigateHud('abre o histórico')}><History size={19}/>Histórico de conversas</button><button className="settings-action" onClick={() => navigateHud('abre o mouse remoto')}><ArrowUp size={19}/>Mouse remoto</button></nav>
      <section className="settings-section"><ShieldCheck size={22}/><div><h2>Voz contínua · foco de fala</h2><p>Sem apertar para falar. Cancelamento de eco, redução de ruído do iPhone e filtro adaptativo de voz próxima ficam ativos durante o chat de voz. Para distinguir sua voz da televisão ou de outra pessoa com mais segurança, registre suas amostras em Perfis de voz, abaixo.</p></div></section>
      <section className="settings-section"><Mic size={22}/><div><h2>Tela sempre ativa</h2><p>{wakeStatus === 'active' ? 'Proteção de tela ativa enquanto o Jarvis estiver visível.' : wakeStatus === 'blocked' ? 'O iPhone não autorizou manter a tela acordada. Confira bateria e modo de economia.' : wakeStatus === 'unsupported' ? 'Navegador não suporta manter a tela acordada.' : 'Proteção desativada.'}</p><label className="settings-toggle"><input type="checkbox" checked={keepScreenAwake} onChange={e => { setKeepScreenAwake(e.target.checked); localStorage.setItem('jarvis.mobile.keep-awake', String(e.target.checked)) }}/><span>Manter tela ligada enquanto uso o Jarvis</span></label></div></section>
      <section className="settings-section audio-setting"><AudioLines size={22}/><div><h2>Saída de voz estável</h2><p>Ganho fixo do Jarvis: {Math.round(voiceVolume * 100)}%. Sem normalização automática ou compressor de volume. O controle de volume físico do iPhone continua separado.</p><input type="range" aria-label="Volume fixo do Jarvis" min="0.5" max="1.4" step="0.05" value={voiceVolume} onChange={event => { const gain = Number(event.target.value); setVoiceVolume(gain); localStorage.setItem('jarvis.voice.output-gain', String(gain)); voice.current?.setOutputVolume(gain) }}/><button className="settings-action" onClick={() => { setVoiceVolume(1); localStorage.setItem('jarvis.voice.output-gain', '1'); voice.current?.setOutputVolume(1) }}>Restaurar volume padrão</button></div></section><section className="settings-section"><ShieldCheck size={22}/><div><h2>Este dispositivo</h2><p>{session.clientId}</p></div></section>
      <section className="settings-section"><Mic size={22}/><div><h2>Voz</h2><p>{voiceDiagnostics || voiceLabels[voiceState]}</p></div></section>
      <SiteEditor session={session} initialPrompt={siteRequest}/>
      <ConnectedDevices session={session}/>
      <details className="speaker-settings"><summary><ShieldCheck size={22}/><span>Perfis de voz<small>Identidade e reconhecimento</small></span><ChevronRight size={18}/></summary>
        <button className="settings-action" disabled={speakerBusy} onClick={() => void verifyOwner()}><ShieldCheck size={20}/>Confirmar proprietario</button>
        <label>Perfil<select value={person} onChange={event => { setPerson(event.target.value); setSpeakerSamples([]) }} disabled={speakerBusy}>
          <option value="person:arthur">Arthur</option>{people.filter(p => p.personId !== 'person:arthur').map(p => <option key={p.personId} value={p.personId}>{p.displayName}</option>)}</select></label>
        <button className="settings-action" disabled={speakerBusy} onClick={async () => {
          if (!session) return
          try { await post(session, '/identity/people', { personId: 'person:mae', displayName: 'Mae', role: 'trusted', permissions: ['status_ar_condicionado'] }); const body = await api(session, '/identity/people'); setPeople(body.people || []); setPerson('person:mae'); setSpeakerSamples([]) } catch (error) { report(error) }
        }}><Plus size={18}/>Cadastrar mae</button>
        <label className="consent"><input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} disabled={speakerBusy}/><span>Autorizo guardar meu perfil biometrico de voz</span></label>
        <p role="status">{speakerStatus || 'Nenhuma amostra nesta sessao'} · {speakerSamples.length}/3</p>
        <button className="settings-action" disabled={!consent || speakerBusy || speakerSamples.length >= 3 || voiceOpen} onClick={() => void recordProfile()}><Mic size={20}/>Gravar amostra</button>
        <button className="settings-action" disabled={!consent || speakerBusy || speakerSamples.length < 3} onClick={() => void saveProfile()}><Check size={20}/>Salvar perfil</button>
        <button className="settings-action" disabled={speakerBusy} onClick={async () => { if (session) try { await api(session, '/speaker/profiles', { method: 'DELETE', body: JSON.stringify({ personId: person }) }); setSpeakerStatus('Perfil removido'); setSpeakerSamples([]) } catch (error) { report(error) } }}><X size={20}/>Remover perfil de voz</button>
      </details>
      <button className="settings-action" onClick={() => { void stopVoice(); localStorage.removeItem(SESSION_KEY); localStorage.removeItem(CHAT_KEY); chatRef.current = ''; setChatId(''); setSession(null) }}><LogOut size={20}/>Desconectar dispositivo</button></main>}
    <nav className="bottom-nav" aria-label="Navegacao principal">{([['chat',MessageSquare,'Conversa'],['tasks',ListChecks,'Tarefas'],['memory',Brain,'Memória'],['settings',Settings,'Ajustes']] as const).map(([id,Icon,label]) => <button key={id} aria-current={view === id ? 'page' : undefined} onClick={() => { setView(id); setShowHistory(false) }}><Icon size={21}/><span>{label}</span></button>)}</nav>
    </section>}
    <footer className="hud-dock">
      {voiceOpen ? <><button className="hud-mute" aria-label={muted ? 'Retomar microfone' : 'Pausar microfone'} aria-pressed={muted} disabled={voiceState === 'connecting' || voiceState === 'error'} onClick={() => void toggleMute()}>{muted ? <MicOff size={21}/> : <Mic size={21}/>}</button>
      <button className="hud-talk" onClick={() => { if(voiceState === 'error') { void stopVoice().then(startVoice) } else void stopVoice() }}>{voiceState === 'error' ? <RefreshCw size={20}/> : <X size={20}/>}<span>{voiceState === 'error' ? 'Reconectar voz' : 'Encerrar conversa'}</span></button></> : <button className="hud-talk" disabled={!online} onClick={() => void startVoice()}><AudioLines size={22}/><span>Conversar com Jarvis</span></button>}
      <small>{voiceOpen ? muted ? 'Microfone pausado' : 'Voz ativa · você pode interromper' : 'Toque uma vez. Fale naturalmente.'}</small>
    </footer>
  </div>
}
export default App
