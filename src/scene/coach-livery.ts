/**
 * Our coach's paint, rebuilt in three.js from the texture layers `pnpm bake:coach`
 * writes beside each model (public/models/coach-<type>/), the way the Blender
 * livery material builds it (scripts/coach/coach.py, `livery_material`): body and
 * band from the mask, each door's panels in that door's style, the lettering, each
 * door's signs, then the detail and baked shadowing over all of it.
 *
 * A GLB cannot carry Blender's node logic, and the point of it is that door styles
 * are inputs: each coach's own come from the Rake Plan. Here they are a per-instance
 * attribute, so every coach of a type shares one material and one draw call.
 *
 * Door styles: 0 second class, 1 first, 2 divyangjan, 3 ladies second, 4 ladies first
 * 24 h, 5 second (violet panel), 6 ladies first, 7 senior citizens, 8 luggage.
 */
import { loadBitmapTexture } from './bitmap-texture'
import {
  DoubleSide,
  type Side,
  Color,
  type BufferGeometry,
  InstancedBufferAttribute,
  type Material,
  type Mesh,
  MeshStandardMaterial,
  NearestFilter,
  NoColorSpace,
  type Object3D,
  SRGBColorSpace,
  type Texture,
  FrontSide,
  Vector4,
} from 'three'

/** Per-instance attribute: a coach's door styles, door 1 to 4 from its own south (cab) end. */
export const DOOR_STYLES_ATTRIBUTE = 'aDoorStyles'
/** Per instance: 1 on the cab coach leading its Rake, 0 on every other coach. */
export const LEAD_ATTRIBUTE = 'aLead'

/** Shared by every coach lamp: 0 by day, 1 by night. */
export const LAMP_UNIFORMS = { uNight: { value: 0 } }

/**
 * A lamp lit by where its coach stands: the headlight lenses on the leading cab, the
 * red tail lamps on the trailing one; dark glass and paint everywhere else.
 */
function lampMaterial(name: string, color: string, emissive: string, litWhen: 'lead' | 'rear'): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ color, emissive, roughness: 0.2 })
  // Headlights blaze, well into the bloom by day and more so at night; tail lamps glow.
  const glow = litWhen === 'lead' ? '(2.5 + uNight * 6.0);' : '(0.8 + uNight * 2.2);'
  m.name = name
  m.customProgramCacheKey = () => `coach-lamp:${litWhen}`
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = LAMP_UNIFORMS.uNight
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float ${LEAD_ATTRIBUTE};\nvarying float vLit;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvLit = ${litWhen === 'lead' ? LEAD_ATTRIBUTE : `1.0 - ${LEAD_ATTRIBUTE}`};`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vLit;\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vLit * ${glow}`)
  }
  return m
}

/**
 * The saloon after dark: lit by its own tubes, every surface inside gives back its
 * colour whatever the sun is doing, the tubes themselves burn white, and a distant
 * coach's dark window panes turn the tubes' warm white. Strength is per material and
 * scales with the night; by day nothing changes.
 */
const SALOON_FILL = 0.55
const TUBE_GLOW = 2.5
const PANE_GLOW = 1.1
const GLASS_GLOW = 0.45
const SCREEN_GLOW = 0.9
/**
 * The driver's cab after dark: a dim lamp, warmer and far weaker than the saloon's
 * tubes, so the desk, seat and lining read without washing out the view ahead.
 */
