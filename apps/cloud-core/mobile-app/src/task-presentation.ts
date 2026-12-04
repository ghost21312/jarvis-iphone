export type Proposal = { digest: string; status: string; applied: false; summary: string; edits: { path: string; beforeSha256: string; afterSha256: string; content: string }[] }
export type Job = { job_id?: string; id?: string; source?: string; status: string; task_type?: string; runner?: string; stage?: string; payload?: { goal?: string }; goal?: string; progress?: number | { percent?: number; summary?: string; message?: string }; result?: string | { summary?: string; sources?: { title: string; url: string; snippet?: string }[]; proposal?: Proposal; hasCodeProposal?: boolean; pullRequestUrl?: string }; error?: string; created_at?: string; updated_at?: string }
export type TaskTab = 'now' | 'history' | 'tests'
const active = new Set(['queued', 'running', 'waiting_user'])
export const taskStatus = (job: Job) => job.status.toLowerCase()
export const isTestJob = (job: Job) => /^(test|e2e|smoke|fixture)(?:[-_:]|$)/i.test(job.job_id || job.id || '') || ['test', 'e2e', 'production-test', 'e2e-test'].includes(job.source || '')
export const needsReview = (job: Job) => taskStatus(job) === 'completed' && typeof job.result === 'object' && !!(job.result?.proposal || job.result?.hasCodeProposal)
export const taskTab = (job: Job): TaskTab => isTestJob(job) ? 'tests' : active.has(taskStatus(job)) || needsReview(job) ? 'now' : 'history'
export function taskLabel(job: Job) {
  if (needsReview(job)) return 'Proposta para revisar'
  return ({ queued: 'Na fila', running: 'Em execucao', completed: 'Concluida', failed: 'Falhou', waiting_user: 'Aguardando voce', cancelled: 'Cancelada' } as Record<string, string>)[taskStatus(job)] || job.status
}
export function taskPercent(job: Job) {
  const n = typeof job.progress === 'number' ? job.progress : job.progress?.percent
  return typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.min(100, Math.max(0, n))) : null
}
export function taskTitle(job: Job) {
  if (job.task_type === 'web_search') return 'Pesquisa: ' + (job.payload?.goal || job.goal || 'informações atuais')
  return job.payload?.goal || job.goal || ({ diagnostic: 'Diagnostico', code_read: 'Analise de codigo', code_patch: 'Preparacao de alteracao', memory: 'Memoria', deep: 'Analise aprofundada' } as Record<string, string>)[job.task_type || ''] || 'Tarefa sem titulo'
}
export function taskOrigin(job: Job) {
  if (job.runner === 'github_actions') return 'GitHub Actions'
  if (job.runner === 'pc_runner') return 'Computador'
  if (job.runner === 'cloud_search') return 'Pesquisa na nuvem'
  return job.source === 'cloud-core' ? 'Core' : job.source || 'Origem nao informada'
}
/** Preserve distinct sources if IDs collide; never deduplicate by title. */
export function taskList(jobs: Job[]) {
  const seen = new Set<string>()
  return jobs.filter(job => {
    const id = job.job_id || job.id
    if (!id) return true
    const key = `${job.source || ''}:${id}`
    if (seen.has(key)) return false
    seen.add(key); return true
  }).sort((a, b) => (Date.parse(b.updated_at || b.created_at || '') || 0) - (Date.parse(a.updated_at || a.created_at || '') || 0))
}
