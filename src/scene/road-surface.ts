/**
 * The roads' surface (#116): the city's road material, extended to paint each
 * carriageway's markings (lane lines, the centre line, edge lines, zebras) and
 * the black and yellow kerbs, from the `road` attribute city-geometry.ts writes
 * (across, along, half width, what it is: road-kit.ts). Everything fades back to
 * the vertex colour where a line would be under a pixel, so from afar the roads
 * are the flat strips they were.
 */
import { DataTexture, LinearMipmapLinearFilter, MirroredRepeatWrapping, NoColorSpace, RepeatWrapping, TextureLoader, type MeshStandardMaterial, type Texture } from 'three'
import { ROAD_CODE, ROAD_KIT } from './road-kit'

const f = (n: number) => n.toFixed(4)
/** Lines fade out as a pixel grows from this to this, metres. */
const FADE: [number, number] = [0.06, 0.25]
/** How much of the concrete texture's contrast shows. */
const CONCRETE_CONTRAST = 0.85
/** How much darker a slab joint is. */
const JOINT_DARK = 0.45
/** Most lanes a side the shader draws lines between. */
const MAX_LANES = 5

export interface RoadSurfaces {
  concrete: Texture
  paving: Texture
  /** The metres each tile covers. */
  sizes: { concrete: number; paving: number }
}

/** The road kit's surfaces (`pnpm bake:roads`): the concrete mirrored as it repeats, the paving as it is. */
export async function loadRoadSurfaces(base: string): Promise<RoadSurfaces> {
  const r = await fetch(base + 'surfaces.json')
  if (!r.ok) throw new Error(`surfaces.json: ${r.status}`)
  const info = (await r.json()) as { concrete: { size: number }; paving: { size: number } }
  const loader = new TextureLoader()
  const [concrete, paving] = await Promise.all(['concrete.webp', 'paving.webp'].map((n) => loader.loadAsync(base + n)))
  for (const [t, wrap] of [
    [concrete, MirroredRepeatWrapping],
    [paving, RepeatWrapping],
  ] as const) {
    // As the vertex colours are: their values taken as they are.
    t.colorSpace = NoColorSpace
    t.wrapS = t.wrapT = wrap
    t.minFilter = LinearMipmapLinearFilter
    t.anisotropy = 8
    t.needsUpdate = true
  }
  return { concrete, paving, sizes: { concrete: info.concrete.size, paving: info.paving.size } }
}

const white = () => {
  const t = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  t.needsUpdate = true
  return t
}

