/**
 * What a Rake is made of: coach and cab geometry, and the material that reads
 * the Livery mask atlas. Pure — no sim, no React, no per-frame work. Fleet
 * owns instancing and posing; this owns how a coach looks, so swapping the
 * train visual (CLAUDE.md's promise) means swapping this module.
 *
 * The geometry is built from the same proportions the atlas was baked from
 * (src/scene/livery-atlas.ts), so a window in the texture lands where the
 * window is on the body. Both are in metres there; here they are multiplied
 * up by the scene's exaggeration, the same lie every other visual tells.
 */
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  InstancedBufferAttribute,
  Matrix4,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  Texture,
  TextureLoader,
  type WebGLProgramParametersWithUniforms,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { ServiceType } from '../sim/types'
import { CONTACT_WIRE_Y, COACH_LENGTH_SCENE_M } from './config'
import {
  ATLAS_PATH,
  CHANNEL,
  COACH,
  SIDE_HEIGHT_M,
  sideV,
  uvRect,
  type RegionName,
} from './livery-atlas'
import { NOSE_L } from './rake-geometry'

/** Body width and height in scene units — the exaggerated 3.66 m x 3.9 m body. */
export const BODY_W = 18
export const BODY_H = 18

/**
 * Liveries by Service Type: body and waist band. Decided by Service Type and
 * Stock, never by the Line a Service runs on (CONTEXT.md, Livery).
 *
 * Livery does not vary by Stock here, and that is a finding rather than an
 * omission. WR suburban is worked by several Stocks at once — Siemens 1xxx /
 * 2xxx, Bombardier 5xxx, Medha 6xxx, plus retrofitted ICF — but what separates
 * them is cab front and window detail, not paint: they wear the same WR white
 * and purple. Varying colour off a hash of the Rake id would invent a fleet
 * that isn't out there. What the per-instance seed does vary is the lit
 * windows after dark, which really are different coach to coach.
 */
export const LIVERY: Record<ServiceType, { body: Color; stripe: Color }> = {
  slow: { body: new Color('#efecf1'), stripe: new Color('#6d1ca3') }, // WR white/purple
  ac: { body: new Color('#3a7bd5'), stripe: new Color('#e8eef7') }, // AC local blue
  fast: { body: new Color('#efecf1'), stripe: new Color('#6d1ca3') }, // same stock as slow
  express: { body: new Color('#77302c'), stripe: new Color('#e0b04a') }, // long-distance maroon
}

/**
 * Half-section of a coach body, anticlockwise from the bottom-left corner of
 * the underframe, in fractions of half-width and half-height. An EMU body is
 * not a box: it chamfers in under the solebar and again at the roof
 * shoulder, and that silhouette is most of what makes a rake read as stock
 * rather than a crate.
 *
 * The body stops at the solebar. Below it a real coach is open — bogies and
 * underframe equipment with daylight between them (#41) — so that space is
 * left for the geometry that fills it, not closed with a painted skirt.
 */
const PROFILE: readonly (readonly [number, number])[] = [
  [-0.92, -0.66], // underframe edge
  [-1.0, -0.58], // solebar
  [-1.0, 0.6], // cantrail
  [-0.74, 1.0], // roof shoulder
  [0.74, 1.0],
  [1.0, 0.6],
  [1.0, -0.58],
  [0.92, -0.66],
]

/** Underside of the body in coach-local space. */
export const UNDERFRAME_Y = PROFILE[0][1] * (BODY_H / 2)

/** Floor height as a fraction of the body's full height, up from the skirt. */
const FLOOR_FRAC = COACH.belowFloorM / SIDE_HEIGHT_M

/** Local y (body centred on 0) → height above floor in real metres. */
function heightAboveFloorM(y: number): number {
  return (y / BODY_H + 0.5 - FLOOR_FRAC) * SIDE_HEIGHT_M
}

/** Atlas UV of a point given in region-local (u, v). */
function atlasUv(region: RegionName, u: number, v: number): [number, number] {
  const { offset, scale } = uvRect(region)
  // Region v runs down from the region's top; UV v runs up the atlas.
  return [offset[0] + u * scale[0], offset[1] + (1 - v) * scale[1]]
}

