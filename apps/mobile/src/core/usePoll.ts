import { useCallback, useEffect, useRef, useState } from 'react'
import { CoreError } from './client'

export type PollState<T> = { data: T | null; error: string; loading: boolean; updatedAt: number; refresh: () => void }

/**
 * Busca periódica que:
 * - pausa com o app em segundo plano e atualiza na volta;
 * - cancela o pedido anterior ao desmontar ou atualizar;
 * - espaça as tentativas quando o Core falha (até 4x o intervalo), sem martelar a cota.
 */
export function usePoll<T>(fetcher: ((signal: AbortSignal) => Promise<T>) | null, intervalMs: number, onUnauthorized?: () => void): PollState<T> {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [updatedAt, setUpdatedAt] = useState(0)
  const [tick, setTick] = useState(0)
  const failures = useRef(0)
  const latest = useRef({ fetcher, onUnauthorized })
  latest.current = { fetcher, onUnauthorized }
  const refresh = useCallback(() => setTick(value => value + 1), [])

  useEffect(() => {
    if (!fetcher) { setData(null); return }
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let controller: AbortController | null = null
    const schedule = () => {
      if (disposed) return
      const backoff = Math.min(4, 1 + failures.current)
      timer = setTimeout(run, intervalMs * backoff)
    }
    async function run() {
      timer = null
      if (disposed) return
      if (document.hidden) { schedule(); return }
      controller?.abort(); controller = new AbortController()
      setLoading(true)
      try {
        const value = await latest.current.fetcher!(controller.signal)
        if (disposed) return
        failures.current = 0
        setData(value); setError(''); setUpdatedAt(Date.now())
      } catch (failure) {
        if (disposed || controller.signal.aborted) return
        failures.current++
        if (failure instanceof CoreError && failure.unauthorized) latest.current.onUnauthorized?.()
        setError(failure instanceof Error ? failure.message : String(failure))
      } finally {
        if (!disposed) { setLoading(false); schedule() }
      }
    }
    const wake = () => { if (!document.hidden && timer) { clearTimeout(timer); void run() } }
    document.addEventListener('visibilitychange', wake)
    void run()
    return () => { disposed = true; controller?.abort(); if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', wake) }
    // `fetcher` é trocado quando a sessão muda; `tick` força atualização manual.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher === null, intervalMs, tick])

  return { data, error, loading, updatedAt, refresh }
}
