import { useEffect, useMemo, useState } from 'react'
import { BufferAttribute, BufferGeometry, Color, Vector2, Vector4, type WebGLProgramParametersWithUniforms, MathUtils } from 'three'
import { SEA_LEVEL_Y } from './config'
import type { Daylight } from './daylight'
import { smooth } from './daylight'
import { TERRAIN_STRIDE, type Heightfield } from './heightfield'
import type { Projection } from './projection'
import { WaterMaterial } from './WaterMaterial'
import { weatherSurface } from './surface-weather'
import { loadWaterMask, WATER_GLSL, type WaterMask } from './water-mask'

const STRIDE = TERRAIN_STRIDE
/**
 * How far the terrain's border ring is extruded outward, flat, at its own
 * edge height and colour. The baked heightfield is a finite ~90x180 km plate,
 * and past its edge the world simply stopped: a pale band of bare sky sat
 * east of the Sahyadris even in the default top-down view, and any tilt
 * turned it into a cliff hanging in mid-air. A skirt continues the land to
 * well past the far plane, where haze finishes the job (see Atmosphere).
 */
const SKIRT_M = 400_000
/**
 * The skirt is two rings, not one: a short blend band, then flat ground all
 * the way out. Carrying each border vertex's own colour across the whole
 * skirt stretches the terrain ramp into 400 km-long stripes fanning off the
 * plate — the horizon read as a smeared copy of the coast rather than as more
 * land. Confining the blend to this first band leaves everything past it a
 * single flat tone with nothing to stretch.
 */
const SKIRT_BLEND_M = 9_000
/**
 * Grid cells (about 290 m each at STRIDE 2) over which the plate's colour
 * fades into HORIZON_COLOR at its edge: the heightfield is cropped 10 km round
 * the track (`pnpm bake:terrain`), so its edge is in view from the landing camera.
 */
const EDGE_FADE_CELLS = 12
/** Distant land: the coastal plain's own green, dulled a little for haze. */
const HORIZON_COLOR = new Color('#6d7d55')

/**
 * Clearance above the sea plane for the whole terrain mesh. The water mask
 * (water-mask.ts) says where the sea is, pixel by pixel, and the terrain drops
 * its pixels there; everywhere else it must stand clear of the plane, however
 * low the ground: the Vasai/Naigaon salt flats are stored at 0 m, and a
 * mangrove's edge below it.
 */
const SHORE_CLEARANCE_Y = 0.06

/** Elevation color ramp (real metres → land cover), mumbai-lakes style. */
const RAMP: [number, string][] = [
  [-50, '#284c56'], // seabed
  [0.5, '#b8a877'], // sand / mudflat
  [8, '#7c8f5a'], // coastal plain
  [60, '#5d7a45'], // wooded slopes
  [220, '#6e6a58'], // ridge rock
  [600, '#8d8877'], // high rock
]

function rampColor(h: number): Color {
  let lo = RAMP[0]
  let hi = RAMP[RAMP.length - 1]
  for (let i = 0; i < RAMP.length - 1; i++) {
    if (h >= RAMP[i][0] && h < RAMP[i + 1][0]) {
      lo = RAMP[i]
      hi = RAMP[i + 1]
      break
    }
  }
  const t = MathUtils.clamp((h - lo[0]) / (hi[0] - lo[0] || 1), 0, 1)
  return new Color(lo[1]).lerp(new Color(hi[1]), t)
}

/**
 * Built-up tint blended atop the elevation ramp near the corridor — real
 * suburban Mumbai is dense trackside and fades to open land within a few
 * hundred metres. Distance found via a spatial grid over corridor points
 * (cell size = outer radius, so a 3x3 neighbourhood always covers it) —
 * a plain O(vertices x points) scan is too slow at heightfield resolution.
 */
const URBAN_INNER_R = 180
const URBAN_OUTER_R = 650
const URBAN_STRENGTH = 0.55
const URBAN_COLOR = new Color('#8f8a76')
const GRID_CELL = URBAN_OUTER_R

