/**
 * The baked rails (`pnpm bake:rails`) round one turnout or crossing, in plan:
 * the rails as the scene lays them (running, wing and check rails), the
 * sleepers along each road, and every crossing's point marked. Picked by
 * station, then by which of its turnouts and crossings.
 */
import { useEffect, useMemo, useState } from 'react'
import westernJson from '../data/western.json'
import type { NetworkData } from '../data/network-types'
import { createProjection } from '../scene/projection'
import { type Block, decodeBlock, type RailsIndex } from '../data/rails-blocks'
import type { P } from '../data/rail-build'

const HALF_M = 45
const NEAR_STATION_M = 1500
const base = `${import.meta.env.BASE_URL}context/rails/`
const network = westernJson as NetworkData

type Spot = { x: number; z: number; heading: P; label: string }

export function RailsPlan() {
  const [index, setIndex] = useState<RailsIndex | null>(null)
  const [stationId, setStationId] = useState('mumbaicentral')
  const [spotIdx, setSpotIdx] = useState(0)
  const [blocks, setBlocks] = useState<Map<string, Block>>(new Map())

  useEffect(() => {
    fetch(`${base}index.json`).then((r) => r.json()).then(setIndex)
  }, [])

  const stations = useMemo(() => {
    const proj = createProjection(network)
    return network.stations.map((s) => ({ ...s, at: proj.toScene([s.lon, s.lat]) }))
  }, [])

  const spots = useMemo((): Spot[] => {
    if (!index) return []
    const st = stations.find((s) => s.id === stationId)!
    const near = (x: number, z: number) => Math.hypot(x - st.at[0], z - st.at[1])
    const out: (Spot & { d: number })[] = []
    for (const t of index.turnouts)
      if (near(t.x, t.z) < NEAR_STATION_M) out.push({ ...t, d: near(t.x, t.z), label: `Turnout 1 in ${t.n}, ${t.side > 0 ? 'left' : 'right'}` })
    // A crossing has no heading of its own: the nearest turnout's.
    for (const c of index.crossings) {
      if (!c.acute && near(c.x, c.z) < NEAR_STATION_M) {
        const t = index.turnouts.reduce((a, b) => (Math.hypot(b.x - c.x, b.z - c.z) < Math.hypot(a.x - c.x, a.z - c.z) ? b : a))
        out.push({ x: c.x, z: c.z, heading: t.heading, d: near(c.x, c.z), label: 'Diamond (obtuse crossing)' })
      }
    }
    out.sort((a, b) => a.d - b.d)
    return out.map((s) => ({ ...s, label: `${s.label}, ${Math.round(s.d)} m from the station` }))
  }, [index, stations, stationId])

  const spot = spots[Math.min(spotIdx, spots.length - 1)]

  useEffect(() => {
    if (!index || !spot) return
    const keys = new Set<string>()
    for (const dx of [-HALF_M, HALF_M]) for (const dz of [-HALF_M, HALF_M]) keys.add(`${Math.floor((spot.x + dx) / index.blockM)},${Math.floor((spot.z + dz) / index.blockM)}`)
    const wanted = [...keys].filter((k) => index.blocks.includes(k) && !blocks.has(k))
    if (!wanted.length) return
    Promise.all(wanted.map((k) => fetch(`${base}${k}.json`).then((r) => r.text()).then((t) => [k, decodeBlock(t)] as const))).then((got) =>
      setBlocks((b) => new Map([...b, ...got])),
    )
  }, [index, spot, blocks])

  if (!index) return <div className="rails-empty">Loading the rails…</div>

  // Plan frame: the turnout's heading to the right.
  const toPlan = ([x, z]: P): P => {
    if (!spot) return [0, 0]
    const dx = x - spot.x
    const dz = z - spot.z
    const [hx, hz] = spot.heading
    return [dx * hx + dz * hz, -dx * hz + dz * hx]
  }
  const inView = ([u, v]: P) => Math.abs(u) < HALF_M * 1.2 && Math.abs(v) < HALF_M * 1.2
  const rails: string[] = []
  const sleepers: string[] = []
  for (const b of blocks.values()) {
    for (const r of b.rails) {
      const p = r.map(toPlan)
      if (p.some(inView)) rails.push(p.map(([u, v]) => `${u.toFixed(3)},${v.toFixed(3)}`).join(' '))
    }
    for (const route of b.routes) {
      const p = route.points.map(toPlan)
      if (!p.some(inView)) continue
      // A sleeper every 0.6 m, square to the road.
      let carry = 0
      for (let i = 1; i < p.length; i++) {
        const [u0, v0] = p[i - 1]
        const [u1, v1] = p[i]
        const len = Math.hypot(u1 - u0, v1 - v0)
        if (!len) continue
        const [tu, tv] = [(u1 - u0) / len, (v1 - v0) / len]
        for (let s = carry; s < len; s += 0.6) {
          const [cu, cv] = [u0 + tu * s, v0 + tv * s]
          if (!inView([cu, cv])) continue
          sleepers.push(`M${(cu - tv * 1.375).toFixed(2)},${(cv + tu * 1.375).toFixed(2)}L${(cu + tv * 1.375).toFixed(2)},${(cv - tu * 1.375).toFixed(2)}`)
        }
        carry = (((carry - len) % 0.6) + 0.6) % 0.6
      }
    }
  }
  const crossings = index.crossings.map((c) => ({ ...c, p: toPlan([c.x, c.z]) })).filter((c) => inView(c.p))

  return (
    <div className="rails">
      <div className="rails-pick">
        <label>
          Station{' '}
          <select value={stationId} onChange={(e) => (setStationId(e.target.value), setSpotIdx(0))}>
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Where{' '}
          <select value={spotIdx} onChange={(e) => setSpotIdx(Number(e.target.value))} disabled={!spots.length}>
            {spots.length ? spots.map((s, i) => <option key={i} value={i}>{s.label}</option>) : <option>No turnouts within 1.5 km</option>}
          </select>
        </label>
      </div>
      {spot && (
        <svg className="rails-svg" viewBox={`${-HALF_M} ${-HALF_M * 0.55} ${HALF_M * 2} ${HALF_M * 1.1}`}>
          <path d={sleepers.join('')} stroke="#a9a39a" strokeWidth={0.22} fill="none" />
          {rails.map((pts, i) => (
            <polyline key={i} points={pts} stroke="#2b2d31" strokeWidth={0.09} fill="none" strokeLinejoin="round" />
          ))}
          {crossings.map((c, i) => (
            <circle key={i} cx={c.p[0]} cy={c.p[1]} r={0.35} fill="none" stroke={c.acute ? '#c9262e' : '#1f2f72'} strokeWidth={0.08} />
          ))}
          <g transform={`translate(${-HALF_M + 2} ${HALF_M * 0.55 - 2})`}>
            <path d="M0,0h10" stroke="#2b2d31" strokeWidth={0.2} />
            <text x={0} y={-0.8} fontSize={1.6} fill="#2b2d31">10 m</text>
          </g>
        </svg>
      )}
      <p className="rails-key">
        <span style={{ color: '#c9262e' }}>○</span> a frog (acute crossing) &nbsp; <span style={{ color: '#1f2f72' }}>○</span> an obtuse crossing
      </p>
    </div>
  )
}