/**
 * Texels that carry no mask at all: the atlas's unused corner. Faces that
 * should show plain Livery — coach ends, which are buried in the coupling —
 * sample here rather than pretending to be a cab face.
 */
const BLANK_UV: [number, number] = [0.995, 0.005]

/** A quad, wound counter-clockwise seen from outside, as two triangles. */
function pushQuad(
  pos: number[],
  uv: number[],
  corners: readonly [number, number, number][],
  uvs: readonly [number, number][],
): void {
  for (const i of [0, 1, 2, 0, 2, 3]) {
    pos.push(...corners[i])
    uv.push(...uvs[i])
  }
}

/**
 * One coach, extruded from PROFILE along z.
 *
 * `taper` shrinks the far (+z) end toward the centreline — 1 for a plain
 * coach, less for the cab end, where the real stock's front rakes in. Side
 * faces take the side region, the roof face the roof region, and the front
 * cap the cab region when there is one (a mid-coach end is blank: it is
 * hidden inside the coupling).
 */
function buildBody({
  lengthZ,
  taper = 1,
  frontRegion,
  uSpan = [0, 1],
}: {
  lengthZ: number
  taper?: number
  frontRegion?: RegionName
  uSpan?: [number, number]
}): BufferGeometry {
  const pos: number[] = []
  const uv: number[] = []
  const halfW = BODY_W / 2
  const halfH = BODY_H / 2
  const z0 = -lengthZ / 2
  const z1 = lengthZ / 2
  const at = (i: number, front: boolean): [number, number, number] => {
    const [fx, fy] = PROFILE[i]
    const k = front ? taper : 1
    return [fx * halfW * k, fy * halfH * (front ? 0.5 + 0.5 * taper : 1), front ? z1 : z0]
  }

  for (let i = 0; i < PROFILE.length; i++) {
    const j = (i + 1) % PROFILE.length
    const a = at(i, false)
    const b = at(j, false)
    const c = at(j, true)
    const d = at(i, true)
    // The roof and the underside are the profile's two flat edges.
    const flat = PROFILE[i][1] === PROFILE[j][1]
    const normalUp = flat && PROFILE[i][1] > 0
    const normalDown = flat && PROFILE[i][1] < 0
    // Along the body: 0 at the far end, 1 at the near one, so a rake's coaches
    // all read the same way round.
    const [u0, u1] = uSpan
    let uvs: [number, number][]
    if (normalUp) {
      // Roof: u along the body, v across it.
      const across = (x: number) => 0.5 + (0.5 * x) / (halfW * 0.74)
      uvs = [
        atlasUv('roof', u0, across(a[0])),
        atlasUv('roof', u0, across(b[0])),
        atlasUv('roof', u1, across(c[0])),
        atlasUv('roof', u1, across(d[0])),
      ]
    } else if (normalDown) {
      uvs = [BLANK_UV, BLANK_UV, BLANK_UV, BLANK_UV] // underframe, never lit
    } else {
      // Sides (and the tuck-ins above and below them): u along the body, v by
      // real height, which is what the atlas was laid out in.
      const v = (y: number) => sideV(heightAboveFloorM(y))
      uvs = [
        atlasUv('side', u0, v(a[1])),
        atlasUv('side', u0, v(b[1])),
        atlasUv('side', u1, v(c[1])),
        atlasUv('side', u1, v(d[1])),
      ]
    }
    pushQuad(pos, uv, [a, b, c, d], uvs)
  }

  // End caps: a fan from the section centre. The front one is the cab face
  // where the geometry has one.
  for (const front of [false, true]) {
    const z = front ? z1 : z0
    const centre: [number, number, number] = [0, 0, z]
    for (let i = 0; i < PROFILE.length; i++) {
      const j = (i + 1) % PROFILE.length
      const a = at(i, front)
      const b = at(j, front)
      const tri = front ? [centre, a, b] : [centre, b, a]
      const faceUv = (p: [number, number, number]): [number, number] =>
        front && frontRegion
          ? atlasUv(frontRegion, 0.5 + p[0] / (BODY_W * taper), sideV(heightAboveFloorM(p[1])))
          : BLANK_UV
      for (const p of tri) {
        pos.push(...p)
        uv.push(...faceUv(p))
      }
    }
  }

  const geo = new BufferGeometry()
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2))
  geo.computeVertexNormals()
  return geo
}