function buildCorridorGrid(points: [number, number][]): Map<string, [number, number][]> {
  const grid = new Map<string, [number, number][]>()
  for (const p of points) {
    const key = `${Math.floor(p[0] / GRID_CELL)},${Math.floor(p[1] / GRID_CELL)}`
    const bucket = grid.get(key)
    if (bucket) bucket.push(p)
    else grid.set(key, [p])
  }
  return grid
}

function distanceToCorridor(grid: Map<string, [number, number][]>, x: number, z: number): number {
  const cx = Math.floor(x / GRID_CELL)
  const cz = Math.floor(z / GRID_CELL)
  let best = Infinity
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const bucket = grid.get(`${cx + dx},${cz + dz}`)
      if (!bucket) continue
      for (const [px, pz] of bucket) {
        const d = Math.hypot(px - x, pz - z)
        if (d < best) best = d
      }
    }
  }
  return best
}

/** The draped terrain mesh plus the sea plane. */
/** At most this many subway cuts (subway-layout.ts) drop the terrain's pixels. */
const MAX_PITS = 48
const PIT_GLSL = `
uniform vec4 uPitA[${MAX_PITS}];
uniform vec2 uPitB[${MAX_PITS}];
uniform int uPits;
bool inPit(vec2 p) {
  for (int i = 0; i < ${MAX_PITS}; i++) {
    if (i >= uPits) break;
    vec2 d = p - uPitA[i].xy;
    float along = dot(d, uPitA[i].zw);
    float across = -d.x * uPitA[i].w + d.y * uPitA[i].z;
    if (abs(along) < uPitB[i].x && abs(across) < uPitB[i].y) return true;
  }
  return false;
}
`

