/**
 * Where the layout stops being a desktop layout.
 *
 * One number, in one place, because two things have to agree about it: the
 * stylesheet, which moves the panels, and the components, which decide what is
 * open to begin with. A phone that lands with the line diagram covering half
 * the scene has a responsive stylesheet and an unresponsive app.
 *
 * Keep NARROW_MAX_PX in step with the `narrow` variant in src/ui/theme.css and
 * the `max-width` in styles.css — CSS cannot read a TS constant.
 */
import { useMediaQuery } from '@mantine/hooks'

/** Phones and small tablets in portrait. */
export const NARROW_MAX_PX = 720

const QUERY = `(max-width: ${NARROW_MAX_PX}px)`

export function isNarrowViewport(): boolean {
  return typeof matchMedia !== 'undefined' && matchMedia(QUERY).matches
}

/** Narrow now, and again whenever it changes — a phone rotated into landscape
 * is a different layout, and so is a desktop window dragged narrow. */
export const useIsNarrow = (): boolean => useMediaQuery(QUERY, isNarrowViewport())
