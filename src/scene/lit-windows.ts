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
 * own colour. Where a bay shrinks to a few pixels the wall fades back to its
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
import { LEVEL_M } from './city-geometry'

const BAY_M = 3
/** Share of windows lit, and of shops. */
const LIT = 0.32
const SHOPS_LIT = 0.75
/** A lit window's brightness. */
const GLOW = 0.9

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
}
interface SignsInfo {
  cols: number
  rows: number
  count: number
}

const f = (n: number) => n.toFixed(5)
const blank = () => {
  const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  t.needsUpdate = true
  return t
}

/** The façade kit's atlas and signboards, as the shader takes them. */
export async function loadFacades(base: string): Promise<{ atlas: Texture; signs: Texture; info: AtlasInfo; signsInfo: SignsInfo }> {
  const [info, signsInfo] = await Promise.all(
    ['facades.json', 'signs.json'].map((n) => fetch(base + n).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${n}: ${r.status}`))))),
  )
  const loader = new TextureLoader()
  const [atlas, signs] = await Promise.all([loader.loadAsync(base + 'facades.webp'), loader.loadAsync(base + 'signs.webp')])
  for (const t of [atlas, signs]) {
    // As the vertex colours are: their values taken as they are.
    t.colorSpace = NoColorSpace
    t.minFilter = LinearMipmapLinearFilter
    t.anisotropy = 4
    t.premultiplyAlpha = false
    t.needsUpdate = true
  }
  return { atlas, signs, info, signsInfo }
}

export function litWindows(material: MeshStandardMaterial): MeshStandardMaterial & { userData: { setFacades: (f: Awaited<ReturnType<typeof loadFacades>>) => void } } {
  const night = { value: 0 }
  const atlas = { value: blank() as Texture }
  const signs = { value: blank() as Texture }
  const on = { value: 0 }
  // The atlas's layout, fixed by the bake: written into the shader once it is known.
  let info: AtlasInfo | null = null
  let signsInfo: SignsInfo | null = null
  material.userData.night = night
  /** 1 while the façades are drawn (DEV: window.city.facades turns them off, to measure what they cost). */
  material.userData.facadeOn = on
  material.userData.setFacades = (loaded: Awaited<ReturnType<typeof loadFacades>>) => {
    atlas.value = loaded.atlas
    signs.value = loaded.signs
    info = loaded.info
    signsInfo = loaded.signsInfo
    on.value = 1
    material.needsUpdate = true
  }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night
    shader.uniforms.uFacadeAtlas = atlas
    shader.uniforms.uFacadeSigns = signs
    shader.uniforms.uFacadeOn = on
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 facade;\nvarying vec3 vWinPos;\nvarying vec3 vWinNormal;\nvarying vec4 vFacade;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvWinPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWinNormal = normalize(mat3(modelMatrix) * objectNormal);\nvFacade = facade;',
      )
    const a = info
    const s = signsInfo
    // The façade: only once the atlas is in (the shader is compiled again then).
    const facadeColour =
      a && s
        ? /* glsl */ `
      {
        float famRaw = vFacade.z;
        vec3 nn = normalize(vWinNormal);
        if (uFacadeOn > 0.5 && famRaw > -0.5 && abs(nn.y) < 0.3) {
          fShop = step(7.5, famRaw);
          float fam = famRaw - 8.0 * fShop;
          vec2 g = vFacade.xy;
          vec2 w = fwidth(g);
          fDetail = 1.0 - smoothstep(0.1, 0.25, max(w.x, w.y));
          float top = floor(vFacade.w);
          float seed = fract(vFacade.w);
          vec2 cell = floor(g);
          vec2 fr = fract(g);
          fOn = step(0.0, g.y) * step(cell.y, top - 1.0);
          if (fDetail > 0.0 && fOn > 0.5) {
            float row = fam;
            float col;
            if (cell.y < 0.5 && fShop > 0.5) {
              row = ${a.cols === 8 ? '5.0' : '5.0'};
              col = floor(fHash(vec2(cell.x, seed * 91.0)) * ${a.cols.toFixed(1)});
            } else if (cell.y < 0.5) {
              col = ${a.upper.toFixed(1)} + step(0.6, fHash(vec2(cell.x, seed * 53.0)));
            } else {
              // A pair of bay kinds alternating along the building, now and then another.
              float k = mod(cell.x, 2.0) < 1.0 ? seed : fract(seed * 7.31 + 0.37);
              float other = fHash(cell + seed * 29.0);
              col = floor((other < 0.12 ? fHash(cell + seed * 13.0) : k) * ${a.upper.toFixed(1)});
            }
            vec2 tile = vec2(${f(a.tileW / a.width)}, ${f(a.tileH / a.height)});
            vec2 cellSize = vec2(${f((a.tileW + 2 * a.gutter) / a.width)}, ${f((a.tileH + 2 * a.gutter) / a.height)});
            vec2 gut = vec2(${f(a.gutter / a.width)}, ${f(a.gutter / a.height)});
            vec2 uv = vec2(col * cellSize.x + gut.x + fr.x * tile.x, 1.0 - (row * cellSize.y + gut.y + (1.0 - fr.y) * tile.y));
            vec4 t = textureGrad(uFacadeAtlas, uv, dFdx(g) * vec2(tile.x, -tile.y), dFdy(g) * vec2(tile.x, -tile.y));
            float m = (t.a - ${f(a.maskFloor)}) / ${f(1 - a.maskFloor)};
            float paint = smoothstep(0.75, 0.95, m);
            fGlass = 1.0 - smoothstep(0.1, 0.25, abs(m - 0.5));
            vec3 c = t.rgb * mix(vec3(1.0), diffuseColor.rgb / 0.86, paint);
            // A signboard over the shops, every three bays.
            if (cell.y < 0.5 && fShop > 0.5 && fr.y > ${f(a.signBand[0])} && fr.y < ${f(a.signBand[1])}) {
              float gi = floor(g.x / 3.0);
              float sf = fract(g.x / 3.0);
              float idx = floor(fHash(vec2(gi, seed * 7.0)) * ${s.count.toFixed(1)});
              float sv = (fr.y - ${f(a.signBand[0])}) / ${f(a.signBand[1] - a.signBand[0])};
              vec2 suv = vec2((mod(idx, ${s.cols.toFixed(1)}) + sf) / ${s.cols.toFixed(1)}, 1.0 - (floor(idx / ${s.cols.toFixed(1)}) + 1.0 - sv) / ${s.rows.toFixed(1)});
              vec2 ds = vec2(1.0 / ${(3 * s.cols).toFixed(1)}, -1.0 / ${f((a.signBand[1] - a.signBand[0]) * s.rows)});
              c = textureGrad(uFacadeSigns, suv, dFdx(g) * ds, dFdy(g) * ds).rgb;
              fSign = 1.0;
              fGlass = 0.0;
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, c, fDetail);
          }
        }
      }`
        : ''
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec3 vWinPos;
        varying vec3 vWinNormal;
        varying vec4 vFacade;
        uniform float uNight;
        uniform float uFacadeOn;
        uniform sampler2D uFacadeAtlas;
        uniform sampler2D uFacadeSigns;
        float fHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float fDetail = 0.0;
        float fGlass = 0.0;
        float fShop = 0.0;
        float fSign = 0.0;
        float fOn = 0.0;${facadeColour}`,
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
          float rect;
          if (uFacadeOn > 0.5 && vFacade.z > -0.5) {
            // On the façade's own grid: its glass near, its windows' places far.
            g = vFacade.xy;
            id = vec3(floor(g), fract(vFacade.w) * 97.0);
            vec2 fw = fract(g);
            if (floor(g.y) < 0.5 && vFacade.z > 7.5) share = ${SHOPS_LIT.toFixed(2)};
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
          totalEmissiveRadiance += warm * glow * wall * uNight * ${GLOW.toFixed(2)};
          // The signboards, lit from below.
          totalEmissiveRadiance += diffuseColor.rgb * fSign * fDetail * uNight * 0.5;
        }`,
      )
  }
  material.customProgramCacheKey = () => `lit-windows-${info ? 'facades' : 'plain'}`
  return material as MeshStandardMaterial & { userData: { setFacades: (f: Awaited<ReturnType<typeof loadFacades>>) => void } }
}
