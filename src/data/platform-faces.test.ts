import { describe, expect, it } from 'vitest'
import { network } from '../app-data'
import { FACE_SURVEY, faceFinish } from './platform-faces'

describe('platform faces', () => {
  it('are finished as the cab ride showed them where it showed them', () => {
    const ids = new Set(network.stations.map((s) => s.id))
    for (const [id, { finish }] of Object.entries(FACE_SURVEY)) {
      expect(ids.has(id), id).toBe(true)
      expect(faceFinish(id), id).toBe(finish)
    }
    expect(faceFinish('marinelines')).toBe('plain')
    expect(faceFinish('grantroad')).toBe('faded')
  })

  it('are maroon at most other Stations, some kept fresh and some faded', () => {
    const rest = network.stations.filter((s) => !FACE_SURVEY[s.id]).map((s) => faceFinish(s.id))
    const count = (f: string) => rest.filter((r) => r === f).length
    expect(count('plain')).toBeGreaterThan(0)
    expect(count('fresh') + count('faded')).toBeGreaterThan(rest.length / 2)
    expect(count('fresh')).toBeGreaterThan(0)
    expect(count('faded')).toBeGreaterThan(0)
  })
})
