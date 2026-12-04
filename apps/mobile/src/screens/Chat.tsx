import { useEffect, useRef, useState } from 'react'
import { ArrowUp, History, Menu, Mic, Phone, PhoneOff, Plus, Square, Trash2, X, AlertTriangle, MessageSquarePlus } from 'lucide-react'
import { Dot, Empty, ErrorLine, formatDuration } from '../ui/kit'
import { Orb, type OrbMood } from '../ui/Orb'
import type { CallCard } from '../core/callLog'
import type { ChatApi } from '../core/useChat'
import type { ChatSession } from '../core/types'
import { haptic } from '../core/native'

const period = (chat: ChatSession) => {
  const at = new Date(chat.last_message_at || chat.updated_at || chat.created_at || 0)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const days = Math.floor((today.getTime() - at.getTime()) / 86_400_000)
  return days <= 0 ? 'Hoje' : days === 1 ? 'Ontem' : days < 7 ? 'Últimos 7 dias' : 'Anteriores'
}
type Item = { kind: 'message'; at: number; message: ChatApi['messages'][number] } | { kind: 'card'; at: number; card: CallCard }
/** Mensagens e cartões de chamada na ordem em que aconteceram. */
export function timeline(messages: ChatApi['messages'], cards: CallCard[]): Item[] {
  const items: Item[] = [
    ...messages.map((message, index) => ({ kind: 'message' as const, at: Date.parse(message.at) || index, message })),
    ...cards.map(card => ({ kind: 'card' as const, at: Date.parse(card.at) || 0, card })),
  ]
  return items.sort((a, b) => a.at - b.at)
}
const time = (iso: string) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '' }

type Props = {
  chat: ChatApi; onCall: () => void; onMenu: () => void; draft: string; onDraftUsed: () => void
  cards: CallCard[]; mood: OrbMood; level?: () => number; online: boolean | null; calling: boolean; status: string
}

