/**
 * The cab's destination displays, set per Service: amber LED dots on black, as
 * textures.mjs draws the default one. The left screen shows the end station in
 * English; the right one the Rake's length, slow or fast, and the end station in
 * Marathi. Every combination the timetable runs is drawn once into one atlas, and
 * each cab coach picks its cell by a per-instance attribute, so every display in the
 * sim is one material and one draw call per side.
 */
import { CanvasTexture, MeshStandardMaterial, SRGBColorSpace } from 'three'
import type { ServiceType } from '../sim/types'

export const DISPLAY_ATTRIBUTE = 'aDisplay'

/** One screen's image, as textures.mjs draws it (512 x 96). */
const DW = 512
const DH = 96
const COLS = 4 // screens across the atlas: two Services a row
const AMBER = '#ffa21f'

const LETTER: Record<ServiceType, string> = { slow: 'S', fast: 'F', ac: 'AC', express: 'E' }

export interface DisplayService {
  /** End station, in English and in Marathi. */
  name: string
  nameMr: string
  cars: number
  serviceType: ServiceType
}

const keyOf = (s: DisplayService) => `${s.name}|${s.cars}|${s.serviceType}`

/** Text in amber dots, as an LED matrix shows it. */
function drawScreen(ctx: CanvasRenderingContext2D, x0: number, y0: number, texts: [string, number, CanvasTextAlign, number, string][]) {
  const screen = document.createElement('canvas')
  screen.width = DW
  screen.height = DH
  const s = screen.getContext('2d')!
  s.fillStyle = AMBER
  s.textBaseline = 'middle'
  for (const [str, x, align, size, family] of texts) {
    s.textAlign = align
    s.font = `${size}px ${family}`
    s.fillText(str, x, DH / 2, align === 'center' ? DW - 20 : DW / 2)
  }
  // Keep the text only where a dot is.
  // One path of every dot, filled once: each fill under destination-in clears what it misses.
  s.globalCompositeOperation = 'destination-in'
  s.beginPath()
  for (let y = 3; y < DH; y += 6)
    for (let x = 3; x < DW; x += 6) {
      s.moveTo(x + 2.2, y)
      s.arc(x, y, 2.2, 0, Math.PI * 2)
    }
  s.fill()
  ctx.fillStyle = '#060504'
  ctx.fillRect(x0, y0, DW, DH)
  ctx.drawImage(screen, x0, y0)
}

export class DisplayAtlas {
  private readonly cells = new Map<string, number>()
  readonly texture: CanvasTexture
  readonly left: MeshStandardMaterial
  readonly right: MeshStandardMaterial

  constructor(services: DisplayService[]) {
    const unique: DisplayService[] = []
    for (const s of services) {
      if (this.cells.has(keyOf(s))) continue
      this.cells.set(keyOf(s), unique.length)
      unique.push(s)
    }
    const rows = Math.max(1, Math.ceil((unique.length * 2) / COLS))
    const canvas = document.createElement('canvas')
    canvas.width = DW * COLS
    canvas.height = DH * rows
    const ctx = canvas.getContext('2d')!
    const sans = 'Helvetica, Arial, sans-serif'
    const deva = '"Kohinoor Devanagari", "Noto Sans Devanagari", "Mangal", sans-serif'
    unique.forEach((s, i) => {
      const at = (cell: number): [number, number] => [(cell % COLS) * DW, Math.floor(cell / COLS) * DH]
      drawScreen(ctx, ...at(i * 2), [[s.name.toUpperCase(), DW / 2, 'center', 66, sans]])
      drawScreen(ctx, ...at(i * 2 + 1), [
        [String(s.cars), 18, 'left', 70, sans],
        [LETTER[s.serviceType], 150, 'center', 70, sans],
        [s.nameMr, DW - 14, 'right', 64, deva],
      ])
    })
    this.texture = new CanvasTexture(canvas)
    this.texture.flipY = false // glTF's UVs: v down the image
    this.texture.colorSpace = SRGBColorSpace
    this.left = this.material('display_left', 0, rows)
    this.right = this.material('display_right', 1, rows)
  }

  /** The cell a Service's displays show; 0, the first Service drawn, if unknown. */
  cellOf(s: DisplayService): number {
    return this.cells.get(keyOf(s)) ?? 0
  }

  private material(name: string, side: 0 | 1, rows: number): MeshStandardMaterial {
    const m = new MeshStandardMaterial({ color: '#050505', emissive: '#ffffff', emissiveMap: this.texture, roughness: 0.3 })
    m.name = name
    m.customProgramCacheKey = () => `coach-display:${side}:${rows}`
    m.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\nattribute float ${DISPLAY_ATTRIBUTE};`)
        .replace(
          '#include <uv_vertex>',
          `#include <uv_vertex>
          {
            float cell = ${DISPLAY_ATTRIBUTE} * 2.0 + ${side}.0;
            vec2 at = vec2(mod(cell, ${COLS}.0), floor(cell / ${COLS}.0));
            vEmissiveMapUv = (at + uv) / vec2(${COLS}.0, ${rows}.0);
          }`,
        )
    }
    return m
  }

  dispose(): void {
    this.texture.dispose()
    this.left.dispose()
    this.right.dispose()
  }
}

