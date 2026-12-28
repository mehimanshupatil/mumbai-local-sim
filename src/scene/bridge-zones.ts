/*
 * Where the open-deck bridges carry the track (#122): Bridges.tsx sets them once the
 * crossings are placed, and the near track (near-track.ts via TrackKit.tsx) leaves out
 * its ballast and concrete sleepers there, since the bridge's own steel sleepers lie
 * straight on its girders. A zone is one track's run over one bridge, from a to b.
 */
export interface BridgeZone {
  a: [number, number]
  b: [number, number]
  /** Half the width it covers across the track. */
  half: number
}

export const bridgeZones = { list: [] as BridgeZone[], version: 0 }

export function setBridgeZones(list: BridgeZone[]): void {
  bridgeZones.list = list
  bridgeZones.version++
}

/** Whether (x, z) lies on a bridge's deck. */
export function onBridge(x: number, z: number): boolean {
  for (const { a, b, half } of bridgeZones.list) {
    const sx = b[0] - a[0]
    const sz = b[1] - a[1]
    const len2 = sx * sx + sz * sz || 1
    const t = ((x - a[0]) * sx + (z - a[1]) * sz) / len2
    if (t < 0 || t > 1) continue
    if (Math.hypot(x - (a[0] + t * sx), z - (a[1] + t * sz)) <= half) return true
  }
  return false
}
