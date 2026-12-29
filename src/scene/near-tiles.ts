/**
 * Things built a square tile at a time, only near the camera (the lineside
 * equipment, the overhead equipment): each tile is built the first time the
 * camera comes within `nearM`, one tile per check so walking into new ground
 * never stalls a frame, and hidden again when the camera moves away.
 */
import { loading } from '../loading/progress'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useRef } from 'react'
import { type Group, InstancedMesh, Mesh, type Object3D } from 'three'

export type XZ = [number, number]

export const tileKey = (p: XZ, tileM: number) => `${Math.floor(p[0] / tileM)},${Math.floor(p[1] / tileM)}`

/** Group items by the tile they fall in. */
export function byTile<T>(items: T[], at: (t: T) => XZ, tileM: number): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const t of items) {
    const k = tileKey(at(t), tileM)
    const list = out.get(k)
    if (list) list.push(t)
    else out.set(k, [t])
  }
  return out
}

/** Cut polylines where they cross into the next tile, each cut sharing its point. */
export function polylinesByTile<T>(lines: T[][], at: (t: T) => XZ, tileM: number): Map<string, T[][]> {
  const out = new Map<string, T[][]>()
  for (const line of lines) {
    if (!line.length) continue
    let piece: T[] = [line[0]]
    let k = tileKey(at(line[0]), tileM)
    const flush = () => {
      if (piece.length < 2) return
      const list = out.get(k)
      if (list) list.push(piece)
      else out.set(k, [piece])
    }
    for (let i = 1; i < line.length; i++) {
      piece.push(line[i])
      const nk = tileKey(at(line[i]), tileM)
      if (nk !== k) {
        flush()
        piece = [line[i]]
        k = nk
      }
    }
    flush()
  }
  return out
}

function dispose(o: Object3D) {
  o.traverse((c) => {
    if (c instanceof InstancedMesh) c.dispose()
    else if (c instanceof Mesh || 'isLineSegments' in c) (c as Mesh).geometry.dispose()
  })
}

/**
 * Keep `root` holding the tiles near the camera. `keys` are the tiles that
 * have anything; `build` makes one (its geometry is disposed with it, shared
 * kit geometry should be wrapped in InstancedMesh, which is disposed as such).
 * Returns the keys built so far, for a DEV readout.
 */
export function useNearTiles(root: Group, keys: Set<string> | null, build: (key: string) => Object3D, tileM: number, nearM: number, name = 'tiles') {
  const camera = useThree((s) => s.camera)
  const built = useRef(new Map<string, Object3D>())
  useEffect(() => {
    const b = built.current
    return () => {
      for (const o of b.values()) {
        root.remove(o)
        dispose(o)
      }
      b.clear()
    }
  }, [keys, build, root])
  const last = useRef(-1)
  useFrame(({ clock }) => {
    if (!keys || clock.elapsedTime - last.current < 0.5) return
    last.current = clock.elapsedTime
    const { x, z } = camera.position
    const want = new Set<string>()
    for (let kx = Math.floor((x - nearM) / tileM); kx <= Math.floor((x + nearM) / tileM); kx++)
      for (let kz = Math.floor((z - nearM) / tileM); kz <= Math.floor((z + nearM) / tileM); kz++) want.add(`${kx},${kz}`)
    // For the loading overlay (#225): the tiles near the camera not built yet.
    let owed = 0
    for (const k of want) if (!built.current.has(k) && keys.has(k)) owed++
    loading.owe(name, owed)
    for (const k of want) {
      if (built.current.has(k) || !keys.has(k)) continue
      const o = build(k)
      built.current.set(k, o)
      root.add(o)
      break
    }
    for (const [k, o] of built.current) o.visible = want.has(k)
  })
  return built
}
