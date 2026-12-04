import { useEffect, useRef, useState } from 'react'
import { ArrowUp, History, Mic, Plus, Square, Trash2, X, AlertTriangle } from 'lucide-react'
import { Empty, ErrorLine } from '../ui/kit'
import type { ChatApi } from '../core/useChat'
import type { ChatSession } from '../core/types'
import { haptic } from '../core/native'

const period = (chat: ChatSession) => {
  const at = new Date(chat.last_message_at || chat.updated_at || chat.created_at || 0)
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const days = Math.floor((today.getTime() - at.getTime()) / 86_400_000)
  return days <= 0 ? 'Hoje' : days === 1 ? 'Ontem' : days < 7 ? 'Últimos 7 dias' : 'Anteriores'
}
const time = (iso: string) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '' }

export function Chat({ chat, onCall, draft, onDraftUsed }: { chat: ChatApi; onCall: () => void; draft: string; onDraftUsed: () => void }) {
  const [text, setText] = useState('')
  const [history, setHistory] = useState(false)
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

  useEffect(() => { if (follow.current) list.current?.scrollTo({ top: list.current.scrollHeight }) }, [chat.messages, chat.preview])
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
      <header className="screen-head">
        <button type="button" className="icon-button" onClick={() => setHistory(true)} aria-label="Histórico de conversas"><History size={20} /></button>
        <h2>Conversa</h2>
        <button type="button" className="icon-button" onClick={() => { chat.newChat(); void haptic('light') }} aria-label="Nova conversa"><Plus size={22} /></button>
      </header>

      <div className="messages" ref={list} onScroll={event => {
        const el = event.currentTarget
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
      }}>
        {!chat.messages.length && !chat.loading && <Empty>Pergunte qualquer coisa, peça uma ação no PC ou uma pesquisa. Tudo o que você falar por voz também aparece aqui.</Empty>}
        {chat.messages.filter(m => m.role !== 'system').map(message => (
          <article key={message.id} className={'bubble ' + message.role + (message.channel === 'failed' ? ' failed' : '')}>
            <p>{message.text}</p>
            <small>{message.channel === 'failed' ? <><AlertTriangle size={12} /> não enviada · toque em enviar de novo</> : <>{/voice/.test(message.channel || '') ? 'voz · ' : ''}{time(message.at)}</>}</small>
          </article>
        ))}
        {chat.sending && <article className="bubble assistant streaming"><p>{chat.preview || 'Processando'}<span className="cursor" /></p></article>}
      </div>

      <ErrorLine text={chat.error} />

      <form className="composer" onSubmit={event => { event.preventDefault(); void submit() }}>
        <textarea ref={input} value={text} rows={1} placeholder="Mensagem para o Jarvis" onChange={event => setText(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !('ontouchstart' in window)) { event.preventDefault(); void submit() } }} aria-label="Mensagem" />
        {chat.sending
          ? <button type="button" className="send stop" onClick={chat.cancel} aria-label="Parar"><Square size={16} /></button>
          : text.trim()
            ? <button type="submit" className="send" aria-label="Enviar"><ArrowUp size={20} /></button>
            : <button type="button" className="send voice" onClick={onCall} aria-label="Falar por voz"><Mic size={20} /></button>}
      </form>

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
