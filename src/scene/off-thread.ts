import type { SceneJob } from './scene-worker'

/**
 * A scene job run in `scene-worker.ts`, its answer structured-cloned back (so
 * plain data: objects shared inside it stay shared), or run here by `here`
 * where there is no worker or the worker fails.
 */
export function offThread<T>(job: SceneJob, here: () => Promise<T>): Promise<T> {
  if (typeof Worker === 'undefined') return here()
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./scene-worker.ts', import.meta.url), { type: 'module' })
    const fallBack = () => {
      worker.terminate()
      here().then(resolve, reject)
    }
    worker.onmessage = (e: MessageEvent<{ result: T } | { error: string }>) => {
      if ('error' in e.data) return fallBack()
      worker.terminate()
      resolve(e.data.result)
    }
    worker.onerror = fallBack
    worker.postMessage(job)
  })
}