export const CAB_FILL = 0.18
const saloonLit = new Map<string, Map<Material, Material>>()
export function saloonLight(m: Material, fill: 'saloon' | 'cab' = 'saloon'): Material {
  const std = m as MeshStandardMaterial
  if (!std.isMeshStandardMaterial) return m
  let cache = saloonLit.get(fill)
  if (!cache) saloonLit.set(fill, (cache = new Map()))
  let out = cache.get(m)
  if (out) return out
  const c = std.clone()
  const prev = std.onBeforeCompile
  const prevKey = std.customProgramCacheKey.bind(std)
  const pane = std.name === 'far_window'
  // An AC coach's sealed glass is tinted and hides its saloon: it glows dimmer, the LEDs' white.
  const glass = std.name === 'glass'
  // The cab's screens and the speed recorder's readout, lit after dark.
  const screen = std.name === 'cab_screen' ? 'vec3(0.25, 0.5, 0.7)' : std.name === 'cab_readout' ? 'vec3(1.0, 0.62, 0.12)' : null
  const add =
    std.name === 'tube' ? `vec3(${TUBE_GLOW.toFixed(2)})`
    : pane ? `vec3(1.0, 0.86, 0.62) * ${PANE_GLOW.toFixed(2)}`
    : glass ? `vec3(0.9, 0.95, 1.0) * ${GLASS_GLOW.toFixed(2)}`
    : screen ? `${screen} * ${SCREEN_GLOW.toFixed(2)}`
    : fill === 'cab' ? `diffuseColor.rgb * vec3(1.0, 0.9, 0.75) * ${CAB_FILL.toFixed(2)}`
    : `diffuseColor.rgb * ${SALOON_FILL.toFixed(2)}`
  c.customProgramCacheKey = () => `${prevKey()}:saloon:${std.name === 'tube' ? 'tube' : pane ? 'pane' : glass ? 'glass' : screen ? std.name : fill}`
  c.onBeforeCompile = (shader, renderer) => {
    prev.call(std, shader, renderer)
    shader.uniforms.uNight = LAMP_UNIFORMS.uNight
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += ${add} * uNight;`)
    if (glass) {
      // The sealed pane hides the saloon from outside only: its inward face (its normal
      // toward the coach's middle, in the coach's own frame, x across) is left out, so a
      // passenger looks out through it, the outward face culled from behind.
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vInward;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInward = objectNormal.x * transformed.x;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vInward;')
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif (vInward < 0.0) discard;')
    }
  }
  // The door leaves' glass lies flush on the leaf behind it: draw it in front.
  // Front faces only, so the pane's outward face is not seen from inside (Blender exports it two-sided).
  if (glass) Object.assign(c, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, side: FrontSide })
  cache.set(m, (out = c))
  return out
}

/** Where things are in a coach type's atlas (textures.mjs writes it as livery.json). */
export interface LiveryInfo {
  L: number
  W: number
  SIDE_H: number
  ROOF_H: number
  Z0: number
  Z1: number
  /** Heights (m) where the saloon lining changes colour: below the windows, and the ceiling. */
  WIN_LO: number
  CANT: number
  /** Each door's centre, per side, in metres from the side's left edge in the atlas. */
  doorX: number[][]
  /** Sign tiles: TW metres across, door centred, from Z[0] up to Z[1]. */
  signs: { TW: number; Z: [number, number] }
}

export interface CoachTextures {
  info: LiveryInfo
  mask: Texture
  doors: Texture
  areas: Texture
  signs: Texture
  shade: Texture
  ads: Texture
  /** The saloon's sign plates, a 4 x 2 atlas (interior.py's INSIDE_TILES); null for a model baked before it. */
  inside: Texture | null
  /** The saloons' TV screens' ads, a 2 x 2 atlas of slides (textures.mjs); null if none. */
  tv: Texture | null
}

/** Seconds each slide stays on the saloons' TV screens. */
export const TV_SLIDE_S = 8
const TV_TEXTURES = new Set<Texture>()
/** Move every TV screen on to the slide for sim time t (seconds): all screens show the same ad. */
export function showTvSlide(t: number): void {
  const k = Math.floor(t / TV_SLIDE_S) % 4
  for (const tex of TV_TEXTURES) tex.offset.set((k % 2) * 0.5, Math.floor(k / 2) * 0.5)
}

/** The non-AC livery's colours, as in coach.py's NON_AC (sRGB hex). */
export const NON_AC = {
  body: '#ece6d2',
  band: '#5d3b7a',
  lightLettering: '#f4f1ea',
  darkLettering: '#2a2730',
  firstRed: '#c9262e',
  stripeWhite: '#f2efe8',
  disabledYellow: '#e9ad2a',
  ladiesGreen: '#1d4a3b',
  ladiesBlue: '#1f2f72',
}
export type LiveryColours = typeof NON_AC

/**
 * The AC local's colours (#57), read off reference photos of WR's AC rakes:
 * a brushed-steel grey body, a deep blue band along the waist and the cant
 * rail, the lettering in that blue. Drawn per coach (AC_ATTRIBUTE), so one
 * material serves both; the door panels and signs are the same.
 */
export const AC = { body: '#b9bdc3', band: '#2b3d99', darkLettering: '#26327a' }
/** Per instance: 1 draws the coach in the AC colours. */
export const AC_ATTRIBUTE = 'aAc'

/** Load a coach type's texture set, e.g. `${BASE_URL}models/coach-A/`. */
export async function loadCoachTextures(base: string): Promise<CoachTextures> {
  const tex = async (name: string, data: boolean) => {
    const t = await loadBitmapTexture(base + name)
    t.flipY = false // the atlas is top-down, as glTF UVs are
    t.colorSpace = data ? NoColorSpace : SRGBColorSpace
    if (data && name !== 'mask.png') {
      // Id masks: read exactly, never blended into a neighbouring door's id.
      t.magFilter = NearestFilter
      t.minFilter = NearestFilter
      t.generateMipmaps = false
    } else t.anisotropy = 8
    return t
  }
  const [info, mask, doors, areas, signs, shade, ads, inside, tv] = await Promise.all([
    fetch(base + 'livery.json').then((r) => r.json() as Promise<LiveryInfo>),
    tex('mask.png', true),
    tex('doors.png', true),
    tex('areas.png', true),
    tex('signs.png', false),
    tex('shade.jpg', false),
    tex('ads.png', false),
    tex('inside.png', false).catch(() => null),
    tex('tv.png', false).catch(() => null),
  ])
  if (tv) TV_TEXTURES.add(tv)
  return { info, mask, doors, areas, signs, shade, ads, inside, tv }
}

const glsl = (n: number) => (Number.isInteger(n) ? n.toFixed(1) : String(n))

/**
 * GLSL for each door's signs, shared by the livery and the AC coach's wrap, whose ladies'
 * and divyangjan boards are stuck on over it: `withSigns(c)` lays the tile of the door's
 * style (signs.png) over c, by the door's centre. Needs tAreas, tSigns, uDoorX, vAtlas and
 * vDoorStyles declared.
 */
function signsGlsl(info: LiveryInfo): string {
  const H_TEX = 2 * info.SIDE_H + info.ROOF_H
  const ZS = info.Z1 - info.Z0
  return `float doorStyle(float k) {
  return k < 0.5 ? vDoorStyles.x : k < 1.5 ? vDoorStyles.y : k < 2.5 ? vDoorStyles.z : vDoorStyles.w;
}
// A door id mask stores door k as (k + 1) / 4; no door is 0.
float doorId(float g) { return floor(g * 4.0 + 0.5) - 1.0; }
vec3 withSigns(vec3 c) {
  vec4 a = texture2D(tAreas, vAtlas);
  float ka = doorId(a.g);
  float row = vAtlas.y * ${glsl(H_TEX)};
  if (a.r > 0.5 && ka >= 0.0 && row < ${glsl(2 * info.SIDE_H)}) {
    float side = step(${glsl(info.SIDE_H)}, row);
    vec4 dx = side < 0.5 ? uDoorX[0] : uDoorX[1];
    float cx = ka < 0.5 ? dx.x : ka < 1.5 ? dx.y : ka < 2.5 ? dx.z : dx.w;
    float x = vAtlas.x * ${glsl(info.L)};
    float z = ${glsl(info.Z1)} - (row - side * ${glsl(info.SIDE_H)}) / ${glsl(info.SIDE_H)} * ${glsl(ZS)};
    vec2 tuv = vec2((x - cx) / ${glsl(info.signs.TW)} + 0.5, (${glsl(info.signs.Z[1])} - z) / ${glsl(info.signs.Z[1] - info.signs.Z[0])});
    if (all(greaterThanEqual(tuv, vec2(0.0))) && all(lessThanEqual(tuv, vec2(1.0)))) {
      float s = doorStyle(ka);
      vec2 cell = vec2(mod(s, 3.0), floor(s / 3.0 + 1e-3));
      vec4 sign = texture2D(tSigns, (cell + tuv) / 3.0);
      c = mix(c, sign.rgb, sign.a);
    }
  }
  return c;
}`
}

/** The ads: the posters' (or the AC wrap's) image, with each door's signs over it. */
function buildAdsMaterial(t: CoachTextures): MeshStandardMaterial {
  const { info } = t
  const uniforms = {
    tAreas: { value: t.areas },
    tSigns: { value: t.signs },
    uDoorX: { value: info.doorX.map((side) => new Vector4(...[0, 1, 2, 3].map((i) => side[i] ?? -100))) },
  }
  const material = new MeshStandardMaterial({ map: t.ads, alphaTest: 0.5, roughness: 0.6 })
  material.name = 'ads'
  material.customProgramCacheKey = () => `coach-ads:${JSON.stringify([info.L, info.doorX, info.signs])}`
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 ${DOOR_STYLES_ATTRIBUTE};\nvarying vec4 vDoorStyles;\nvarying vec2 vAtlas;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvDoorStyles = ${DOOR_STYLES_ATTRIBUTE};\nvAtlas = uv;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform sampler2D tAreas, tSigns;\nuniform vec4 uDoorX[2];\nvarying vec4 vDoorStyles;\nvarying vec2 vAtlas;\n${signsGlsl(info)}`)
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb = withSigns(diffuseColor.rgb);')
  }
  return material
}