/** A detailed coach: full length, masked on every visible face. */
export function buildCoachGeometry(): BufferGeometry {
  return buildBody({ lengthZ: COACH_LENGTH_SCENE_M })
}

/**
 * The cab end that caps a rake, tapered toward the nose with the driving face
 * masked from the cab region. Its sides take the short end bay of the coach
 * side, so the cab door's droplight lines up with the body's own windows.
 */
export function buildCabGeometry(): BufferGeometry {
  return buildBody({ lengthZ: NOSE_L, taper: 0.62, frontRegion: 'cab', uSpan: [0, 0.1] })
}

/**
 * The far LOD: today's plain box. Beyond a couple of kilometres a coach is a
 * few pixels wide and the masks are below the mip chain anyway — and this is
 * the geometry Fleet's distance-fattening lie reads well on.
 */
export function buildCoachFarGeometry(): BoxGeometry {
  return new BoxGeometry(BODY_W, BODY_H, COACH_LENGTH_SCENE_M)
}

/** Per-instance data the mask material needs beyond instanceColor. */
export const STRIPE_ATTRIBUTE = 'aStripe'
export const SEED_ATTRIBUTE = 'aSeed'
/**
 * Per-instance paint for the cab face: rgb, and how much of it (0 leaves the
 * face in Livery). Mumbai EMUs have worn a yellow front since 2010 "so that
 * the maintenance workers on the tracks can see the train easily"
 * (Wikipedia, Mumbai Suburban Railway); a loco-hauled express does not.
 */
export const FRONT_ATTRIBUTE = 'aFront'
export const EMU_FRONT = new Color('#f2bf1d')
/**
 * Per-instance finish: 0 painted steel (the Siemens stock's white), 1 bare
 * stainless (the AC rake: "a stainless-steel body", IRIMEE "EMU Basics").
 */
export const FINISH_ATTRIBUTE = 'aFinish'

/** Attach the per-instance attributes an instanced mesh of this material needs. */
export function addInstanceAttributes(geometry: BufferGeometry, capacity: number): void {
  geometry.setAttribute(
    STRIPE_ATTRIBUTE,
    new InstancedBufferAttribute(new Float32Array(capacity * 3), 3),
  )
  geometry.setAttribute(SEED_ATTRIBUTE, new InstancedBufferAttribute(new Float32Array(capacity), 1))
  geometry.setAttribute(FRONT_ATTRIBUTE, new InstancedBufferAttribute(new Float32Array(capacity * 4), 4))
  geometry.setAttribute(FINISH_ATTRIBUTE, new InstancedBufferAttribute(new Float32Array(capacity), 1))
}

/** Region rects in UV space, for the shader to tell a cab face or a roof by. */
const CAB_UV = uvRect('cab')
const ROOF_UV = uvRect('roof')

/** GLSL: 1 inside a region's UV rect, 0 outside. */
function inRegion(rect: { offset: [number, number]; scale: [number, number] }): string {
  const [x0, y0] = rect.offset
  const [x1, y1] = [x0 + rect.scale[0], y0 + rect.scale[1]]
  return `(step(${x0.toFixed(5)}, vAtlasUv.x) * step(vAtlasUv.x, ${x1.toFixed(5)})` +
    ` * step(${y0.toFixed(5)}, vAtlasUv.y) * step(vAtlasUv.y, ${y1.toFixed(5)}))`
}

/** Load the baked atlas. Masks are data, not colour: no sRGB decode. */
export function loadAtlas(baseUrl: string): Texture {
  const tex = new TextureLoader().load(`${baseUrl}${ATLAS_PATH}`)
  tex.colorSpace = NoColorSpace
  tex.wrapS = RepeatWrapping
  tex.wrapT = RepeatWrapping
  tex.anisotropy = 4
  return tex
}

/** Uniforms Fleet drives per frame. */
export interface RakeUniforms {
  uAtlas: { value: Texture | null }
  uNight: { value: number }
}

