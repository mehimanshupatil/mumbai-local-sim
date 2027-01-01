import { useEffect, useMemo, useState } from 'react'
import { BufferAttribute, BufferGeometry, Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat, Vector2, Vector4, type WebGLProgramParametersWithUniforms, MathUtils } from 'three'
import { SEA_LEVEL_Y } from './config'
import type { Daylight } from './daylight'
import { smooth } from './daylight'
import { TERRAIN_STRIDE, type Heightfield } from './heightfield'
import type { Projection } from './projection'
import { FIELDS_M, FIELDS_SIZE, fieldsTile, hinterlandCover, hinterlandHeight } from './hinterland'
import { WaterMaterial } from './WaterMaterial'
import { weatherSurface } from './surface-weather'
import { loadWaterMask, WATER_GLSL, type WaterMask } from './water-mask'
import { vertexNormals } from './vertex-normals'

const STRIDE = TERRAIN_STRIDE
/** How far the sea plane reaches west of the terrain's east edge (and half its north–south span): past the camera's far plane from its highest view. */
const SEA_REACH_M = 1_500_000
/**
 * The skirt round the plate: rings out from its border, each this far out,
 * metres, out past the far plane. The baked heightfield is a finite plate, and
 * past its edge the world simply stopped (a band of bare sky east of the
 * Sahyadris, a cliff at any tilt); then a flat skirt carried it on, which read
 * as one green slab to the horizon. Now the rings stand on made-up land
 * (hinterland.ts), close enough together to draw its hills out to ~130 km,
 * the haze taking the rest (Atmosphere).
 */
const SKIRT_RINGS_M = [
  400, 1_000, 2_000, 3_500, 5_000, 7_000, 9_500, 12_000,
  ...Array.from({ length: 7 }, (_, i) => 14_500 + i * 2_500),
  // Closer across the outliers and the escarpment, where the hills are steepest.
  ...Array.from({ length: 52 }, (_, i) => 31_000 + i * 1_000),
  ...Array.from({ length: 10 }, (_, i) => 85_000 + i * 5_000),
  140_000, 170_000, 210_000, 260_000, 330_000, 450_000, 700_000, SEA_REACH_M,
]
/** How far out the skirt blends from the plate's own edge into the made-up land. */
const BLEND_M = 12_000
/** Directions each corner of the plate fans round through, so its wedge of skirt is no coarser than the rest. */
const CORNER_FAN = 16
/**
 * Grid cells (about 290 m each at STRIDE 2) over which the plate's colour
 * fades into HORIZON_COLOR at its edge: the heightfield is cropped 10 km round
 * the track (`pnpm bake:terrain`), so its edge is in view from the landing camera.
 */
const EDGE_FADE_CELLS = 12
/** Distant land: the coastal plain's own green, dulled a little for haze. */
const HORIZON_COLOR = new Color('#6d7d55')
/** The made-up land's forest (the escarpment's face and crest) and dry grass (the plateau). */
const FOREST_COLOR = new Color('#4b5d3a')
const DRY_COLOR = new Color('#8b8559')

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

/**
 * The made-up land's patchwork, so it isn't one tone under the haze: fields a
 * few hundred metres across, groves a shade darker, from one read of a tile
 * (hinterland.ts' fieldsTile) turned off the compass so its repeat doesn't line up
 * with the coast; its mips fade it out with distance.
 */
