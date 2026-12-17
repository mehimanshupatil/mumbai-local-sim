/**
 * The block at the end of a dead-end track. Shared by Churchgate's platform
 * roads and the yards' stabling roads — both stop rather than continue, and
 * the buffer is what tells the eye so.
 */
const BUFFER_W = 3.2
const BUFFER_H = 1.3
const BUFFER_D = 1.2
const BUFFER_COLOR = '#5a3a34'

export function BufferStop({
  position: [x, y, z],
  angleRad,
  width = BUFFER_W,
}: {
  /** Rail-level position at the end of the track. */
  position: [number, number, number]
  /** Heading of the track it caps, as poseAt reports it. */
  angleRad: number
  width?: number
}) {
  return (
    <mesh position={[x, y + BUFFER_H / 2, z]} rotation={[0, angleRad, 0]}>
      <boxGeometry args={[width, BUFFER_H, BUFFER_D]} />
      <meshStandardMaterial color={BUFFER_COLOR} roughness={0.85} />
    </mesh>
  )
}