/**
 * Body datums in atlas-side v, for the waist band. The band is not a mask
 * channel — all four are spoken for — so it is drawn from the same heights
 * the atlas was laid out in, which keeps it on the window sill where the
 * real stock carries it.
 */
const BAND_TOP_V = sideV(COACH.windowSillM + 0.08)
const BAND_BOTTOM_V = sideV(COACH.windowSillM - 0.34)

/**
 * meshStandardMaterial patched to combine the atlas masks with the
 * per-instance Livery. The first custom shader here outside WaterMaterial —
 * kept to the four masks and nothing else:
 *
 * - doorway: discarded outright, so the body really is open (the material is
 *   double-sided, so what shows through the hole is the far wall's inside).
 * - window: glass by day, and the emissive mask after dark, varied per
 *   instance so a night rake is not twelve identical glowing bars.
 * - dirt: roof wash and brake dust, darkening toward the grime colour.
 * - panel: seams and the underframe in shadow.
 */
export function buildRakeMaterial(atlas: Texture): {
  material: MeshStandardMaterial
  uniforms: RakeUniforms
} {
  const uniforms: RakeUniforms = { uAtlas: { value: atlas }, uNight: { value: 0 } }
  const material = new MeshStandardMaterial({
    roughness: 0.62,
    metalness: 0.08,
    // A discarded doorway shows the far wall from inside; without this it
    // shows the sky through the train.
    side: DoubleSide,
  })
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uAtlas = uniforms.uAtlas
    shader.uniforms.uNight = uniforms.uNight
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        attribute vec3 ${STRIPE_ATTRIBUTE};
        attribute float ${SEED_ATTRIBUTE};
        attribute vec4 ${FRONT_ATTRIBUTE};
        attribute float ${FINISH_ATTRIBUTE};
        varying vec3 vStripe;
        varying float vSeed;
        varying vec4 vFront;
        varying float vFinish;
        varying vec2 vAtlasUv;
        varying float vSideV;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vStripe = ${STRIPE_ATTRIBUTE};
        vSeed = ${SEED_ATTRIBUTE};
        vFront = ${FRONT_ATTRIBUTE};
        vFinish = ${FINISH_ATTRIBUTE};
        vAtlasUv = uv;
        // Height up the body, in the same 0..1 the atlas side region uses:
        // v 0 at the roof gutter, 1 at the bottom of the skirt.
        vSideV = 0.5 - position.y / ${BODY_H.toFixed(1)};`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        uniform sampler2D uAtlas;
        uniform float uNight;
        varying vec3 vStripe;
        varying float vSeed;
        varying vec4 vFront;
        varying float vFinish;
        varying vec2 vAtlasUv;
        varying float vSideV;`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        vec4 mask = texture2D(uAtlas, vAtlasUv);
        float window = mask.${'rgba'[CHANNEL.WINDOW]};
        float doorway = mask.${'rgba'[CHANNEL.DOORWAY]};
        float dirt = mask.${'rgba'[CHANNEL.DIRT]};
        float panel = mask.${'rgba'[CHANNEL.PANEL]};

        // The doorways are open, always — a Mumbai local runs that way.
        if (doorway > 0.5) discard;

        vec3 body = diffuseColor.rgb;
        #if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
          body *= vColor.rgb; // vColor is vec4 when alpha is in play; .rgb reads both
        #endif
        // Waist band, on the window sill where the real stock carries it.
        float band = smoothstep(${BAND_TOP_V.toFixed(4)} - 0.02, ${BAND_TOP_V.toFixed(4)}, vSideV)
                   * (1.0 - smoothstep(${BAND_BOTTOM_V.toFixed(4)}, ${BAND_BOTTOM_V.toFixed(4)} + 0.02, vSideV));
        vec3 col = mix(body, vStripe, band);
        // The cab face is the only surface that samples the cab region, so
        // that is where the front paint goes — over the band, under the
        // glass and the panel lines.
        float onCab = ${inRegion(CAB_UV)};
        col = mix(col, vFront.rgb, vFront.a * onCab);
        // A Mumbai EMU's roof is not its body colour: grey, and it stays that
        // way — nothing washes it but the monsoon.
        float onRoof = ${inRegion(ROOF_UV)};
        col = mix(col, vec3(0.44, 0.44, 0.42), 0.7 * onRoof);
        // Glass: dark, a little blue-green, with only a trace of the body's
        // colour reflected in it — it read as grey paint at 0.18 (#43).
        col = mix(col, mix(vec3(0.05, 0.07, 0.08), col, 0.08), window);
        // Seams and the underframe, then the grime over everything.
        col = mix(col, col * 0.55, panel * 0.75);
        col = mix(col, vec3(0.19, 0.17, 0.14), dirt * 0.5);
        diffuseColor.rgb = col;`,
      )
      // Surfaces, not one finish everywhere (#43). There is no environment
      // map in this scene, so metalness only darkens: the difference is
      // carried by roughness, which the sun's highlight reads.
      .replace(
        '#include <roughnessmap_fragment>',
        /* glsl */ `#include <roughnessmap_fragment>
        // Painted steel, a little smoother bare stainless; glossy glass; a
        // matte roof; and grime roughens whatever it sits on.
        roughnessFactor = mix(0.48, 0.34, vFinish);
        roughnessFactor = mix(roughnessFactor, 0.88, onRoof);
        roughnessFactor = mix(roughnessFactor, 0.1, window);
        roughnessFactor = mix(roughnessFactor, 0.95, dirt * 0.6);`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        /* glsl */ `#include <metalnessmap_fragment>
        metalnessFactor = mix(0.05, 0.3, vFinish) * (1.0 - window) * (1.0 - 0.6 * onRoof);`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        // Lit windows after dark. Per-instance seed varies both brightness and
        // tint a little, so a night rake is twelve different coaches.
        float lit = 0.55 + 0.45 * fract(vSeed * 43758.5453);
        totalEmissiveRadiance += vec3(1.0, 0.82, 0.55) * window * uNight * 2.4 * lit
          * (1.0 - 0.35 * dirt);`,
      )
  }
  // Recompiles are not free, but this runs once: the key pins the patched
  // program so three does not treat every instance as a new material.
  material.customProgramCacheKey = () => 'rake-masks'
  return { material, uniforms }
}