export function roadSurface(material: MeshStandardMaterial): MeshStandardMaterial & { userData: { setSurfaces: (s: RoadSurfaces) => void } } {
  const concrete = { value: white() as Texture }
  const paving = { value: white() as Texture }
  const sizes = { value: [4, 2.4] }
  const on = { value: 1 }
  /** 1 while the surfaces and markings are drawn (DEV: window.city.roadKit). */
  material.userData.roadKitOn = on
  material.userData.setSurfaces = (s: RoadSurfaces) => {
    concrete.value = s.concrete
    paving.value = s.paving
    sizes.value = [s.sizes.concrete, s.sizes.paving]
  }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uConcrete = concrete
    shader.uniforms.uPaving = paving
    shader.uniforms.uSurfaceSize = sizes
    shader.uniforms.uRoadKitOn = on
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 road;\nvarying vec4 vRoad;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoad = road;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
        varying vec4 vRoad;
        uniform sampler2D uConcrete;
        uniform sampler2D uPaving;
        uniform vec2 uSurfaceSize;
        uniform float uRoadKitOn;
        // A surface's texture over its own mean (its smallest mip), so from afar it is the vertex colour.
        vec3 rSurface(sampler2D t, vec2 uv) {
          return texture2D(t, uv).rgb / max(textureLod(t, vec2(0.5), 12.0).rgb, vec3(0.02));
        }
        // A stripe of width w centred at c, across x, smoothed over a pixel (px).
        float rLine(float x, float c, float w, float px) {
          return 1.0 - smoothstep(w * 0.5 - px * 0.5, w * 0.5 + px * 0.5, abs(x - c));
        }
        // On for the first d of every p along y.
        float rDash(float y, float d, float p, float py) {
          float t = mod(y, p);
          return smoothstep(-py, py, t) * (1.0 - smoothstep(d - py, d + py, t));
        }`,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        {
          float code = uRoadKitOn > 0.5 ? vRoad.w : ${f(ROAD_CODE.none)};
          float x = vRoad.x;
          float y = vRoad.y;
          float hw = vRoad.z;
          float px = max(fwidth(x), 1e-4);
          float py = max(fwidth(y), 1e-4);
          float near = 1.0 - smoothstep(${f(FADE[0])}, ${f(FADE[1])}, max(px, py));
          // The carriageway's concrete, a footpath's pavers, laid along the road.
          if (code > -0.5 || abs(code - (${f(ROAD_CODE.plain)})) < 0.5) {
            diffuseColor.rgb *= mix(vec3(1.0), rSurface(uConcrete, vec2(x, y) / uSurfaceSize.x), ${f(CONCRETE_CONTRAST)});
            // The slabs' sealed joints: across every slab length, and along the road a lane apart from its edge.
            float jw = ${f(ROAD_KIT.joint)};
            float across = mod(y + jw * 0.5, ${f(ROAD_KIT.slab)});
            float joint = 1.0 - smoothstep(jw, jw + py, across);
            float lanes = max(1.0, floor(2.0 * hw / ${f(ROAD_KIT.lane)} + 0.5));
            float lx = mod(x + hw + jw * 0.5, 2.0 * hw / lanes);
            if (abs(x) < hw - 0.1) joint = max(joint, 1.0 - smoothstep(jw, jw + px, lx));
            diffuseColor.rgb *= 1.0 - ${f(JOINT_DARK)} * joint * near;
          }
          else if (abs(code - (${f(ROAD_CODE.paving)})) < 0.5) diffuseColor.rgb *= rSurface(uPaving, vec2(x, y) / uSurfaceSize.y);
          if (near > 0.0 && code > -0.5) {
            float rank = mod(code, 8.0);
            bool oneway = mod(floor(code / 8.0), 2.0) > 0.5;
            bool median = mod(floor(code / 16.0), 2.0) > 0.5;
            bool zebra = code > 31.5;
            float W = ${f(ROAD_KIT.line)};
            float paint = 0.0;
            // Edge lines on the bigger roads.
            if (rank > 2.5) paint = max(rLine(x, hw - 0.35, W, px), rLine(x, -hw + 0.35, W, px));
            if (zebra) {
              float s = mod(x + hw, ${f(2 * ROAD_KIT.zebraStripe)});
              float on = smoothstep(-px, px, s) * (1.0 - smoothstep(${f(ROAD_KIT.zebraStripe)} - px, ${f(ROAD_KIT.zebraStripe)} + px, s));
              paint = max(paint, on * (1.0 - smoothstep(hw - 0.7, hw - 0.6, abs(x))));
            } else {
              float dash = rDash(y, ${f(ROAD_KIT.dash)}, ${f(ROAD_KIT.dashPeriod)}, py);
              if (oneway) {
                float n = floor(2.0 * hw / ${f(ROAD_KIT.lane)});
                for (int k = 1; k < ${MAX_LANES}; k++) {
                  if (float(k) >= n) break;
                  paint = max(paint, rLine(x, -hw + 2.0 * hw * float(k) / n, W, px) * dash);
                }
              } else {
                float inner = median ? ${f(ROAD_KIT.median / 2)} : 0.0;
                if (!median) paint = max(paint, rLine(x, 0.0, W, px) * (rank > 4.5 ? 1.0 : dash));
                float side = hw - inner;
                float n = floor(side / ${f(ROAD_KIT.lane)});
                for (int k = 1; k < ${MAX_LANES}; k++) {
                  if (float(k) >= n) break;
                  float c = inner + side * float(k) / n;
                  paint = max(paint, max(rLine(x, c, W, px), rLine(x, -c, W, px)) * dash);
                }
              }
            }
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.93, 0.9), paint * near);
          } else if (near > 0.0 && abs(code - (${f(ROAD_CODE.painted)})) < 0.5) {
            // Black and yellow, a stone at a time.
            float s = mod(y, 1.2);
            float yellow = smoothstep(-py, py, s) * (1.0 - smoothstep(0.6 - py, 0.6 + py, s));
            vec3 c = mix(vec3(0.07, 0.07, 0.07), vec3(0.85, 0.66, 0.12), yellow);
            diffuseColor.rgb = mix(diffuseColor.rgb, c, near);
          }
        }`,
      )
  }
  material.customProgramCacheKey = () => 'road-surface'
  return material as MeshStandardMaterial & { userData: { setSurfaces: (s: RoadSurfaces) => void } }
}
