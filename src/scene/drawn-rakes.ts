/**
 * Where every running Rake was drawn this frame, nose and tail by chainage
 * (#120): Fleet writes them, after holding each behind the train ahead, and
 * the signals read them for their aspects. Fleet is mounted before Signals.
 */
import type { DrawnRake } from './signal-aspects'

export const drawnRakes: DrawnRake[] = []
