/**
 * Post-processing: anti-aliasing, bloom after dark, the part of the day's
 * colour grade (#234) and a vignette.
 *
 * No effect may sample scene depth. The Canvas runs a reversed or a
 * logarithmic depth buffer (depth-buffer.ts) because 124 km of coastal plain
 * viewed from 190 km z-fights sea against low land in a standard buffer, and
 * postprocessing's depth-based effects read the buffer as a standard one.
 *
 * There was a tilt-shift blur for a model-railway look; it blurred the top and
 * bottom of every close view, and the scene is meant to read clearly.
 */
import { Bloom, BrightnessContrast, EffectComposer, HueSaturation, SMAA, Vignette } from '@react-three/postprocessing'
import type { Daylight } from './daylight'

/** Lights drawn unlit by tone mapping (headlights, a lit saloon) sit well
 * above everything else in the frame and are what the threshold catches. */
const BLOOM_THRESHOLD = 0.62
const BLOOM_DAY = 0.35
const BLOOM_NIGHT = 1.25
/** Past this share of night the trains' lights are on, and so the bloom. */
const BLOOM_FROM_NIGHT = 0.03
/**
 * MSAA samples. With a composer the Canvas's own antialias does nothing; at 0
 * on a 1x screen the rails and coach edges shimmered and stair-stepped as the
 * camera moved. A retina screen draws at 2x (Scene's dpr), where a stair-step
 * is too small to see, and 4x MSAA there cost the cab view 9 ms of GPU a frame.
 */
const MSAA_SAMPLES = typeof window !== 'undefined' && window.devicePixelRatio >= 2 ? 0 : 4

export function Effects({ daylight }: { daylight: Daylight }) {
  return (
    <EffectComposer enableNormalPass={false} multisampling={MSAA_SAMPLES}>
      {/* Only after dark: by day there is nothing for it to catch, and its
          dozen passes were the frame's dearest. */}
      {daylight.night > BLOOM_FROM_NIGHT ? (
        <Bloom
          mipmapBlur
          resolutionScale={0.5}
          luminanceThreshold={BLOOM_THRESHOLD}
          luminanceSmoothing={0.25}
          intensity={BLOOM_DAY + (BLOOM_NIGHT - BLOOM_DAY) * daylight.night}
        />
      ) : (
        <></>
      )}
      {/* The part of the day's look (#234): daylight.ts' grade. */}
      <HueSaturation saturation={daylight.grade.saturation} />
      <BrightnessContrast brightness={daylight.grade.brightness} contrast={daylight.grade.contrast} />
      <Vignette offset={0.32} darkness={0.34} />
      {/* With no MSAA (a retina screen), the edges a pixel or two wide (lit windows, a light pool's
          rim, rails, wires) snapped from pixel to pixel as the camera moved, and the screen seemed
          to flicker at middle zoom: SMAA smooths them for a fraction of MSAA's cost. */}
      {MSAA_SAMPLES === 0 ? <SMAA /> : <></>}
    </EffectComposer>
  )
}
