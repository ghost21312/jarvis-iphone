/**
 * Cartões "Chamada encerrada" mostrados na conversa. Ficam no aparelho (o Core
 * já guarda as falas da chamada como mensagens de voz); o resumo é montado a
 * partir das falas reconhecidas durante a ligação.
 */
export type CallTurn = { heard: string; spoken: string }
export type CallCard = { id: string; chatId: string; at: string; durationMs: number; summary: string; turns: number }

const KEY = 'jarvis.mobile.call-cards'
const MAX = 200

const clip = (text: string, max: number) => {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean
}

/** Junta as legendas da chamada em trocas (o que você disse → o que ele respondeu). */
export function collectTurn(turns: CallTurn[], kind: 'heard' | 'spoken', text: string): CallTurn[] {
  const value = text.trim()
  if (!value) return turns
  const last = turns[turns.length - 1]
  if (kind === 'heard') {
    if (!last || last.spoken) return [...turns, { heard: value, spoken: '' }]
    return [...turns.slice(0, -1), { ...last, heard: value }]
  }
  if (!last) return [{ heard: '', spoken: value }]
  return [...turns.slice(0, -1), { ...last, spoken: value }]
}

export function summarizeCall(turns: CallTurn[]): string {
  const useful = turns.filter(turn => turn.heard || turn.spoken)
  if (!useful.length) return 'Ligação sem conversa.'
  const asked = useful.find(turn => turn.heard)?.heard || ''
  const answered = [...useful].reverse().find(turn => turn.spoken)?.spoken || ''
  const parts: string[] = []
  if (asked) parts.push(`Você: “${clip(asked, 90)}”`)
  if (answered) parts.push(`Jarvis: “${clip(answered, 110)}”`)
  if (useful.length > 1) parts.push(`${useful.length} trocas na ligação.`)
  return parts.join(' · ')
}

export function loadCallCards(storage: Storage = localStorage): CallCard[] {
  try {
    const parsed = JSON.parse(storage.getItem(KEY) || '[]')
    return Array.isArray(parsed) ? parsed.filter(card => card && typeof card.id === 'string' && typeof card.chatId === 'string') : []
  } catch { return [] }
}

export function saveCallCard(card: CallCard, storage: Storage = localStorage): CallCard[] {
  const next = [...loadCallCards(storage).filter(item => item.id !== card.id), card].slice(-MAX)
  storage.setItem(KEY, JSON.stringify(next))
  return next
}
