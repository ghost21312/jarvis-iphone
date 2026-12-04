import type { Message } from './api'

const ID_KEY = 'jarvis.mobile.pc-chat-id'
const cacheKey = (id: string) => 'jarvis.mobile.pc-chat.' + id
const limit = 100
export function getOrCreateLocalChatId(): string {
  const stored = localStorage.getItem(ID_KEY) || ''
  if (/^pc-local:[\w-]{8,100}$/.test(stored)) return stored
  const id = 'pc-local:' + crypto.randomUUID()
  localStorage.setItem(ID_KEY, id)
  return id
}
export function loadLocalChatMessages(id: string): Message[] {
  if (!id.startsWith('pc-local:')) return []
  try {
    const value: unknown = JSON.parse(localStorage.getItem(cacheKey(id)) || '[]')
    if (!Array.isArray(value)) return []
    return value.filter((row): row is Message => Boolean(row) &&
      typeof row.id === 'string' && typeof row.text === 'string' &&
      ['user', 'assistant'].includes(row.role)).slice(-limit)
  } catch { return [] }
}
export function persistLocalChatMessages(id: string, messages: Message[]) {
  if (!id.startsWith('pc-local:')) return
  try {
    localStorage.setItem(cacheKey(id), JSON.stringify(messages.slice(-limit).map(m => ({
      id: String(m.id).slice(0,160),role:m.role,text:String(m.text).slice(0,12000),
      at:String(m.at || new Date().toISOString()).slice(0,64),
    }))))
  } catch { /* storage may be disabled/private mode */ }
}
export function removeLocalChat(id: string) {
  if (!id.startsWith('pc-local:')) return
  localStorage.removeItem(cacheKey(id))
  if (localStorage.getItem(ID_KEY) === id) localStorage.removeItem(ID_KEY)
}