/** The livery: one material for every coach of a type, door styles per instance. */
export function buildLiveryMaterial(t: CoachTextures, colours: LiveryColours = NON_AC): MeshStandardMaterial {
  const { info } = t
  const H_TEX = 2 * info.SIDE_H + info.ROOF_H
  const ZS = info.Z1 - info.Z0
  const doorX = info.doorX.map((side) => new Vector4(...[0, 1, 2, 3].map((i) => side[i] ?? -100)))
  const c = (hex: string) => ({ value: new Color(hex) })
  const uniforms = {
    tMask: { value: t.mask },
    tDoors: { value: t.doors },
    tAreas: { value: t.areas },
    tSigns: { value: t.signs },
    tShade: { value: t.shade },
    uDoorX: { value: doorX },
    uBody: c(colours.body),
    uBand: c(colours.band),
    uLight: c(colours.lightLettering),
    uDark: c(colours.darkLettering),
    uRed: c(colours.firstRed),
    uWhite: c(colours.stripeWhite),
    uYellow: c(colours.disabledYellow),
    uGreen: c(colours.ladiesGreen),
    uBlue: c(colours.ladiesBlue),
    uBodyAc: c(AC.body),
    uBandAc: c(AC.band),
    uDarkAc: c(AC.darkLettering),
  }
  const material = new MeshStandardMaterial({ roughness: 0.5, metalness: 0 })
  material.name = 'livery'
  material.defines = { USE_UV: '' } // three declares the uv attribute only for materials with a map
  // Each type's atlas numbers are baked into the source; three would otherwise share one program.
  material.customProgramCacheKey = () => `coach-livery:${JSON.stringify([info.L, info.doorX, info.signs])}`
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 ${DOOR_STYLES_ATTRIBUTE};
attribute float ${AC_ATTRIBUTE};
varying vec4 vDoorStyles;
varying float vAc;
varying vec2 vAtlas;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vDoorStyles = ${DOOR_STYLES_ATTRIBUTE};
vAc = ${AC_ATTRIBUTE};
vAtlas = uv;`,
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform sampler2D tMask, tDoors, tAreas, tSigns, tShade;
uniform vec4 uDoorX[2];
uniform vec3 uBody, uBand, uLight, uDark, uRed, uWhite, uYellow, uGreen, uBlue, uBodyAc, uBandAc, uDarkAc;
varying vec4 vDoorStyles;
varying float vAc;
varying vec2 vAtlas;
${signsGlsl(info)}
vec3 stripes(vec3 a, vec3 b) {
  // Diagonal stripes in metres along the side, leaning '/', 12 cm a pair (coach.py).
  float um = vAtlas.x * ${glsl(info.L)};
  float vm = (1.0 - vAtlas.y) * ${glsl((ZS * H_TEX) / info.SIDE_H)};
  return mod(um - vm + 10.0, 0.12) > 0.06 ? b : a;
}
vec3 panel(float s) {
  if (s < 1.5) return stripes(uRed, uWhite);
  if (s < 2.5) return uYellow;
  if (s < 3.5) return stripes(uGreen, uWhite);
  if (s < 4.5) return stripes(uRed, uWhite);
  if (s < 5.5) return mix(uBand, uBandAc, vAc);
  if (s < 6.5) return stripes(uBlue, uWhite);
  return mix(uBody, uBodyAc, vAc);
}
vec3 livery() {
  vec3 m = texture2D(tMask, vAtlas).rgb;
  vec3 c = mix(mix(uBody, uBodyAc, vAc), mix(uBand, uBandAc, vAc), m.r);
  // Door panels: the door this pixel belongs to, in that door's style.
  vec3 d = texture2D(tDoors, vAtlas).rgb;
  float k = doorId(d.g);
  if (k >= 0.0) {
    float s = doorStyle(k);
    float upper = step(0.75, d.r);
    float lower = step(0.3, d.r) * (abs(s - 2.0) < 0.5 ? 1.0 : 0.0);
    float region = abs(s - 5.0) < 0.5 ? d.b : max(upper, lower);
    region *= step(0.5, s) * (1.0 - step(6.5, s)); // plain second, senior and luggage: no panel colour
    region *= 1.0 - vAc; // the AC coach has no compartment panels
    c = mix(c, panel(s), region);
  }
  c = mix(c, uLight, m.g);
  c = mix(c, mix(uDark, uDarkAc, vAc), m.b);
  c = withSigns(c);
  return c * texture2D(tShade, vAtlas).rgb;
}`,
      )
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = livery();')
  }
  return material
}

