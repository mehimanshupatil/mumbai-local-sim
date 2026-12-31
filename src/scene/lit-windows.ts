/**
 * The city's building walls in their material's shader: their façades by day
 * (#116) and their lit windows at night (#117).
 *
 * Façades: each wall of a building that wears one (`CityStrip.facade`, from
 * city-geometry.ts) is cut into whole bays and storeys, and each bay drawn from
 * the façade kit's atlas (`pnpm bake:facades`): its family's row, a pair of bay
 * kinds alternating along the building and now and then another, the ground
 * storey its own (or shop fronts, under a made-up signboard every few bays,
 * where the wall faces a road). The atlas's paint is tinted with the building's
 * own colour. The bay has depth, though the wall is flat: the shader marches the
 * view ray into the kit's relief (parallax occlusion), so windows sit back and
 * balconies, grilles and sunshades stand out and shift as the eye moves; lights
 * it by the relief's facing; and darkens it where the relief itself stands
 * between it and the sun. Near only: the march takes fewer steps as a bay
 * shrinks on screen, and where a bay is a few pixels the wall fades back to its
 * plain colour, so the city from afar looks as it did.
 *
 * Night: about a third of the windows lit, by a hash of the bay, its storey and
 * the building, a warm tube light or now and then a cool one; on a façade, its
 * glass, and most of its shops. A wall with no façade is cut into storeys of
 * LEVEL_M and bays of BAY_M along its own facing. Faded in with
 * `userData.night.value` (0 day … 1 night). Where a bay shrinks under a pixel
 * the pattern gives way to its average, so distant walls glow evenly.
 */
import { DataTexture, LinearMipmapLinearFilter, NoColorSpace, type MeshStandardMaterial, type Texture, TextureLoader } from 'three'
import { FACADE_BAY_M, LEVEL_M } from './city-geometry'

const BAY_M = 3
/** Share of windows lit, and of shops. */
const LIT = 0.32
const SHOPS_LIT = 0.75
/** A lit shop front's brightness, against a window's. */
const SHOP_GLOW = 0.5
/** A lit window's brightness. */
const GLOW = 0.9
/** The street lights' glow on a wall facing a road at night, at its foot (`StreetLightMeshes`' pools' colour), */
const STREET_WASH = 1.2
/** …gone by this many storeys up, */
const STREET_WASH_STOREYS = 3
/** …a share of it on a wall facing no road, */
const STREET_WASH_LANE = 0.3
/** …and brightest every this many metres along the wall, as the lamps stand. */
const STREET_LAMP_EVERY_M = 30
/** The wash's strength, shared by every building; `window.streetWash.value = 0` (DEV) turns it off, to compare. */
const STREET_WASH_UNIFORM = { value: STREET_WASH }
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { streetWash: typeof STREET_WASH_UNIFORM }).streetWash = STREET_WASH_UNIFORM
/** Steps of the march into the relief, near and at its farthest, and of the shadow's toward the sun. */
const STEPS_NEAR = 16
const STEPS_FAR = 4
const SHADOW_STEPS = 3
/** The march's step in height, near: a sill's depth. */
const STEP_M = 0.1
/** How dark the relief's own shadow is. */
const SHADOW = 0.45
/** The view ray's slope is held under this, so a grazing look marches no farther than a few metres across. */
const MIN_COS = 0.3
/** The relief at full depth looked at square on, flat from a grazing look (cosines). */
const GRAZE = [0.35, 0.7]
/** …and at full depth near, flat by the time a bay is this small (bays a pixel). */
const DEPTH_FADE = [0.03, 0.1]
/** The march reads the relief this many times coarser than the colour. */
const BLUR = 3

interface AtlasInfo {
  cols: number
  tileW: number
  tileH: number
  gutter: number
  width: number
  height: number
  upper: number
  signBand: [number, number]
  window: [number, number, number, number]
  maskFloor: number
  relief: [number, number]
}
interface SignsInfo {
  cols: number
  rows: number
  count: number
}
export interface Facades {
  atlas: Texture
  relief: Texture
  signs: Texture
  info: AtlasInfo
  signsInfo: SignsInfo
  /** Each tile's highest point out of the wall, metres, row by row: the march starts there. */
  tops: number[]
}

