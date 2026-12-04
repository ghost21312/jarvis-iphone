/**
 * Presença dos aparelhos: regras puras (sem rede) para a tela de dispositivos
 * e o painel inicial. O Core diz `online` a partir da conexão WSS real do Node.
 */
import type { CoreDevice } from './types'

export type Presence = 'online' | 'offline' | 'unknown'

export function sinceLabel(iso: string | null | undefined, now = Date.now()): string {
  const at = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(at)) return 'sem registro'
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 45) return 'agora'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `há ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `há ${hours} h`
  const days = Math.round(hours / 24)
  return days === 1 ? 'ontem' : `há ${days} dias`
}

/** O PC principal é o Node Windows. Prefere o que está online; depois o visto por último. */
export function primaryComputer(devices: CoreDevice[]): CoreDevice | null {
  const windows = devices.filter(d => /windows|pc|desktop/i.test(d.id + ' ' + d.label))
  const pool = windows.length ? windows : devices
  return [...pool].sort((a, b) => Number(b.online) - Number(a.online) || (Date.parse(b.lastSeen || '') || 0) - (Date.parse(a.lastSeen || '') || 0))[0] || null
}

export function computerPresence(devices: CoreDevice[] | null): Presence {
  if (!devices) return 'unknown'
  const pc = primaryComputer(devices)
  return pc ? (pc.online ? 'online' : 'offline') : 'offline'
}

const CAPABILITY_LABELS: [RegExp, string][] = [
  [/mouse/i, 'Mouse remoto'], [/screen|tela|preview/i, 'Tela'], [/spotify|music|musica/i, 'Música'],
  [/whatsapp/i, 'WhatsApp'], [/app|aplicativo|abrir|fechar/i, 'Aplicativos'], [/job|background|codex/i, 'Tarefas longas'],
  [/arquivo|file/i, 'Arquivos'], [/navegador|browser/i, 'Navegador'], [/memor/i, 'Memória'],
]
/** Agrupa as capacidades técnicas anunciadas pelo Node em rótulos legíveis. */
export function capabilityGroups(capabilities: string[]): string[] {
  const groups = new Set<string>()
  for (const raw of capabilities) {
    const match = CAPABILITY_LABELS.find(([pattern]) => pattern.test(raw))
    groups.add(match ? match[1] : 'Outros')
  }
  return [...groups].sort((a, b) => (a === 'Outros' ? 1 : b === 'Outros' ? -1 : a.localeCompare(b)))
}

export function greeting(date = new Date()): string {
  const h = date.getHours()
  return h < 5 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'
}
