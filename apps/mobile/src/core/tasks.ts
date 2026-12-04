import type { Job, Reminder } from './types'

export type TaskItem = { key: string; title: string; status: 'active' | 'done' | 'failed'; label: string; origin: string; percent: number | null; detail: string; at: string }

const ACTIVE = new Set(['queued', 'running', 'waiting_user', 'pending', 'blocked', 'sent', 'accepted'])
const LABEL: Record<string, string> = { queued: 'Na fila', running: 'Executando', waiting_user: 'Aguardando você', pending: 'Pendente', blocked: 'Bloqueada', completed: 'Concluída', failed: 'Falhou', cancelled: 'Cancelada' }
const TYPE: Record<string, string> = { web_search: 'Pesquisa', diagnostic: 'Diagnóstico', code_read: 'Análise de código', code_patch: 'Alteração de código', memory: 'Memória', deep: 'Análise aprofundada' }
const RUNNER: Record<string, string> = { github_actions: 'GitHub Actions', pc_runner: 'PC', cloud_search: 'Nuvem' }

const isTest = (id: string, source = '') => /^(test|e2e|smoke|fixture)(?:[-_:]|$)/i.test(id) || /test|e2e/.test(source)

function percentOf(value: Job['progress']) {
  const n = typeof value === 'number' ? value : value?.percent
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.max(0, Math.min(100, n))) : null
}

/** Junta jobs de segundo plano e lembretes numa lista só, sem jobs de teste e sem duplicatas. */
export function mergeTasks(jobs: Job[], reminders: Reminder[]): TaskItem[] {
  const items: TaskItem[] = []
  const seen = new Set<string>()
  for (const job of jobs) {
    const id = job.job_id || job.id || ''
    if (!id || isTest(id, job.source) || seen.has('job:' + id)) continue
    seen.add('job:' + id)
    const status = job.status.toLowerCase()
    const goal = job.payload?.goal || job.goal
    const summary = typeof job.result === 'object' ? job.result?.summary : job.result
    items.push({
      key: 'job:' + id,
      title: (TYPE[job.task_type || ''] ? TYPE[job.task_type || ''] + (goal ? ': ' : '') : '') + (goal || (TYPE[job.task_type || ''] ? '' : 'Tarefa')),
      status: ACTIVE.has(status) ? 'active' : status === 'completed' ? 'done' : 'failed',
      label: LABEL[status] || job.status,
      origin: RUNNER[job.runner || ''] || 'Core',
      percent: percentOf(job.progress),
      detail: status === 'failed' ? String(job.error || 'Falhou sem detalhe.') : String(summary || job.stage || '').split('\n')[0].slice(0, 220),
      at: job.updated_at || job.created_at || '',
    })
  }
  for (const r of reminders) {
    if (seen.has('task:' + r.id)) continue
    seen.add('task:' + r.id)
    const status = r.status.toLowerCase()
    items.push({
      key: 'task:' + r.id, title: r.title || 'Lembrete',
      status: ACTIVE.has(status) ? 'active' : status === 'completed' ? 'done' : 'failed',
      label: r.dueAt && ACTIVE.has(status) ? 'Para ' + new Date(r.dueAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : (LABEL[status] || r.status),
      origin: 'Lembrete', percent: typeof r.progress === 'number' && ACTIVE.has(status) && r.progress > 0 ? r.progress : null,
      detail: r.detail || r.stage || '', at: r.updatedAt || r.createdAt || '',
    })
  }
  return items.sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
}