/**
 * Roof kit — what stands on a coach's roof, by Service Type and by coach.
 *
 * Sourced rather than invented (IRIMEE "EMU Basics"; IRFCA EMU FAQ):
 *
 *   slow / fast  Siemens AC-DC stock. Each three-car unit is a Motor Coach
 *                (pantograph, HT compartment, no cab), a Driving or
 *                Non-Driving Trailer and a plain Trailer, and WR forms them
 *                C B A - C B A - C B A - A B C with B the motor coach. So the
 *                pans are on coaches 2, 5, 8 and 11. Every car carries roof
 *                ventilation units.
 *   ac           AC EMU. Driving Motor Coaches at both ends and two
 *                Non-Driving Motor Coaches back to back mid-rake: pans on 1,
 *                6, 7 and 12. Two 15-ton roof-mounted AC units per coach.
 *   express      Loco-hauled, not an EMU: one pan, on the leading vehicle.
 *
 * Which end of its coach a pan stands at is not in those sources; it is a
 * choice — next to its unit's C coach on Siemens stock, away from the cabs
 * on the AC rake — made so each unit reads the same way round.
 *
 * The coach numbers above are 1-based, as the formation is written; the
 * indices below are 0-based from the leading end. `toward` is which end of
 * that coach the pan stands at: +1 the end facing the front of the rake.
 */
export interface Pantograph {
  coach: number
  toward: 1 | -1
}

export interface RoofKit {
  pantographs: readonly Pantograph[]
  /** Roof-mounted AC package units, ventilators, or bare roof. */
  roofUnit: 'rmpu' | 'ventilator' | null
}

/** Slow and fast Services are worked by the same Siemens stock. */
const SIEMENS_KIT: RoofKit = {
  pantographs: [
    { coach: 1, toward: 1 },
    { coach: 4, toward: 1 },
    { coach: 7, toward: 1 },
    { coach: 10, toward: -1 },
  ],
  roofUnit: 'ventilator',
}

