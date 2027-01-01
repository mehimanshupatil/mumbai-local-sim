/**
 * The performance stats' readout, beside stats-gl's graphs: what the last
 * frame drew, how often the shadows were redrawn, and the dropped frames of
 * the last ten seconds, so a slow stretch can be told from a slow scene.
 */
import { useState } from 'react'
import { useInterval } from '@mantine/hooks'
import { frameInfo, SLOW_FRAME_MS, SLOW_WINDOW_MS, usePerfStats } from '../scene/perf-stats'

const READ_EVERY_MS = 500

function snapshot() {
  const share = frameInfo.frames ? frameInfo.shadowPasses / frameInfo.frames : 0
  frameInfo.frames = 0
  frameInfo.shadowPasses = 0
  const heap = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize
  return {
    calls: frameInfo.calls,
    triangles: frameInfo.triangles,
    geometries: frameInfo.geometries,
    textures: frameInfo.textures,
    programs: frameInfo.programs,
    shadows: share,
    slow: frameInfo.slow.length,
    dpr: frameInfo.dpr || Math.min(window.devicePixelRatio || 1, 2),
    heap,
  }
}

export function PerfPanel() {
  const on = usePerfStats((s) => s.on)
  const [s, setS] = useState(snapshot)
  useInterval(() => setS(snapshot()), READ_EVERY_MS, { autoInvoke: true })
  if (!on) return null
  const rows: [string, string, boolean?][] = [
    ['Resolution', `${s.dpr}× pixels`, s.dpr < Math.min(window.devicePixelRatio || 1, 2)],
    ['Draw calls', s.calls.toLocaleString()],
    ['Triangles', `${(s.triangles / 1e6).toFixed(1)} M`],
    ['Shadow redraws', `${Math.round(s.shadows * 100)}% of frames`],
    [`Frames ≥${SLOW_FRAME_MS} ms`, `${s.slow} in ${SLOW_WINDOW_MS / 1000} s`, s.slow > 5],
    ['Geometries', String(s.geometries)],
    ['Textures', String(s.textures)],
    ['Shader programs', String(s.programs)],
  ]
  if (s.heap) rows.push(['JS heap', `${Math.round(s.heap / 1e6)} MB`])
  return (
    <div
      aria-label="Performance stats"
      className="pointer-events-none fixed left-1/2 bottom-[3.5rem] z-20 w-64 -translate-x-1/2 rounded-key bg-black/75 px-2.5 py-2 font-mono text-[11px] leading-5 text-white"
    >
      {rows.map(([k, v, warn]) => (
        <div key={k} className="flex justify-between gap-2">
          <span className="text-white/60">{k}</span>
          <span className={warn ? 'text-amber-300' : undefined}>{v}</span>
        </div>
      ))}
    </div>
  )
}