const f = (n: number) => n.toFixed(5)
const blank = () => {
  const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  t.needsUpdate = true
  return t
}

/** The façade kit's atlas, its relief and the signboards, as the shader takes them. */
export async function loadFacades(base: string): Promise<Facades> {
  const [info, signsInfo] = await Promise.all(
    ['facades.json', 'signs.json'].map((n) => fetch(base + n).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${n}: ${r.status}`))))),
  )
  const loader = new TextureLoader()
  const [atlas, relief, signs] = await Promise.all(['facades.webp', 'relief.webp', 'signs.webp'].map((n) => loader.loadAsync(base + n)))
  for (const t of [atlas, relief, signs]) {
    // As the vertex colours are: their values taken as they are.
    t.colorSpace = NoColorSpace
    t.minFilter = LinearMipmapLinearFilter
    t.anisotropy = 4
    t.premultiplyAlpha = false
    t.needsUpdate = true
  }
  return { atlas, relief, signs, info, signsInfo, tops: tileTops(relief.image as CanvasImageSource & { width: number; height: number }, info) }
}

/** Each tile's highest point out of the wall, from the relief's heights (B), row by row. */
function tileTops(image: CanvasImageSource & { width: number; height: number }, a: AtlasInfo): number[] {
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const rows = Math.round(a.height / (a.tileH + 2 * a.gutter))
  if (!ctx) return new Array(rows * a.cols).fill(a.relief[1])
  ctx.drawImage(image, 0, 0)
  const px = ctx.getImageData(0, 0, canvas.width, canvas.height).data
  const tops: number[] = []
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < a.cols; c++) {
      let top = 0
      const x0 = c * (a.tileW + 2 * a.gutter) + a.gutter
      const y0 = r * (a.tileH + 2 * a.gutter) + a.gutter
      for (let y = y0; y < y0 + a.tileH; y++) for (let x = x0; x < x0 + a.tileW; x++) top = Math.max(top, px[(y * canvas.width + x) * 4 + 2])
      tops.push(a.relief[0] + (top / 255) * (a.relief[1] - a.relief[0]) + 0.02)
    }
  return tops
}

/** The façade's GLSL: which tile a point of the wall shows, and where in the atlas. */
function facadeGlsl(a: AtlasInfo, s: SignsInfo) {
  const [r0, r1] = a.relief
  return /* glsl */ `
  uniform sampler2D uFacadeAtlas;
  uniform sampler2D uFacadeRelief;
  uniform float uReliefOn;
  uniform sampler2D uFacadeSigns;
  uniform float uTileTop[${a.cols * Math.round(a.height / (a.tileH + 2 * a.gutter))}];
  // The atlas's uv for a point g (bays, storeys) of a façade; .z 1 where g is on its bays, else 0 (a plain wall); .w the tile's index.
  vec4 fUv(vec2 g, float fam, float shop, float seed, float top) {
    vec2 cell = floor(g);
    if (g.y < 0.0 || cell.y > top - 1.0) return vec4(0.0);
    vec2 fr = fract(g);
    float row = fam;
    float col;
    if (cell.y < 0.5 && shop > 0.5) {
      row = 5.0;
      col = floor(fHash(vec2(cell.x, seed * 91.0)) * ${a.cols.toFixed(1)});
    } else if (cell.y < 0.5) {
      col = ${a.upper.toFixed(1)} + step(0.6, fHash(vec2(cell.x, seed * 53.0)));
    } else {
      // A pair of bay kinds alternating along the building, now and then another.
      float k = mod(cell.x, 2.0) < 1.0 ? seed : fract(seed * 7.31 + 0.37);
      float other = fHash(cell + seed * 29.0);
      col = floor((other < 0.12 ? fHash(cell + seed * 13.0) : k) * ${a.upper.toFixed(1)});
    }
    return vec4(col * ${f((a.tileW + 2 * a.gutter) / a.width)} + ${f(a.gutter / a.width)} + fr.x * ${f(a.tileW / a.width)},
      1.0 - (row * ${f((a.tileH + 2 * a.gutter) / a.height)} + ${f(a.gutter / a.height)} + (1.0 - fr.y) * ${f(a.tileH / a.height)}), 1.0, row * ${a.cols.toFixed(1)} + col);
  }
  // The highest the relief stands out at g, metres (0 on a plain wall).
  float fTop(vec2 g, float fam, float shop, float seed, float top) {
    vec4 uv = fUv(g, fam, shop, seed, top);
    return uv.z > 0.5 ? uTileTop[int(uv.w)] : 0.0;
  }
  const vec2 F_TILE = vec2(${f(a.tileW / a.width)}, ${f(-a.tileH / a.height)});
  // The relief's height out of the wall at g, metres (0 on a plain wall), times k; read a few mips down,
  // so a grille's bars and a washing line, a pixel or two across, are no spikes for the march to miss.
  // At one mip level for the whole march (lod), no anisotropic taps: it is only read for where the ray meets it.
  float fHeight(vec2 g, float fam, float shop, float seed, float top, float lod, float k) {
    // On its own wall: past either end is the next wall round the corner, which the eye cannot see through this one.
    g.x = clamp(g.x, vFacadeWall.x + 0.002, vFacadeWall.y - 0.002);
    vec4 uv = fUv(g, fam, shop, seed, top);
    if (uv.z < 0.5) return 0.0;
    return k * (${f(r0)} + textureLod(uFacadeRelief, uv.xy, lod).b * ${f(r1 - r0)});
  }
  // A signboard over the shops, every three bays: its colour at g, or alpha 0 off it.
  vec4 fSignAt(vec2 g, float shop, float seed, vec2 dx, vec2 dy) {
    vec2 fr = fract(g);
    if (shop < 0.5 || g.y < 0.0 || g.y >= 1.0 || fr.y < ${f(a.signBand[0])} || fr.y > ${f(a.signBand[1])}) return vec4(0.0);
    float gi = floor(g.x / 3.0);
    float sf = fract(g.x / 3.0);
    float idx = floor(fHash(vec2(gi, seed * 7.0)) * ${s.count.toFixed(1)});
    float sv = (fr.y - ${f(a.signBand[0])}) / ${f(a.signBand[1] - a.signBand[0])};
    vec2 suv = vec2((mod(idx, ${s.cols.toFixed(1)}) + sf) / ${s.cols.toFixed(1)}, 1.0 - (floor(idx / ${s.cols.toFixed(1)}) + 1.0 - sv) / ${s.rows.toFixed(1)});
    vec2 ds = vec2(1.0 / ${(3 * s.cols).toFixed(1)}, -1.0 / ${f((a.signBand[1] - a.signBand[0]) * s.rows)});
    return vec4(textureGrad(uFacadeSigns, suv, dx * ds, dy * ds).rgb, 1.0);
  }`
}

/** In color_fragment: the façade's colour where its relief meets the view ray, and the frame its facing is lit in. */
function facadeColour(a: AtlasInfo) {
  const [r0, r1] = a.relief
  return /* glsl */ `
  {
    float famRaw = vFacade.z;
    vec3 nn = normalize(vWinNormal);
    if (uFacadeOn > 0.5 && famRaw > -0.5 && abs(nn.y) < 0.3) {
      fShop = step(7.5, famRaw);
      float fam = famRaw - 8.0 * fShop;
      vec2 g = vFacade.xy;
      vec2 dx = dFdx(g);
      vec2 dy = dFdy(g);
      vec2 w = fwidth(g);
      fDetail = 1.0 - smoothstep(0.1, 0.25, max(w.x, w.y));
      float top = floor(vFacade.w);
      float seed = fract(vFacade.w);
      fOn = step(0.0, g.y) * step(floor(g.y), top - 1.0);
      if (fDetail > 0.0) {
        // The wall's frame in view space: across (u), up (v) and out, from how g runs over the screen.
        fN = normalize(vNormal);
        vec3 p1 = dFdx(-vViewPosition);
        vec3 p2 = dFdy(-vViewPosition);
        vec3 q2 = cross(p2, fN);
        vec3 q1 = cross(fN, p1);
        fT = normalize(q2 * dx.x + q1 * dy.x);
        fB = normalize(q2 * dx.y + q1 * dy.y);
        // March the view ray from the relief's top down through it, a step finer each time it crosses.
        vec3 V = normalize(vViewPosition);
        vec3 vt = vec3(dot(V, fT), dot(V, fB), max(dot(V, fN), ${f(MIN_COS)}));
        // The relief flattens toward a grazing look and with distance, where the march would only shimmer.
        float k = uReliefOn * smoothstep(${f(GRAZE[0])}, ${f(GRAZE[1])}, dot(V, fN)) * (1.0 - smoothstep(${f(DEPTH_FADE[0])}, ${f(DEPTH_FADE[1])}, max(w.x, w.y)));
        vec2 per = vt.xy / vt.z / vec2(${f(FACADE_BAY_M)}, ${f(LEVEL_M)});
        // From the highest the tiles under the ray stand out, a step every STEP_M of height, fewer as the bay shrinks.
        vec2 texel = vec2(${f(a.width)}, ${f(a.height)}) * F_TILE;
        float lod = log2(max(length(dx * texel), length(dy * texel)) * ${BLUR.toFixed(1)});
        float hTop = k * max(fTop(g, fam, fShop, seed, top), fTop(g + per * k * ${f(r1)}, fam, fShop, seed, top));
        float most = floor(mix(${STEPS_FAR.toFixed(1)}, ${STEPS_NEAR.toFixed(1)}, smoothstep(0.0, 1.0, 1.0 - max(w.x, w.y) * 4.0)));
        float steps = clamp(ceil((hTop - k * ${f(r0)}) / (k * ${f(STEP_M)})), 2.0, most);
        float dh = (hTop - k * ${f(r0)}) / steps;
        float h = hTop;
        float hit = k * ${f(r0)};
        if (k < 0.02) { steps = 0.0; hit = 0.0; }
        for (int i = 0; i < ${STEPS_NEAR}; i++) {
          if (float(i) >= steps) break;
          float s = fHeight(g + per * h, fam, fShop, seed, top, lod, k);
          if (s >= h) {
            // Between this step and the last: where the ray and the relief cross, as two lines.
            float sPrev = fHeight(g + per * (h + dh), fam, fShop, seed, top, lod, k);
            float a = (h + dh) - sPrev;
            float b = s - h;
            hit = h + dh * (b / max(a + b, 1e-4));
            break;
          }
          h -= dh;
        }
        fHit = hit;
        fG = g + per * hit;
        fG.x = clamp(fG.x, vFacadeWall.x + 0.002, vFacadeWall.y - 0.002);
        vec4 uv = fUv(fG, fam, fShop, seed, top);
        if (uv.z > 0.5) {
          vec4 t = textureGrad(uFacadeAtlas, uv.xy, dx * F_TILE, dy * F_TILE);
          vec4 r = textureGrad(uFacadeRelief, uv.xy, dx * F_TILE, dy * F_TILE);
          fFacing = vec3(r.rg * 2.0 - 1.0, 0.0);
          fFacing.z = sqrt(max(0.0, 1.0 - dot(fFacing.xy, fFacing.xy)));
          float m = (t.a - ${f(a.maskFloor)}) / ${f(1 - a.maskFloor)};
          float paint = smoothstep(0.75, 0.95, m);
          fGlass = 1.0 - smoothstep(0.1, 0.25, abs(m - 0.5));
          vec3 c = t.rgb * mix(vec3(1.0), diffuseColor.rgb / 0.86, paint);
          vec4 sign = fSignAt(fG, fShop, seed, dx, dy);
          if (sign.a > 0.5) {
            c = sign.rgb;
            fSign = 1.0;
            fGlass = 0.0;
          }
          // Its own shadow: does the relief stand between this point and the sun?
          #if NUM_SUN_LIGHTS > 0 || NUM_DIR_LIGHTS > 0
            #if NUM_SUN_LIGHTS > 0
              vec3 L = sunLights[0].direction; // the sun is three's SunLight (Sun.tsx)
            #else
              vec3 L = directionalLights[0].direction;
            #endif
            vec3 lt = vec3(dot(L, fT), dot(L, fB), dot(L, fN));
            if (lt.z > 0.05) {
              vec2 lper = lt.xy / max(lt.z, 0.2) / vec2(${f(FACADE_BAY_M)}, ${f(LEVEL_M)});
              float shade = 0.0;
              for (int j = 1; j <= ${SHADOW_STEPS}; j++) {
                float up = float(j) * (hTop - hit) / ${SHADOW_STEPS.toFixed(1)};
                if (k < 0.02 || hTop - hit < 0.05) break;
                float s = fHeight(fG + lper * up, fam, fShop, seed, top, lod, k);
                shade = max(shade, smoothstep(0.0, 0.08, s - (hit + up)));
              }
              c *= 1.0 - ${f(SHADOW)} * shade;
            }
          #endif
          diffuseColor.rgb = mix(diffuseColor.rgb, c, fDetail);
        } else {
          fFacing = vec3(0.0, 0.0, 1.0);
        }
      }
    }
  }`
}

export function litWindows(material: MeshStandardMaterial): MeshStandardMaterial & { userData: { setFacades: (f: Facades) => void } } {
  const night = { value: 0 }
  const atlas = { value: blank() as Texture }
  const relief = { value: blank() as Texture }
  const signs = { value: blank() as Texture }
  const on = { value: 0 }
  const reliefOn = { value: 1 }
  const tileTop = { value: [] as number[] }
  // The atlas's layout, fixed by the bake: written into the shader once it is known.
  let facades: Facades | null = null
  material.userData.night = night
  /** 1 while the façades are drawn (DEV: window.city.facades turns them off, to measure what they cost). */
  material.userData.facadeOn = on
  /** 1 while the façades have depth (DEV: window.city.relief). */
  material.userData.reliefOn = reliefOn
  material.userData.setFacades = (loaded: Facades) => {
    atlas.value = loaded.atlas
    relief.value = loaded.relief
    signs.value = loaded.signs
    tileTop.value = loaded.tops
    facades = loaded
    on.value = 1
    material.needsUpdate = true
  }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night
    shader.uniforms.uStreetWash = STREET_WASH_UNIFORM
    shader.uniforms.uFacadeAtlas = atlas
    shader.uniforms.uFacadeRelief = relief
    shader.uniforms.uFacadeSigns = signs
    shader.uniforms.uFacadeOn = on
    shader.uniforms.uReliefOn = reliefOn
    if (facades) shader.uniforms.uTileTop = tileTop
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 facade;\nattribute vec2 facadeWall;\nvarying vec3 vWinPos;\nvarying vec3 vWinNormal;\nvarying vec4 vFacade;\nvarying vec2 vFacadeWall;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvWinPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWinNormal = normalize(mat3(modelMatrix) * objectNormal);\nvFacade = facade;\nvFacadeWall = facadeWall;',
      )
    const fc = facades
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vWinPos;
        varying vec3 vWinNormal;
        varying vec4 vFacade;
        varying vec2 vFacadeWall;
        uniform float uNight;
        uniform float uStreetWash;
        uniform float uFacadeOn;
        float fHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`,
      )
      // After the lights' uniforms, for the sun's direction.
      .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>\n${fc ? facadeGlsl(fc.info, fc.signsInfo) : ''}`)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float fDetail = 0.0;
        float fGlass = 0.0;
        float fShop = 0.0;
        float fSign = 0.0;
        float fOn = 0.0;
        float fHit = 0.0;
        vec2 fG = vFacade.xy;
        vec3 fT = vec3(1.0, 0.0, 0.0);
        vec3 fB = vec3(0.0, 1.0, 0.0);
        vec3 fN = vec3(0.0, 0.0, 1.0);
        vec3 fFacing = vec3(0.0, 0.0, 1.0);${fc ? facadeColour(fc.info) : ''}`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (fDetail > 0.0) normal = normalize(mix(normal, normalize(fT * fFacing.x + fB * fFacing.y + fN * fFacing.z), fDetail));`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        if (uNight > 0.0) {
          vec3 n = normalize(vWinNormal);
          float wall = 1.0 - smoothstep(0.25, 0.4, abs(n.y));
          vec2 g;
          vec3 id;
          float share = ${LIT.toFixed(2)};
          float bright = 1.0;
          float rect;
          if (uFacadeOn > 0.5 && vFacade.z > -0.5) {
            // On the façade's own grid: its glass near, its windows' places far.
            g = vFacade.xy;
            id = vec3(floor(fG), fract(vFacade.w) * 97.0);
            vec2 fw = fract(g);
            // A shop's whole front is lit, so dimmer than a window.
            if (floor(g.y) < 0.5 && vFacade.z > 7.5) { share = ${SHOPS_LIT.toFixed(2)}; bright = ${SHOP_GLOW.toFixed(2)}; }
            rect = step(0.22, fw.x) * step(fw.x, 0.78) * step(0.3, fw.y) * step(fw.y, 0.78);
            rect = mix(rect, fGlass, fDetail) * step(0.0, g.y) * step(floor(g.y), floor(vFacade.w) - 1.0);
          } else {
            vec2 t = normalize(vec2(-n.z, n.x) + 1e-6);
            g = vec2(dot(vWinPos.xz, t) / ${BAY_M.toFixed(1)}, vWinPos.y / ${LEVEL_M.toFixed(2)});
            vec2 fw = fract(g);
            id = vec3(floor(g), floor(atan(n.z, n.x) * 4.0));
            rect = step(0.22, fw.x) * step(fw.x, 0.78) * step(0.3, fw.y) * step(fw.y, 0.78);
          }
          float h = fract(sin(dot(id, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          float win = rect * step(h, share);
          vec2 w = fwidth(g);
          float far = smoothstep(0.25, 0.7, max(w.x, w.y));
          float glow = mix(win, ${(LIT * 0.56 * 0.48).toFixed(4)}, far);
          vec3 warm = mix(vec3(1.0, 0.74, 0.45), vec3(0.78, 0.88, 1.0), step(0.85, fract(h * 7.13)));
          totalEmissiveRadiance += warm * glow * bright * wall * uNight * ${GLOW.toFixed(2)};
          // The signboards, lit from below.
          totalEmissiveRadiance += diffuseColor.rgb * fSign * fDetail * uNight * 0.5;
          // The street lights' glow up the lower storeys of a wall (StreetLightMeshes draws their
          // pools on the road, not the walls): full on a wall facing a road (one with shop fronts),
          // a little on the rest, which face lanes and gaps; brighter under each lamp along it.
          if (uFacadeOn > 0.5 && vFacade.z > -0.5) {
            float fromRoad = vFacade.z > 7.5 ? 1.0 : ${STREET_WASH_LANE.toFixed(2)};
            float up = 1.0 - smoothstep(0.0, ${STREET_WASH_STOREYS.toFixed(1)}, vFacade.y);
            float alongM = vFacade.x * ${f(FACADE_BAY_M)};
            float lamps = 0.55 + 0.45 * cos(6.2832 * alongM / ${STREET_LAMP_EVERY_M.toFixed(1)} + fract(vFacade.w * 13.7) * 6.2832);
            totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.78, 0.5) * fromRoad * up * up * lamps * wall * uNight * uStreetWash;
          }
        }`,
      )
  }
  material.customProgramCacheKey = () => `lit-windows-${facades ? 'facades' : 'plain'}`
  return material as MeshStandardMaterial & { userData: { setFacades: (f: Facades) => void } }
}