export const ROOF_KIT: Record<ServiceType, RoofKit> = {
  slow: SIEMENS_KIT,
  fast: SIEMENS_KIT,
  ac: {
    pantographs: [
      { coach: 0, toward: -1 },
      { coach: 5, toward: 1 },
      { coach: 6, toward: -1 },
      { coach: 11, toward: 1 },
    ],
    roofUnit: 'rmpu',
  },
  express: { pantographs: [{ coach: 0, toward: 1 }], roofUnit: null },
}

/** Top of the roof in coach-local space: the body is centred on its origin. */
export const ROOF_Y = BODY_H / 2

/**
 * Scene units per real metre, per axis — the same uneven lie the body tells:
 * length is exaggerated 2x, the section ~5x across and ~4.6x up.
 */
const ALONG = COACH_LENGTH_SCENE_M / 21.3
const ACROSS = BODY_W / COACH.bodyWidthM
const UP = BODY_H / SIDE_HEIGHT_M

/**
 * Height of a near coach's centre above the rail. The body's bottom edge
 * stood on the rail until #41, which put the floor ~0.95 m real above it;
 * the real floor is at 1,197 mm (IRIMEE EMU reading material), and the
 * difference is the daylight under the solebar that the bogies show in.
 */
export const BODY_CENTRE_Y = BODY_H / 2 + (1.197 - COACH.belowFloorM) * UP

/** Where a pan stands along its coach, in from the end it stands at. */
export const PANTOGRAPH_INSET = 2.4 * ALONG

function box(w: number, h: number, l: number, x: number, y: number, z: number, tiltX = 0): BufferGeometry {
  const g = new BoxGeometry(w, h, l)
  g.applyMatrix4(new Matrix4().makeRotationX(tiltX))
  g.applyMatrix4(new Matrix4().makeTranslation(x, y, z))
  return g
}

/** A bar from (y0, z0) to (y1, z1) in the coach's vertical plane, centred on x. */
function strut(w: number, t: number, x: number, y0: number, z0: number, y1: number, z1: number) {
  const len = Math.hypot(y1 - y0, z1 - z0)
  return box(w, t, len, x, (y0 + y1) / 2, (z0 + z1) / 2, -Math.atan2(y1 - y0, z1 - z0))
}

function cylinder(r: number, h: number, x: number, y: number, z: number): BufferGeometry {
  const g = new CylinderGeometry(r, r, h, 8)
  g.applyMatrix4(new Matrix4().makeTranslation(x, y, z))
  return g
}

/**
 * A single-arm pantograph, raised, in its own space: origin on the roof at
 * the pan's base, +z toward the end of the coach it stands at, head at the
 * contact wire. Insulators, base frame, lower arm and upper arm meeting at a
 * knee, and the pan head across the top — the parts that make the silhouette.
 *
 * `lowered` folds the arms flat for a rake stabled where no wire is overhead.
 */
export function buildPantographGeometry(lowered = false): BufferGeometry {
  // Head height above the roof when raised: the wire, less where the roof
  // stands (Fleet puts the coach centre BODY_CENTRE_Y above the rail).
  const reach = lowered ? 0.5 * UP : CONTACT_WIRE_Y - BODY_CENTRE_Y - ROOF_Y
  const insulator = 0.35 * UP
  const baseY = insulator
  const hinge = { y: baseY + 0.15 * UP, z: 0.9 * ALONG }
  const knee = { y: baseY + (lowered ? 0.25 : 0.55) * reach, z: lowered ? -1.6 * ALONG : -0.9 * ALONG }
  const head = { y: reach, z: lowered ? 0.6 * ALONG : 0.25 * ALONG }
  const parts = [
    // Four post insulators carrying the base frame clear of the roof.
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].map((sz) => cylinder(0.08 * ACROSS, insulator, sx * 0.45 * ACROSS, insulator / 2, sz * 0.55 * ALONG)),
    ),
    box(1.1 * ACROSS, 0.08 * UP, 1.4 * ALONG, 0, baseY, 0),
    // Lower arm: from the hinge at the base back to the knee, as a pair.
    ...[-1, 1].map((sx) =>
      strut(0.06 * ACROSS, 0.09 * UP, sx * 0.25 * ACROSS, hinge.y, hinge.z, knee.y, knee.z),
    ),
    // Upper arm: from the knee forward and up to the head.
    strut(0.05 * ACROSS, 0.07 * UP, 0, knee.y, knee.z, head.y - 0.1 * UP, head.z),
    // Pan head: the collector bar across the track, with its horns.
    box(1.95 * ACROSS, 0.06 * UP, 0.25 * ALONG, 0, head.y, head.z),
    ...[-1, 1].map((sx) => box(0.1 * ACROSS, 0.12 * UP, 0.2 * ALONG, sx * 1.0 * ACROSS, head.y - 0.06 * UP, head.z)),
  ]
  return mergeGeometries(parts)
}

