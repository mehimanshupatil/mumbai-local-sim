import { useState } from 'react'
import { useInterval } from '@mantine/hooks'
import { simClock } from '../scene/sim-clock'

/**
 * The sim clock's time and speed for the header, read a few times a second
 * rather than per frame. Both are polled so console pokes (window.simClock)
 * show up too.
 */
export function useSimClock() {
  const [state, setState] = useState(() => ({ t: simClock.t, speed: simClock.speed }))
  useInterval(() => setState({ t: simClock.t, speed: simClock.speed }), 250, { autoInvoke: true })
  return state
}
