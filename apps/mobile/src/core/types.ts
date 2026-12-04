export interface Session { clientId: string; token: string; expiresAt?: string }
export interface Message { id: string; role: 'user' | 'assistant' | 'system'; text: string; channel?: string; at: string }
export interface ChatSession { id: string; title: string; created_at?: string; updated_at?: string; last_message_at?: string }
export interface CoreDevice { id: string; label: string; online: boolean; capabilities: string[]; connectedAt?: string | null; lastSeen?: string | null }
export interface Memory { id: string; content: string; category: string; createdAt: string }
export interface Notice { id: string; title: string; body: string; type: string; delivered: number; at: string }
export interface Reminder { id: string; title: string; detail?: string; dueAt?: string | null; status: string; stage?: string; progress?: number; createdAt?: string; updatedAt?: string }
export interface Job {
  job_id?: string; id?: string; source?: string; status: string; task_type?: string; runner?: string; stage?: string
  payload?: { goal?: string }; goal?: string; progress?: number | { percent?: number }
  result?: string | { summary?: string; sources?: { title: string; url: string }[] }
  error?: string; created_at?: string; updated_at?: string
}