/**
 * One roof-mounted AC package unit (RMPU): a long low housing with a raised
 * condenser deck, roughly 3 m x 2 m x 0.45 m real.
 */
export function buildAcUnitGeometry(): BufferGeometry {
  const h = 0.32 * UP
  return mergeGeometries([
    box(2.0 * ACROSS, h, 3.0 * ALONG, 0, h / 2, 0),
    box(1.5 * ACROSS, 0.14 * UP, 1.2 * ALONG, 0, h + 0.07 * UP, -0.6 * ALONG),
  ])
}

/** Where each AC unit sits along an AC coach: two, a quarter in from each end. */
export const AC_UNIT_Z = [-0.27, 0.27].map((f) => f * COACH_LENGTH_SCENE_M)

/** A roof ventilation unit on the non-AC stock: small, low, a few per car. */
export function buildVentilatorGeometry(): BufferGeometry {
  const h = 0.2 * UP
  return mergeGeometries([
    box(1.1 * ACROSS, h, 1.2 * ALONG, 0, h / 2, 0),
    box(0.8 * ACROSS, 0.06 * UP, 0.9 * ALONG, 0, h + 0.03 * UP, 0),
  ])
}

/** Ventilators along a non-AC coach, clear of where a pan may stand. */
export const VENTILATOR_Z = [-0.3, -0.1, 0.1, 0.3].map((f) => f * COACH_LENGTH_SCENE_M)

/** Roof kit is painted roof grey; a pan is darker, bare metal and insulators. */
export const ROOF_KIT_COLOR = new Color('#8b9096')
export const PANTOGRAPH_COLOR = new Color('#3d4247')

/* -------------------------------------------------------------------------
 * Running gear (#41)
 * ---------------------------------------------------------------------- */

/** Rail level in coach-local space: Fleet stands the body BODY_CENTRE_Y above it. */
const RAIL_Y = -BODY_CENTRE_Y
/**
 * Where the drawn rails are, either side of a Track's centre: the track
 * texture paints them at 23% and 77% of a 13-unit ribbon (track-texture.ts,
 * Corridor's TRACK_WIDTH_SCENE_M), so a wheel set there runs on them.
 */
const RAIL_HALF_GAUGE = 3.5

/** EMU wheel, 952 mm new (IRIMEE EMU reading material); Bo-Bo, 2,896 mm base. */
const WHEEL_R = (0.952 / 2) * UP
const WHEELBASE = 2.896 * ALONG
/** Bogie centres, ~14.8 m on ICF stock — scaled by the length lie. */
export const BOGIE_Z = [-1, 1].map((s) => s * (14.8 / 2) * ALONG)

function wheel(x: number, z: number): BufferGeometry {
  const g = new CylinderGeometry(WHEEL_R, WHEEL_R, 0.5, 12)
  g.applyMatrix4(new Matrix4().makeRotationZ(Math.PI / 2))
  g.applyMatrix4(new Matrix4().makeTranslation(x, RAIL_Y + WHEEL_R, z))
  return g
}

/**
 * One bogie in its own space, origin at its centre on the coach's axis: four
 * wheels on the rails, two side frames outboard of them over the axle boxes,
 * and the transom tying them together.
 */