/** Give a coach geometry its per-instance door-styles slot, for `capacity` instances. */
export function addDoorStylesAttribute(geometry: BufferGeometry, capacity: number): InstancedBufferAttribute {
  const styles = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4)
  geometry.setAttribute(DOOR_STYLES_ATTRIBUTE, styles)
  return styles
}

/**
 * A material drawn from the coach's own coordinates, as Blender's procedural ones are
 * (interior.py): `p` is the point in Blender's frame (x across, y along, z up), so the
 * formulas read as they do there. Needs geometry in coach coordinates (coach-model.ts).
 */
function procedural(
  name: string,
  params: { color: string; roughness: number; metalness: number; side?: Side },
  body: string,
  defs = '',
): MeshStandardMaterial {
  const m = new MeshStandardMaterial(params)
  m.name = name
  // three caches programs by onBeforeCompile's source, the same function for every one of these.
  m.customProgramCacheKey = () => `coach-procedural:${name}`
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCoach;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCoach = vec3(position.x, -position.z, position.y);')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vCoach;\n${defs}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n{ vec3 p = vCoach;\n${body}\n}`)
  }
  return m
}

/** Smooth value noise in 0..1 over 3D, for procedural grime. */
const VALUE_NOISE = `
float hash3(vec3 q) { return fract(sin(dot(q, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float valueNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`