export function Terrain({
  heightfield,
  projection,
  daylight,
  corridor,
  pits,
}: {
  heightfield: Heightfield
  projection: Projection
  daylight: Daylight
  /** Scene-space corridor centerline, for the urban tint's distance falloff. */
  corridor: [number, number][]
  /** The subways' cuts (subwayPits): the terrain drops its pixels over them, as over water. */
  pits?: [number, number, number, number, number, number][]
}) {
  // One uniform set for the material's life, filled in when the cuts arrive, so the shader never recompiles for them.
  const pitUniforms = useMemo(
    () => ({
      uPitA: { value: Array.from({ length: MAX_PITS }, () => new Vector4()) },
      uPitB: { value: Array.from({ length: MAX_PITS }, () => new Vector2()) },
      uPits: { value: 0 },
    }),
    [],
  )
  useEffect(() => {
    const list = (pits ?? []).slice(0, MAX_PITS)
    list.forEach(([cx, cz, dx, dz, along, across], i) => {
      pitUniforms.uPitA.value[i].set(cx, cz, dx, dz)
      pitUniforms.uPitB.value[i].set(along, across)
    })
    pitUniforms.uPits.value = list.length
  }, [pits, pitUniforms])
  const corridorGrid = useMemo(() => buildCorridorGrid(corridor), [corridor])
  const [water, setWater] = useState<WaterMask | null>(null)
  useEffect(() => {
    let cancelled = false
    loadWaterMask(projection)
      .then((m) => !cancelled && setWater(m))
      .catch((err) => console.error('water mask failed to load, terrain stays hidden:', err))
    return () => {
      cancelled = true
    }
  }, [projection])
  // The terrain's own pixels over water are dropped, so the sea plane under them shows.
  const landOnly = useMemo(
    () =>
      water &&
      ((shader: WebGLProgramParametersWithUniforms) => {
        shader.uniforms.uWater = { value: water.texture }
        shader.uniforms.uWaterBox = { value: water.box }
        Object.assign(shader.uniforms, pitUniforms)
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vWaterXZ;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvWaterXZ = (modelMatrix * vec4(transformed, 1.0)).xz;')
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>\nvarying vec2 vWaterXZ;\n${WATER_GLSL}\n${PIT_GLSL}`)
          .replace('void main() {', 'void main() {\n  if (waterAt(vWaterXZ) > 0.5 || inPit(vWaterXZ)) discard;')
      }),
    [water, pitUniforms],
  )

  const geometry = useMemo(() => {
    const { meta, sampleGeo } = heightfield
    const w = Math.floor((meta.width - 1) / STRIDE) + 1
    const h = Math.floor((meta.height - 1) / STRIDE) + 1
    const positions = new Float32Array(w * h * 3)
    const colors = new Float32Array(w * h * 3)
    const elevs = new Float32Array(w * h)
    for (let gy = 0; gy < h; gy++) {
      for (let gx = 0; gx < w; gx++) {
        const lon = meta.west + ((gx * STRIDE) / (meta.width - 1)) * (meta.east - meta.west)
        const lat = meta.north - ((gy * STRIDE) / (meta.height - 1)) * (meta.north - meta.south)
        const elev = sampleGeo(lon, lat)
        const [x, z] = projection.toScene([lon, lat])
        const i = (gy * w + gx) * 3
        elevs[gy * w + gx] = elev
        positions[i] = x
        positions[i + 2] = z
        const c = rampColor(Math.max(elev, 0))
        // Below sea level there's no built-up land to tint.
        if (elev >= 0.5) {
          const d = distanceToCorridor(corridorGrid, x, z)
          const urbanT = (1 - smooth(URBAN_INNER_R, URBAN_OUTER_R, d)) * URBAN_STRENGTH
          if (urbanT > 0) c.lerp(URBAN_COLOR, urbanT)
        }
        // Toward the plate's edge the land fades to the skirt's flat horizon
        // tone, so the skirt has no edge colours to stretch into stripes.
        const edgeCells = Math.min(gx, w - 1 - gx, gy, h - 1 - gy)
        c.lerp(HORIZON_COLOR, 1 - smooth(0, EDGE_FADE_CELLS, edgeCells))
        colors[i] = c.r
        colors[i + 1] = c.g
        colors[i + 2] = c.b
      }
    }

    // Every vertex clear of the sea plane: the water mask, not the height, drops the sea's pixels.
    const floor = SEA_LEVEL_Y + SHORE_CLEARANCE_Y
    for (let idx = 0; idx < w * h; idx++) positions[idx * 3 + 1] = Math.max(elevs[idx], floor)

    // Border ring, extruded outward from each edge vertex — same height and
    // colour, so the join is seamless and the land just keeps going.
    const border: number[] = []
    for (let gx = 0; gx < w; gx++) border.push(gx)
    for (let gy = 1; gy < h; gy++) border.push(gy * w + w - 1)
    for (let gx = w - 2; gx >= 0; gx--) border.push((h - 1) * w + gx)
    for (let gy = h - 2; gy >= 1; gy--) border.push(gy * w)
    const ringCount = border.length
    const skirtPos = new Float32Array((w * h + ringCount * 2) * 3)
    const skirtCol = new Float32Array((w * h + ringCount * 2) * 3)
    skirtPos.set(positions)
    skirtCol.set(colors)
    // The edge's heights, averaged along it: each border vertex's own height
    // shades its strip of the blend band differently, and on a hilly edge
    // that reads as stripes fanning off the plate.
    const EDGE_SMOOTH = 16
    const edgeHeights = border.map((idx) => positions[idx * 3 + 1])
    const smoothEdge = edgeHeights.map((_, j) => {
      let sum = 0
      for (let d = -EDGE_SMOOTH; d <= EDGE_SMOOTH; d++) sum += edgeHeights[(j + d + ringCount) % ringCount]
      return sum / (2 * EDGE_SMOOTH + 1)
    })
    border.forEach((idx, j) => {
      const x = positions[idx * 3]
      const z = positions[idx * 3 + 2]
      // Straight out of the edge this vertex sits on — corners, which are on
      // two edges at once, go diagonally. Extruding radially from the plate's
      // centre instead fans the whole ring into a starburst of long thin
      // triangles at wildly different heights, which is exactly what it looks
      // like on screen.
      const gx = idx % w
      const gy = (idx / w) | 0
      const sx = gx === 0 ? -1 : gx === w - 1 ? 1 : 0
      const sz = gy === 0 ? -1 : gy === h - 1 ? 1 : 0
      const len = Math.hypot(sx, sz) || 1
      // x follows gx (west to east), z follows gy (north to south).
      const ox = (sx / len)
      const oz = (sz / len)
      // Tapered down to flat: the border can be 600 m of Sahyadri ridge, and
      // holding that height for 400 km reads as one impossible plateau
      // filling the eastern sky.
      const edgeY = smoothEdge[j]
      // Ring 1 keeps a fraction of the edge's own height so the blend band
      // still falls away from the Sahyadris rather than shearing off them;
      // ring 2 is dead flat, because any per-vertex height out there varies
      // the shading and puts the stretch marks straight back in, colour or
      // no colour.
      for (const [ring, outM, y] of [
        [0, SKIRT_BLEND_M, edgeY * 0.55],
        [1, SKIRT_M, 0],
      ] as const) {
        const o = (w * h + ring * ringCount + j) * 3
        skirtPos[o] = x + ox * outM
        skirtPos[o + 1] = y
        skirtPos[o + 2] = z + oz * outM
        // Both rings are the flat horizon tone; only the band between the
        // plate's own edge and the first ring carries any gradient at all.
        skirtCol[o] = HORIZON_COLOR.r
        skirtCol[o + 1] = HORIZON_COLOR.g
        skirtCol[o + 2] = HORIZON_COLOR.b
      }
    })

    const index = new Uint32Array((w - 1) * (h - 1) * 6 + ringCount * 12)
    let k = 0
    for (let gy = 0; gy < h - 1; gy++) {
      for (let gx = 0; gx < w - 1; gx++) {
        const a = gy * w + gx
        const b = a + 1
        const c = a + w
        const d = c + 1
        index[k++] = a
        index[k++] = c
        index[k++] = b
        index[k++] = b
        index[k++] = c
        index[k++] = d
      }
    }
    // Wound the opposite way round from the grid quads above: the ring walks
    // the border clockwise in x/z, so the grid's own order would face these
    // downward and cull them.
    for (let ring = 0; ring < 2; ring++) {
      for (let j = 0; j < ringCount; j++) {
        const j2 = (j + 1) % ringCount
        const inner = ring === 0 ? border[j] : w * h + j
        const inner2 = ring === 0 ? border[j2] : w * h + j2
        const outer = w * h + ring * ringCount + j
        const outer2 = w * h + ring * ringCount + j2
        index[k++] = inner
        index[k++] = inner2
        index[k++] = outer
        index[k++] = inner2
        index[k++] = outer2
        index[k++] = outer
      }
    }
    const geo = new BufferGeometry()
    geo.setAttribute('position', new BufferAttribute(skirtPos, 3))
    geo.setAttribute('color', new BufferAttribute(skirtCol, 3))
    geo.setIndex(new BufferAttribute(index, 1))
    geo.computeVertexNormals()
    return geo
  }, [heightfield, projection, corridorGrid])

  const sea = useMemo(() => {
    const [wx, nz] = projection.toScene([heightfield.meta.west, heightfield.meta.north])
    const [ex, sz] = projection.toScene([heightfield.meta.east, heightfield.meta.south])
    const w = Math.abs(ex - wx) * 6
    const h = Math.abs(sz - nz) * 6
    // The plane runs 6x the terrain so the ocean reaches the horizon west of
    // the coast — but centring it that wide also pushed sea out past the
    // terrain's eastern edge, painting a blue band on the skyline *behind*
    // the Sahyadris, where there is only land. Anchor the east edge to the
    // terrain instead and let the overhang fall to the seaward side.
    const eastEdge = Math.max(wx, ex)
    return { cx: eastEdge - w / 2, cz: (nz + sz) / 2, w, h }
  }, [heightfield, projection])

  if (!water || !landOnly) return null
  return (
    <group>
      <mesh geometry={geometry} userData={{ noCast: true }}>
        {/* Smooth-shaded: computeVertexNormals() above already produces the
            normals, and flatShading discarded them, rendering the STRIDE=2
            grid's ~290 m triangles as hard-edged low-poly facets. */}
        <meshStandardMaterial ref={(m) => void (m && weatherSurface(m, 'ground'))} vertexColors roughness={0.95} onBeforeCompile={landOnly} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[sea.cx, SEA_LEVEL_Y, sea.cz]}>
        <planeGeometry args={[sea.w, sea.h]} />
        <WaterMaterial color="#1e6a89" daylight={daylight} water={water} />
      </mesh>
    </group>
  )
}
