/**
 * Surfaces that get wet in the rain and change with the season: each
 * registered material's colour and roughness follow two numbers, so neither
 * recompiles a shader. Wet, a surface darkens and turns glossy, and catches
 * the overcast sky (the environment map `SurfaceWeather` keeps at zero but in
 * rain): roads most, then paving, walls and ballast, the ground least. The
 * ground and the leaves take the season's tint, dry and yellowed in May,
 * deep green after the monsoon.
 */
import { Color, type Material, type MeshLambertMaterial, type MeshStandardMaterial } from 'three'

export type SurfaceKind = 'road' | 'paving' | 'wall' | 'ballast' | 'ground' | 'leaf'

/** Fully wet: how much darker, and how glossy (a Lambert leaf has no roughness). */
const WET: Record<SurfaceKind, { dark: number; roughness: number }> = {
  road: { dark: 0.55, roughness: 0.18 },
  paving: { dark: 0.68, roughness: 0.28 },
  wall: { dark: 0.8, roughness: 0.5 },
  ballast: { dark: 0.7, roughness: 0.5 },
  ground: { dark: 0.78, roughness: 0.65 },
  leaf: { dark: 0.85, roughness: 1 },
}
const TINTED: ReadonlySet<SurfaceKind> = new Set(['ground', 'leaf'])

type Surface = MeshStandardMaterial | MeshLambertMaterial
const surfaces = new Map<Surface, { kind: SurfaceKind; color: Color; roughness: number }>()

/** Register a material to follow the weather (returns it, to wrap where it is made). */
export function weatherSurface<M extends Material>(material: M, kind: SurfaceKind): M {
  const m = material as unknown as Surface
  if (surfaces.has(m)) return material
  surfaces.set(m, { kind, color: m.color.clone(), roughness: 'roughness' in m ? m.roughness : 1 })
  m.addEventListener('dispose', () => surfaces.delete(m))
  return material
}

const tinted = new Color()
/** The wetness last applied, for what follows the rain in a shader of its own (the sea). */
export const surfaceWetness = { wet: 0 }
/** Set every surface for a wetness (0 dry to 1 soaked) and the season's tint of the ground and leaves. */
export function applySurfaceWeather(wet: number, tint: Color): void {
  surfaceWetness.wet = wet
  for (const [m, s] of surfaces) {
    const w = WET[s.kind]
    tinted.copy(s.color)
    if (TINTED.has(s.kind)) tinted.multiply(tint)
    m.color.copy(tinted).multiplyScalar(1 + (w.dark - 1) * wet)
    if ('roughness' in m) m.roughness = s.roughness + (Math.min(s.roughness, w.roughness) - s.roughness) * wet
  }
}

/** How many surfaces follow the weather (DEV). */
export const surfaceCount = () => surfaces.size