const FIELDS_GLSL = /* glsl */ `
  uniform sampler2D uFields;
  vec3 fields(vec3 col, vec2 p, float far) {
    vec4 f = texture2D(uFields, mat2(0.94, 0.34, -0.34, 0.94) * p / ${FIELDS_M.toFixed(1)});
    vec3 dry = col * vec3(1.18, 1.1, 0.86);
    vec3 c = mix(col, dry, clamp((f.b - 0.5) * 0.9 + 0.15, 0.0, 1.0) * 0.6);
    c *= 1.0 - (f.r * 0.6 + f.g * 0.4 - 0.5) * 0.28;
    return mix(col, c, far);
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
  const fieldsTexture = useMemo(() => {
    const t = new DataTexture(fieldsTile(), FIELDS_SIZE, FIELDS_SIZE, RGBAFormat)
    t.wrapS = t.wrapT = RepeatWrapping
    t.minFilter = LinearMipmapLinearFilter
    t.magFilter = LinearFilter
    t.generateMipmaps = true
    t.needsUpdate = true
    return t
  }, [])
  useEffect(() => () => fieldsTexture.dispose(), [fieldsTexture])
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
        shader.uniforms.uFields = { value: fieldsTexture }
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec2 vWaterXZ;\nattribute float aFar;\nvarying float vFar;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvWaterXZ = (modelMatrix * vec4(transformed, 1.0)).xz;\nvFar = aFar;')
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', `#include <common>\nvarying vec2 vWaterXZ;\nvarying float vFar;\n${WATER_GLSL}\n${PIT_GLSL}\n${FIELDS_GLSL}`)
          .replace('void main() {', 'void main() {\n  if (waterAt(vWaterXZ) > 0.5 || inPit(vWaterXZ)) discard;')
          .replace('#include <color_fragment>', '#include <color_fragment>\n  if (vFar > 0.0) diffuseColor.rgb = fields(diffuseColor.rgb, vWaterXZ, vFar);')
      }),
    [water, pitUniforms, fieldsTexture],
  )

  const geometry = useMemo(() => {
    const { meta, sampleGeo } = heightfield
    const w = Math.floor((meta.width - 1) / STRIDE) + 1
    const h = Math.floor((meta.height - 1) / STRIDE) + 1
    const positions = new Float32Array(w * h * 3)
    const colors = new Float32Array(w * h * 3)
    const elevs = new Float32Array(w * h)
    const farness = new Float32Array(w * h)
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
        const fade = 1 - smooth(0, EDGE_FADE_CELLS, edgeCells)
        c.lerp(HORIZON_COLOR, fade)
        farness[gy * w + gx] = fade
        colors[i] = c.r
        colors[i + 1] = c.g
        colors[i + 2] = c.b
      }
    }

    // Every vertex clear of the sea plane: the water mask, not the height, drops the sea's pixels.
    const floor = SEA_LEVEL_Y + SHORE_CLEARANCE_Y
    for (let idx = 0; idx < w * h; idx++) positions[idx * 3 + 1] = Math.max(elevs[idx], floor)

    // The skirt: rings extruded outward from the plate's border, out to
    // SEA_REACH_M, standing on the made-up land beyond the map (hinterland.ts) and
    // blending into it from the plate's own edge over BLEND_M, so the map
    // carries on as land: east, the coastal hills, the Sahyadri escarpment and
    // the plateau into the haze. Each border vertex goes straight out of its
    // edge, and each corner fans round through CORNER_FAN directions, so no
    // triangle out there is wider than the hills it draws.
    type Spoke = { idx: number; ox: number; oz: number }
    const spokes: Spoke[] = []
    const fan = (idx: number, from: number, to: number) => {
      for (let f = 0; f <= CORNER_FAN; f++) {
        const a = from + ((to - from) * f) / CORNER_FAN
        spokes.push({ idx, ox: Math.cos(a), oz: Math.sin(a) })
      }
    }
    // Clockwise in x/z (x east, z south): the north edge west to east, the east edge north to south, and so on.
    const NORTH = -Math.PI / 2
    const EAST = 0
    const SOUTH = Math.PI / 2
    const WEST = Math.PI
    fan(0, WEST - Math.PI * 2, NORTH)
    for (let gx = 1; gx < w - 1; gx++) spokes.push({ idx: gx, ox: 0, oz: -1 })
    fan(w - 1, NORTH, EAST)
    for (let gy = 1; gy < h - 1; gy++) spokes.push({ idx: gy * w + w - 1, ox: 1, oz: 0 })
    fan(h * w - 1, EAST, SOUTH)
    for (let gx = w - 2; gx >= 1; gx--) spokes.push({ idx: (h - 1) * w + gx, ox: 0, oz: 1 })
    fan((h - 1) * w, SOUTH, WEST)
    for (let gy = h - 2; gy >= 1; gy--) spokes.push({ idx: gy * w, ox: -1, oz: 0 })
    const ringCount = spokes.length
    const rings = SKIRT_RINGS_M.length
    const total = w * h + ringCount * rings
    const skirtPos = new Float32Array(total * 3)
    const skirtCol = new Float32Array(total * 3)
    const far = new Float32Array(total)
    skirtPos.set(positions)
    skirtCol.set(colors)
    far.set(farness)
    // The edge's heights, averaged along it, for the first few kilometres out:
    // each border vertex's own height carried out shades its strip differently,
    // and on a hilly edge that reads as stripes fanning off the plate.
    const EDGE_SMOOTH = 16
    const edgeHeights = spokes.map((sp) => positions[sp.idx * 3 + 1])
    const smoothEdge = edgeHeights.map((_, j) => {
      let sum = 0
      for (let d = -EDGE_SMOOTH; d <= EDGE_SMOOTH; d++) sum += edgeHeights[(j + d + ringCount) % ringCount]
      return sum / (2 * EDGE_SMOOTH + 1)
    })
    const eastEdgeX = Math.max(positions[(w - 1) * 3], positions[(h * w - 1) * 3])
    const c = new Color()
    spokes.forEach((sp, j) => {
      const x0 = positions[sp.idx * 3]
      const z0 = positions[sp.idx * 3 + 2]
      SKIRT_RINGS_M.forEach((d, ring) => {
        const x = x0 + sp.ox * d
        const z = z0 + sp.oz * d
        const edgeY = MathUtils.lerp(edgeHeights[j], smoothEdge[j], MathUtils.smoothstep(d, 0, 3_000))
        const t = MathUtils.smootherstep(d, 0, BLEND_M)
        const o = (w * h + ring * ringCount + j) * 3
        skirtPos[o] = x
        skirtPos[o + 1] = Math.max(floor, MathUtils.lerp(edgeY, hinterlandHeight(x, z, eastEdgeX), t))
        skirtPos[o + 2] = z
        const cover = hinterlandCover(x, z, eastEdgeX)
        c.copy(HORIZON_COLOR).lerp(DRY_COLOR, cover.dry).lerp(FOREST_COLOR, cover.forest)
        c.lerp(HORIZON_COLOR, 1 - t)
        skirtCol[o] = c.r
        skirtCol[o + 1] = c.g
        skirtCol[o + 2] = c.b
        far[o / 3] = 1
      })
    })

    const index = new Uint32Array((w - 1) * (h - 1) * 6 + ringCount * rings * 6)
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
    // Wound the opposite way round from the grid quads above: the rings walk
    // the border clockwise in x/z, so the grid's own order would face these
    // downward and cull them. A corner's fan shares its inner vertex, so one
    // of each of its quads' triangles is empty, which costs nothing.
    for (let ring = 0; ring < rings; ring++) {
      for (let j = 0; j < ringCount; j++) {
        const j2 = (j + 1) % ringCount
        const inner = ring === 0 ? spokes[j].idx : w * h + (ring - 1) * ringCount + j
        const inner2 = ring === 0 ? spokes[j2].idx : w * h + (ring - 1) * ringCount + j2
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
    geo.setAttribute('aFar', new BufferAttribute(far, 1))
    geo.setIndex(new BufferAttribute(index, 1))
    vertexNormals(geo)
    return geo
  }, [heightfield, projection, corridorGrid])

  const sea = useMemo(() => {
    const [wx, nz] = projection.toScene([heightfield.meta.west, heightfield.meta.north])
    const [ex, sz] = projection.toScene([heightfield.meta.east, heightfield.meta.south])
    // The plane runs from the terrain's east edge out past the far plane west, north and
    // south, so open sea reaches the horizon from any height with no end to it (#269);
    // its pixels east of the coast are the mask's to drop. Anchored at the terrain's east
    // edge: centred, it would paint a band of sea on the skyline behind the Sahyadris.
    const eastEdge = Math.max(wx, ex)
    return { cx: eastEdge - SEA_REACH_M / 2, cz: (nz + sz) / 2, w: SEA_REACH_M, h: SEA_REACH_M * 2 }
  }, [heightfield, projection])

  if (!water || !landOnly) return null
  return (
    <group>
      <mesh geometry={geometry} userData={{ noCast: true }}>
        {/* Smooth-shaded: vertexNormals() above already produces the
            normals, and flatShading discarded them, rendering the STRIDE=2
            grid's ~290 m triangles as hard-edged low-poly facets. */}
        <meshStandardMaterial ref={(m) => void (m && weatherSurface(m, 'ground'))} vertexColors roughness={0.95} onBeforeCompile={landOnly} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[sea.cx, SEA_LEVEL_Y, sea.cz]}>
        <planeGeometry args={[sea.w, sea.h]} />
        <WaterMaterial daylight={daylight} water={water} />
      </mesh>
    </group>
  )
}
