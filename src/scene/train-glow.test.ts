import { describe, expect, it } from 'vitest'
import { addTrainRun, bindTrainRuns, nearestRuns, runDistance, startTrainRuns, TRAIN_RUNS, TRAIN_UNIFORMS, type TrainRun } from './train-glow'

const run = (ax: number, bx: number, z = 0): TrainRun => ({ ax, az: z, bx, bz: z, y: 0 })

describe('the trains’ lit windows', () => {
  it('measure a point’s distance from a run to its nearest point along it, ends included', () => {
    expect(runDistance(run(0, 80), 40, 3)).toBeCloseTo(3)
    expect(runDistance(run(0, 80), 83, 4)).toBeCloseTo(5)
  })

  it('bind the runs nearest the camera, nearest first, none beyond reach', () => {
    const list = [run(0, 80, 400), run(0, 80, 10), run(0, 80, 900), run(0, 80, -50)]
    expect(nearestRuns(list, 40, 0, 2).map((r) => r.az)).toEqual([10, -50])
    expect(nearestRuns(list, 40, 0, 10).map((r) => r.az)).toEqual([10, -50, 400])
  })

  it('stretch a Rake’s end runs past its end coaches, and not where two runs meet', () => {
    startTrainRuns()
    addTrainRun(0, 0, 60, 0, 1, 10, 0)
    addTrainRun(60, 0, 120, 0, 1, 0, 10)
    bindTrainRuns(60, 0, 1)
    const [a, b] = TRAIN_UNIFORMS.uTrainRun.value
    expect([a.x, a.z, b.x, b.z]).toEqual([-10, 60, 60, 130])
  })

  it('light nothing by day', () => {
    startTrainRuns()
    addTrainRun(0, 0, 60, 0, 1, 10, 10)
    bindTrainRuns(0, 0, 0)
    expect(TRAIN_UNIFORMS.uTrainLight.value).toBe(0)
    expect(TRAIN_UNIFORMS.uTrainY.value.slice(0, TRAIN_RUNS).every((y) => y < -1e4)).toBe(true)
  })
})
