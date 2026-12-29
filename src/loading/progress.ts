/**
 * What is still loading (#225), for the loading screen and the jump overlay
 * (src/loading/LoadingOverlay.tsx): the downloads in flight, counted where
 * every one goes through (`watchFetches`, around `fetch`, which three's loaders
 * use too), and each system's pieces still to build near the camera, reported
 * a frame at a time (`owe`). No React or three.js here: the scene reports, the
 * overlay reads.
 */

export interface LoadingSnapshot {
  /** Downloads started and finished since the page opened. */
  started: number
  finished: number
  /** Each system's pieces still to build near the camera (`city`, `track`, `platforms`…). */
  owed: Readonly<Record<string, number>>
  /** The scene has drawn its ground and line once (the first visit's screen can lift). */
  ready: boolean
  /** Where the camera was last sent (a Station, a train), and when (performance.now()); null before any. */
  arrival: { label: string; at: number; seq: number; flying?: boolean; maxMs?: number } | null
}

let snap: LoadingSnapshot = { started: 0, finished: 0, owed: {}, ready: false, arrival: null }
const listeners = new Set<() => void>()
let queued = false

function publish(next: LoadingSnapshot) {
  snap = next
  // Many reports a frame: tell the listeners once, after them.
  if (queued) return
  queued = true
  queueMicrotask(() => {
    queued = false
    for (const l of listeners) l()
  })
}

export const loading = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  snapshot(): LoadingSnapshot {
    return snap
  },
  /** A system's pieces still to build near the camera, this frame. */
  owe(system: string, count: number): void {
    if ((snap.owed[system] ?? 0) === count) return
    publish({ ...snap, owed: { ...snap.owed, [system]: count } })
  },
  /** The camera is sent somewhere new: the overlay shows what is still being built there. */
  arrive(label: string, maxMs?: number): void {
    publish({ ...snap, arrival: { label, at: performance.now(), seq: (snap.arrival?.seq ?? 0) + 1, maxMs } })
  },
  /** fly(): the camera flies there (station-flight.ts), nothing measured until settle(): it has come down where it was sent: what is owed from now on is that place's. */
  fly(): void {
    if (snap.arrival && !snap.arrival.flying) publish({ ...snap, arrival: { ...snap.arrival, flying: true } })
  },
  settle(): void {
    if (snap.arrival) publish({ ...snap, arrival: { label: snap.arrival.label, at: performance.now(), seq: snap.arrival.seq + 1, maxMs: snap.arrival.maxMs } })
  },
  /** The scene's ground and line are drawn. */
  markReady(): void {
    if (!snap.ready) publish({ ...snap, ready: true })
  },
  /** Count every download from here on (called once, at start-up). */
  watchFetches(): void {
    const g = globalThis as { fetch: typeof fetch; __loadingWatched?: boolean }
    if (g.__loadingWatched) return
    g.__loadingWatched = true
    const real = g.fetch.bind(globalThis)
    g.fetch = (...args: Parameters<typeof fetch>) => {
      publish({ ...snap, started: snap.started + 1 })
      const settle = () => publish({ ...snap, finished: snap.finished + 1 })
      return real(...args).then(
        (r) => {
          // Finished once its body has arrived: wait for it on a copy.
          r.clone().arrayBuffer().then(settle, settle)
          return r
        },
        (e) => {
          settle()
          throw e
        },
      )
    }
  },
}

/** Everything still owed near the camera, all systems. */
export const totalOwed = (s: LoadingSnapshot) => Object.values(s.owed).reduce((a, b) => a + b, 0)
/** Downloads still in flight. */
export const inFlight = (s: LoadingSnapshot) => s.started - s.finished
