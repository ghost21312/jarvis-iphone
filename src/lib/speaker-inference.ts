export class SpeakerInference {
  private worker: Worker | null = null
  private serial = 0
  private pending = new Map<number, { resolve: (vector: number[]) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  async embed(samples: Float32Array): Promise<number[]> {
    if (this.pending.size) throw new Error('speaker_worker_busy')
    this.worker ??= new Worker(new URL('./speaker-worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = event => {
      const item = this.pending.get(event.data.id); if (!item) return
      clearTimeout(item.timer); this.pending.delete(event.data.id)
      if (event.data.error) item.reject(new Error(event.data.error)); else item.resolve(event.data.embedding)
    }
    this.worker.onerror = event => this.dispose('speaker_worker_failed: ' + event.message)
    const id = ++this.serial
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.dispose('speaker_inference_timeout'), 120000)
      this.pending.set(id, { resolve, reject, timer }); this.worker!.postMessage({ id, samples }, [samples.buffer])
    })
  }
  dispose(reason = 'speaker_inference_stopped') {
    this.worker?.terminate(); this.worker = null
    for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(new Error(reason)) }
    this.pending.clear()
  }
}
