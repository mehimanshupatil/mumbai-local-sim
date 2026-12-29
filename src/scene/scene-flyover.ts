/** The scene's one Harbour flyover lift (flyover-lift.ts), from the app's network and layout. */
import { network, trackLayout } from '../app-data'
import { flyoverLiftFor, type FlyoverLift } from './flyover-lift'
import { createProjection } from './projection'
import { buildTrainTrack } from './track-geometry'

let cached: FlyoverLift | null = null
export function sceneFlyover(): FlyoverLift {
  return (cached ??= flyoverLiftFor(trackLayout, buildTrainTrack(network, createProjection(network), 0), network.stations))
}