/** Each door's centre along the coach, in Blender's y (textures.mjs: the right side's atlas x is y + L / 2). */
function doorYs(info: LiveryInfo): number[] {
  return (info.doorX[0] ?? []).map((x) => x - info.L / 2)
}

/** The coach's own materials, which Blender builds from nodes a GLB cannot carry. */
function interiorMaterials(info: LiveryInfo): Record<string, MeshStandardMaterial> {
  const rgb = (hex: string) => {
    const c = new Color(hex)
    return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`
  }
  return {
    // Beige paint, darker below the windows and lighter on the ceiling; grubby beside each
    // doorway where hands and shoulders rub the walls, most at shoulder height (as interior.py).
    interior: procedural('interior', { color: '#ffffff', roughness: 0.6, metalness: 0 },
      `diffuseColor.rgb = p.z > ${glsl(info.CANT - 0.15)} ? ${rgb('#dcd6c6')} : p.z > ${glsl(info.WIN_LO - 0.05)} ? ${rgb('#d3cbb6')} : ${rgb('#a8a291')};
      float dd = 100.0;
      ${doorYs(info).map((y) => `dd = min(dd, abs(p.y - ${glsl(y)}));`).join(' ')}
      float rub = (1.0 - smoothstep(0.75, 1.4, dd)) * (1.0 - smoothstep(0.7, 1.1, abs(p.z - ${glsl(info.WIN_LO + 0.35)})));
      float n = 0.6 * valueNoise(p * 7.0) + 0.4 * valueNoise(p * 29.0);
      diffuseColor.rgb *= 1.0 - 0.38 * rub * smoothstep(0.3, 0.75, n);`,
      VALUE_NOISE),
    // Chequer plate: raised lenses at +-45 degrees on a 35 mm pitch, grimy and unevenly
    // worn (interior.py's tread_material, its bump drawn here as light on the lenses).
    floor_tread: procedural('floor_tread', { color: '#ffffff', roughness: 0.45, metalness: 0.85 },
      `vec2 q = p.xy / 0.035, f = fract(q) - 0.5;
      float par = 0.5 - 0.5 * cos((floor(q.x) + floor(q.y)) * 3.14159265);
      float a = (f.x + f.y) * 0.707, c = (f.x - f.y) * 0.707;
      float A = mix(a, c, par), B = mix(c, a, par);
      float h = max(1.0 - (A * A / 0.1156 + B * B / 0.0081), 0.0);
      float n = 0.6 * valueNoise(p * 3.0) + 0.4 * valueNoise(p * 11.0);
      diffuseColor.rgb = mix(${rgb('#5d5e5e')}, ${rgb('#a3a5a6')}, n) * (0.82 + 0.35 * h);`,
      VALUE_NOISE),
    // Expanded metal, as on the non-AC windows: silver strands round diamond holes in staggered
    // rows, and where a hole meets the one above it a short flat bond between them (each hole's
    // top and bottom cut flat). Thinner than Blender's mesh, so a window seat sees out through it;
    // the black of it in photos is its shadow side.
    window_mesh: procedural('window_mesh', { color: '#b9b7ae', roughness: 0.4, metalness: 0.35, side: DoubleSide },
      `vec2 q = vec2(p.y / 0.115, p.z / 0.09);
      vec2 a = abs(fract(q) - 0.5), b = abs(fract(q + 0.5) - 0.5);
      float strand = 0.035, bond = 0.12;
      bool holeA = a.x + a.y < 0.5 - strand && a.y < 0.5 - bond;
      bool holeB = b.x + b.y < 0.5 - strand && b.y < 0.5 - bond;
      if (holeA || holeB) discard;
      // Rounder in the middle of a strand than at its edges, as pressed wire catches the light.
      float edge = min(abs(a.x + a.y - 0.5), abs(b.x + b.y - 0.5));
      diffuseColor.rgb *= 0.75 + 0.35 * (1.0 - smoothstep(0.0, strand, edge));`),
    // Stainless sheet punched with rows of 3 mm holes, 16 mm apart.
    // The roof AC unit's galvanised sheet, mottled with grime, as roof.py's noise does it.
    rmpu: procedural('rmpu', { color: '#ffffff', roughness: 0.45, metalness: 0.6 },
      `float n = 0.5 * valueNoise(p * 9.0) + 0.3 * valueNoise(p * 23.0) + 0.2 * valueNoise(p * 61.0);
      diffuseColor.rgb = mix(${rgb('#aeb2b4')}, ${rgb('#c3c7c9')}, smoothstep(0.3, 0.7, n));`,
      VALUE_NOISE),
    bench_perforated: procedural('bench_perforated', { color: '#ffffff', roughness: 0.38, metalness: 0.9 },
      `vec2 h = vec2(fract((p.x + p.y) / 0.016), fract(p.z / 0.016)) - 0.5;
      diffuseColor.rgb = dot(h, h) < 0.035 ? ${rgb('#1e1f1f')} : ${rgb('#a9abaa')};`),
  }
}

/**
 * Put the sim's materials on a loaded coach: the livery shader, the shade texture on
 * the roof and the window grilles (white times shade, as in Blender), the poster
 * image on the ads, and the saloon's procedural ones (lining, window grille, punched
 * bench backs). Other materials are the model's own.
 */
export function dressCoach(root: Object3D, t: CoachTextures, livery: Material): void {
  const swap = simMaterials(t, livery)
  root.traverse((o) => {
    const mesh = o as Mesh
    if (mesh.isMesh) mesh.material = Array.isArray(mesh.material) ? mesh.material.map(swap) : swap(mesh.material)
  })
}

/** The sim's material for each of the model's, by name (see dressCoach). */
export function simMaterials(t: CoachTextures, livery: Material): (m: Material) => Material {

  const shaded = (name: string) => {
    const m = new MeshStandardMaterial({ map: t.shade, roughness: name === 'grille' ? 0.5 : 0.75, metalness: name === 'grille' ? 0.5 : 0 })
    m.name = name
    return m
  }
  const roof = shaded('roof')
  const grille = shaded('grille')
  const ads = buildAdsMaterial(t)
  const inside = interiorMaterials(t.info)
  if (t.inside) {
    const signs = new MeshStandardMaterial({ map: t.inside, alphaTest: 0.5, roughness: 0.6, side: DoubleSide })
    signs.name = 'inside_signs'
    inside.inside_signs = signs
  }
  if (t.tv) {
    // Lit from within: the slide is its own light, day or night (offset moved by showTvSlide).
    const tv = new MeshStandardMaterial({ map: t.tv, emissiveMap: t.tv, emissive: '#ffffff', emissiveIntensity: 0.55, roughness: 0.3 })
    tv.name = 'tv_screen'
    inside.tv_screen = tv
  }
  inside.lens = lampMaterial('lens', '#f4f2ea', '#fff3c4', 'lead')
  inside.tail_lamp = lampMaterial('tail_lamp', '#5a1014', '#ff2a1a', 'rear')
  const tamed = new Map<Material, Material>()
  return (m: Material) => {
    const out =
      m.name === 'livery' ? livery
      : m.name.startsWith('roof_textured') ? roof
      : m.name.startsWith('grille_textured') ? grille
      : m.name === 'ads' ? ads
      : (inside[m.name] ?? m)
    return tameMetal(out, tamed)
  }
}

/**
 * The scene has no environment map for metal to reflect, so a fully metallic surface
 * renders near black. Steel, stainless and the floor plate keep their colour and sheen
 * at metalness 0.3, as the old Rake's kit did.
 */
const MAX_METALNESS = 0.3
function tameMetal(m: Material, cache: Map<Material, Material>): Material {
  const std = m as MeshStandardMaterial
  if (!std.isMeshStandardMaterial || std.metalness <= MAX_METALNESS) return m
  let out = cache.get(m)
  if (!out) {
    const c = std.clone()
    c.metalness = MAX_METALNESS
    c.onBeforeCompile = std.onBeforeCompile
    c.customProgramCacheKey = std.customProgramCacheKey
    cache.set(m, (out = c))
  }
  return out
}
