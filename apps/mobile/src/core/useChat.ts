import { useCallback, useEffect, useRef, useState } from 'react'
import { CHAT_KEY, CoreError, chatMessages, createChat, deleteChat, listChats, sendText } from './client'
import type { ChatSession, Message, Session } from './types'

/**
 * Estado da conversa compartilhado entre texto e voz: a chamada usa a mesma
 * sessão de chat, então tudo que é falado aparece também no histórico.
 */
export function useChat(session: Session | null, onUnauthorized: () => void) {
  const [chatId, setChatId] = useState(() => localStorage.getItem(CHAT_KEY) || '')
  const [messages, setMessages] = useState<Message[]>([])
  const [chats, setChats] = useState<ChatSession[]>([])
  const [loading, setLoading] = useState(false)
  const [sending, setSending] = useState(false)
  const [preview, setPreview] = useState('')
  const [error, setError] = useState('')
  const chatRef = useRef(chatId)
  const pending = useRef<Promise<string> | null>(null)
  const inflight = useRef<AbortController | null>(null)
  const retry = useRef<{ id: string; text: string; chatId: string } | null>(null)

  const fail = useCallback((failure: unknown) => {
    if ((failure as Error)?.name === 'AbortError') return
    if (failure instanceof CoreError && failure.unauthorized) onUnauthorized()
    setError(failure instanceof Error ? failure.message : String(failure))
  }, [onUnauthorized])

  const choose = useCallback((id: string) => {
    chatRef.current = id; setChatId(id)
    if (id) localStorage.setItem(CHAT_KEY, id); else localStorage.removeItem(CHAT_KEY)
  }, [])

  /** Garante uma sessão de chat no Core (criada uma única vez mesmo com chamadas simultâneas). */
  const ensureChat = useCallback(async () => {
    if (chatRef.current) return chatRef.current
    if (!session) throw new CoreError('Sessão não encontrada.', 401)
    pending.current ??= createChat(session).then(created => { choose(created.id); return created.id }).finally(() => { pending.current = null })
    return pending.current
  }, [session, choose])

  const append = useCallback((message: Message) => {
    setMessages(items => [...items.filter(item => item.id !== message.id), message])
  }, [])

  // Carrega mensagens da conversa atual.
  useEffect(() => {
    if (!session || !chatId) { setMessages([]); return }
    const controller = new AbortController()
    setLoading(true)
    chatMessages(session, chatId, controller.signal)
      .then(items => { if (!controller.signal.aborted) { setMessages(items); setError('') } })
      .catch(failure => {
        if (controller.signal.aborted) return
        // Conversa apagada em outro aparelho: começa outra em vez de travar.
        if (failure instanceof CoreError && failure.status === 404) { choose(''); setMessages([]); return }
        fail(failure)
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [session, chatId, choose, fail])

  const refreshChats = useCallback(async () => {
    if (!session) return
    try { setChats(await listChats(session)) } catch (failure) { fail(failure) }
  }, [session, fail])

  const send = useCallback(async (raw: string) => {
    const text = raw.trim()
    if (!session || !text || sending) return false
    setSending(true); setError(''); setPreview('')
    // Reenvio do MESMO texto após falha reaproveita o ID: o Core não executa duas vezes.
    const previous = retry.current
    const id = previous && previous.text === text && previous.chatId === chatRef.current ? previous.id : 'ios:' + crypto.randomUUID()
    retry.current = { id, text, chatId: chatRef.current }
    append({ id, role: 'user', text, at: new Date().toISOString() })
    const controller = new AbortController(); inflight.current = controller
    try {
      const sessionId = await ensureChat()
      retry.current = { id, text, chatId: sessionId }
      const reply = await sendText(session, { id, sessionId, text }, value => { if (!controller.signal.aborted) setPreview(value) }, controller.signal)
      retry.current = null
      if (reply.sessionId && reply.sessionId !== chatRef.current) choose(reply.sessionId)
      if (reply.user) append(reply.user)
      if (reply.message) append(reply.message)
      return true
    } catch (failure) {
      fail(failure)
      setMessages(items => items.map(item => item.id === id ? { ...item, channel: 'failed' } : item))
      return false
    } finally {
      if (inflight.current === controller) inflight.current = null
      setPreview(''); setSending(false)
    }
  }, [session, sending, append, ensureChat, choose, fail])

  const cancel = useCallback(() => inflight.current?.abort(), [])
  const newChat = useCallback(() => { inflight.current?.abort(); choose(''); setMessages([]); setError('') }, [choose])
  const removeChat = useCallback(async (id: string) => {
    if (!session) return
    try {
      await deleteChat(session, id)
      setChats(items => items.filter(item => item.id !== id))
      if (id === chatRef.current) newChat()
    } catch (failure) { fail(failure) }
  }, [session, newChat, fail])

  return { chatId, messages, chats, loading, sending, preview, error, setError, ensureChat, append, send, cancel, newChat, choose, refreshChats, removeChat }
}

export type ChatApi = ReturnType<typeof useChat>