export function Chat({ chat, onCall, onMenu, draft, onDraftUsed, cards, mood, level, online, calling, status }: Props) {
  const [text, setText] = useState('')
  const [history, setHistory] = useState(false)
  const [actions, setActions] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const follow = useRef(true)

  // Pedido vindo da tela inicial: envia direto.
  const usedDraft = useRef('')
  useEffect(() => {
    if (!draft || usedDraft.current === draft) return
    usedDraft.current = draft
    onDraftUsed()
    follow.current = true
    void chat.send(draft)
  }, [draft, chat, onDraftUsed])

  useEffect(() => { if (follow.current) list.current?.scrollTo({ top: list.current.scrollHeight }) }, [chat.messages, chat.preview, cards])
  useEffect(() => {
    const el = input.current
    if (el) { el.style.height = 'auto'; el.style.height = Math.min(140, el.scrollHeight) + 'px' }
  }, [text])
  useEffect(() => { if (history) void chat.refreshChats() }, [history, chat])

  async function submit() {
    const value = text.trim()
    if (!value || chat.sending) return
    setText(''); follow.current = true; void haptic('light')
    const ok = await chat.send(value)
    if (!ok) setText(value)
  }

  const groups = new Map<string, ChatSession[]>()
  for (const item of chat.chats) { const key = period(item); groups.set(key, [...(groups.get(key) || []), item]) }

  return (
    <main className="screen chat">
      <header className="chat-head">
        <button type="button" className="icon-button" onClick={onMenu} aria-label="Menu"><Menu size={22} /></button>
        <div className="chat-hero">
          <Orb mood={chat.sending ? 'thinking' : mood} size={34} level={level} />
          <div>
            <strong>Jarvis</strong>
            <small><Dot tone={online === null ? 'dim' : online ? 'green' : 'red'} />{status}</small>
          </div>
        </div>
        <button type="button" className={'phone-button' + (calling ? ' live' : '')} onClick={onCall} aria-label={calling ? 'Voltar para a chamada' : 'Ligar para o Jarvis'}><Phone size={21} /></button>
      </header>

      <div className="messages" ref={list} onScroll={event => {
        const el = event.currentTarget
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      }}>
        {!chat.messages.length && !chat.loading && <div className="chat-welcome"><Orb mood={mood} size={120} level={level} /><h2>Como posso ajudar, senhor?</h2><p>Escreva, ou toque no telefone para conversar por voz.</p></div>}
        {timeline(chat.messages.filter(m => m.role !== 'system'), cards.filter(card => card.chatId === chat.chatId)).map(item => item.kind === 'card' ? (
          <article key={item.card.id} className="call-card">
            <header><PhoneOff size={15} /><strong>Chamada encerrada</strong><span>· {formatDuration(item.card.durationMs)}</span><small>{time(item.card.at)}</small></header>
            <p>{item.card.summary}</p>
          </article>
        ) : (
          <article key={item.message.id} className={'bubble ' + item.message.role + (item.message.channel === 'failed' ? ' failed' : '')}>
            <p>{item.message.text}</p>
            <small>{item.message.channel === 'failed' ? <><AlertTriangle size={12} /> não enviada · toque em enviar de novo</> : <>{/voice/.test(item.message.channel || '') ? 'voz · ' : ''}{time(item.message.at)}</>}</small>
          </article>
        ))}
        {chat.sending && <article className="bubble assistant streaming"><p>{chat.preview || 'Processando'}<span className="cursor" /></p></article>}
      </div>

      <ErrorLine text={chat.error} />

      <form className="composer" onSubmit={event => { event.preventDefault(); void submit() }}>
        <button type="button" className="composer-plus" onClick={() => setActions(true)} aria-label="Mais opções"><Plus size={22} /></button>
        <textarea ref={input} value={text} rows={1} placeholder="Mensagem para Jarvis" onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !('ontouchstart' in window)) { event.preventDefault(); void submit() } }} aria-label="Mensagem" />
        {chat.sending
          ? <button type="button" className="send stop" onClick={chat.cancel} aria-label="Parar"><Square size={16} /></button>
          : text.trim()
            ? <button type="submit" className="send" aria-label="Enviar"><ArrowUp size={20} /></button>
            : <button type="button" className="send voice" onClick={onCall} aria-label="Falar por voz"><Mic size={20} /></button>}
      </form>

      {actions && (
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Opções" onClick={() => setActions(false)}>
          <div className="sheet-body compact" onClick={event => event.stopPropagation()}>
            <button type="button" className="sheet-action" onClick={() => { chat.newChat(); setActions(false); void haptic('light') }}><MessageSquarePlus size={20} />Nova conversa</button>
            <button type="button" className="sheet-action" onClick={() => { setActions(false); setHistory(true) }}><History size={20} />Conversas anteriores</button>
            <button type="button" className="sheet-action" onClick={() => { setActions(false); onCall() }}><Phone size={20} />Ligar para o Jarvis</button>
          </div>
        </div>
      )}

      {history && (
        <div className="sheet" role="dialog" aria-modal="true" aria-label="Histórico">
          <div className="sheet-body">
            <header className="screen-head">
              <span />
              <h2>Histórico</h2>
              <button type="button" className="icon-button" onClick={() => setHistory(false)} aria-label="Fechar"><X size={22} /></button>
            </header>
            {!chat.chats.length && <Empty>Nenhuma conversa salva ainda.</Empty>}
            {[...groups.entries()].map(([label, items]) => (
              <section key={label} className="history-group">
                <h3>{label}</h3>
                {items.map(item => (
                  <div key={item.id} className={'history-item' + (item.id === chat.chatId ? ' current' : '')}>
                    <button type="button" onClick={() => { chat.choose(item.id); setHistory(false) }}>{item.title || 'Conversa'}</button>
                    <button type="button" className="icon-button" aria-label="Excluir conversa" onClick={() => { if (window.confirm('Excluir esta conversa?')) void chat.removeChat(item.id) }}><Trash2 size={16} /></button>
                  </div>
                ))}
              </section>
            ))}
          </div>
        </div>
      )}
    </main>
  )
}
