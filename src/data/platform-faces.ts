/**
 * How a Station's platform faces (the wall down to the track) are finished:
 * painted maroon and kept up (`fresh`), painted long ago and faded to a dusty
 * mauve (`faded`), or bare concrete (`plain`). Where a front-view cab ride
 * from Churchgate (git-ignored, reference only) showed a Station's faces
 * plainly, they are as it showed (`FACE_SURVEY`); elsewhere chosen by each
 * Station's own hash: maroon at most, as beside the reference footage (Mira
 * Road, Goregaon, Vasai Road, Khar Road), half of those faded, the rest plain
 * (Kandivali, Nallasopara).
 */
export type FaceFinish = 'fresh' | 'faded' | 'plain'

export const FACE_SURVEY: Record<string, { finish: FaceFinish; seen: string }> = {
  churchgate: { finish: 'faded', seen: 'mauve gone pale and patchy under pale coping' },
  marinelines: { finish: 'plain', seen: 'grey concrete' },
  grantroad: { finish: 'faded', seen: 'a faded pink-maroon, stained' },
  mumbaicentral: { finish: 'fresh', seen: 'a deep maroon, freshly painted' },
  prabhadevi: { finish: 'faded', seen: 'a faded pinkish maroon' },
  dadar: { finish: 'fresh', seen: 'maroon on the platforms beside the fast lines' },
  matungaroad: { finish: 'plain', seen: 'grey concrete' },
  mahimjunction: { finish: 'plain', seen: 'grey concrete' },
  bandra: { finish: 'plain', seen: 'grey concrete, under its old arched roofs' },
}

/** The share of unsurveyed Stations whose faces are painted, and of those, faded. */
export const PAINTED_SHARE = 0.75
export const FADED_SHARE = 0.5

function hash01(key: string): number {
  let h = 2166136261
  for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return (h >>> 0) / 2 ** 32
}

export function faceFinish(stationId: string | null): FaceFinish {
  if (!stationId) return 'plain'
  const seen = FACE_SURVEY[stationId]
  if (seen) return seen.finish
  if (hash01(`${stationId}:face`) >= PAINTED_SHARE) return 'plain'
  return hash01(`${stationId}:fade`) < FADED_SHARE ? 'faded' : 'fresh'
}