export function buildBogieGeometry(): BufferGeometry {
  const axleY = RAIL_Y + WHEEL_R
  const frameX = RAIL_HALF_GAUGE + 1.0
  return mergeGeometries([
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].map((sz) => wheel(sx * RAIL_HALF_GAUGE, (sz * WHEELBASE) / 2)),
    ),
    ...[-1, 1].map((sx) => box(0.7, 0.5 * UP, WHEELBASE + 0.9 * ALONG, sx * frameX, axleY + 0.05 * UP, 0)),
    // Axle boxes, where the frames bear on the axles.
    ...[-1, 1].flatMap((sx) =>
      [-1, 1].map((sz) => box(0.9, 0.3 * UP, 0.35 * ALONG, sx * frameX, axleY, (sz * WHEELBASE) / 2)),
    ),
    box(2 * frameX, 0.35 * UP, 0.5 * ALONG, 0, axleY + 0.1 * UP, 0),
  ])
}

/**
 * Equipment hung under the floor between the bogies. A motor coach carries
 * the main transformer and the traction converters under it ("the main
 * transformer is placed under the coach", IRIMEE "EMU Basics"); a trailer
 * carries far less — batteries and the compressor.
 *
 * The body here stands lower over the rail than the real one does, so the
 * boxes are squatter than real to keep their clearance above the rail.
 */
export function buildUnderframeGeometry(motor: boolean): BufferGeometry {
  const clear = RAIL_Y + 0.25 * UP
  const hang = (w: number, l: number, z: number, x = 0) => {
    const h = UNDERFRAME_Y - clear
    return box(w * ACROSS, h, l * ALONG, x, UNDERFRAME_Y - h / 2, z)
  }
  return mergeGeometries(
    motor
      ? [hang(2.2, 3.2, -1.2), hang(1.6, 1.8, 2.6, -0.2 * ACROSS), hang(1.2, 1.2, 4.6, 0.3 * ACROSS)]
      : [hang(1.4, 1.6, -2.0), hang(1.0, 1.2, 1.6, -0.4 * ACROSS)],
  )
}

/** Bogies and underframe are dark, oily steel. */
export const RUNNING_GEAR_COLOR = new Color('#3e4247')

/** Which coaches of a rake are motor coaches: the ones that carry a pan. */
export function isMotorCoach(kit: RoofKit, coach: number): boolean {
  return kit.pantographs.some((p) => p.coach === coach)
}

/* -------------------------------------------------------------------------
 * Cab lamps (#42)
 * ---------------------------------------------------------------------- */

/**
 * Cab-local position of a feature the atlas paints on the cab face, from its
 * region (u across the face, h in real metres above the floor) — the inverse
 * of the cap's own UV mapping in buildBody, so a lamp lands on its case.
 */
const CAB_TAPER = 0.62
function onCabFace(u: number, h: number): [number, number] {
  return [(u - 0.5) * BODY_W * CAB_TAPER, (h / SIDE_HEIGHT_M - 0.5 + FLOOR_FRAC) * BODY_H]
}

function cabQuad(u0: number, h0: number, u1: number, h1: number): BufferGeometry {
  const [x0, y0] = onCabFace(u0, h0)
  const [x1, y1] = onCabFace(u1, h1)
  // Just proud of the face, so it never fights the cap for depth.
  return box(Math.abs(x1 - x0), Math.abs(y1 - y0), 0.3, (x0 + x1) / 2, (y0 + y1) / 2, NOSE_L / 2 + 0.1)
}

/**
 * Lamps on a cab face, over the cases the atlas paints for them: the two
 * headlights low, the two markers high (lit red at the trailing end), and
 * the LED destination board over the windscreens.
 */
export function buildCabLampGeometry(kind: 'head' | 'tail' | 'board'): BufferGeometry {
  if (kind === 'head') return mergeGeometries([cabQuad(0.17, 0.58, 0.28, 0.82), cabQuad(0.72, 0.58, 0.83, 0.82)])
  if (kind === 'tail') return mergeGeometries([cabQuad(0.1, 2.37, 0.17, 2.53), cabQuad(0.83, 2.37, 0.9, 2.53)])
  return cabQuad(0.3, 2.42, 0.7, 2.56)
}

export const HEADLAMP_COLOR = new Color('#fff3c4')
export const TAIL_LAMP_COLOR = new Color('#ff2a1a')
/** WR's destination boards are amber LED. */
export const BOARD_COLOR = new Color('#ffa21f')
