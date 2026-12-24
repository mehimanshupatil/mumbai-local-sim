/**
 * The yellow stop marks (stop-marks.ts): a painted plate across a sleeper
 * between the rails, where a motorman pulls the cab up to. Drawn inside the
 * near-track disc only, with the real track (TrackKit.tsx); one instanced
 * mesh for the whole Route.
 */
import { useEffect, useMemo } from 'react'
import { BoxGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3 } from 'three'
import type { Heightfield } from './heightfield'
import { holedForNearTrack } from './near-track-disc'
import type { StopMark } from './stop-marks'

/** Across the track, along it, as painted on a sleeper. */
const PLATE_W = 1.0
const PLATE_L = 0.24
/** The kit's rail top above its ballast, and its sleepers' top (public/models/track/kit.json). */
const RAIL_TOP = 0.392
const SLEEPER_TOP = 0.215

export function StopMarks({ marks, heightfield }: { marks: StopMark[]; heightfield: Heightfield }) {
  const mesh = useMemo(() => {
    // From the ballast up to just over a sleeper, so it never floats between two.
    const h = SLEEPER_TOP + 0.012
    const geometry = new BoxGeometry(PLATE_W, h, PLATE_L).translate(0, h / 2, 0)
    const material = holedForNearTrack(new MeshStandardMaterial({ color: '#f2cf1d', roughness: 0.7 }), 'inside')
    const m = new InstancedMesh(geometry, material, marks.length)
    const at = new Vector3()
    const q = new Quaternion()
    const one = new Vector3(1, 1, 1)
    const up = new Vector3(0, 1, 0)
    marks.forEach((s, i) => {
      at.set(s.x, heightfield.railY(s.x, s.z) - RAIL_TOP, s.z)
      m.setMatrixAt(i, new Matrix4().compose(at, q.setFromAxisAngle(up, s.heading), one))
    })
    m.computeBoundingSphere()
    m.name = 'stop-marks'
    return m
  }, [marks, heightfield])
  useEffect(
    () => () => {
      mesh.geometry.dispose()
      ;(mesh.material as MeshStandardMaterial).dispose()
    },
    [mesh],
  )
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { stopMarks?: StopMark[] }
    w.stopMarks = marks
    return () => {
      delete w.stopMarks
    }
  }, [marks])
  return <primitive object={mesh} />
}
