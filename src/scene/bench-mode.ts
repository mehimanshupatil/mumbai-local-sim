/**
 * Whether the page offers the hooks `pnpm bench` drives (`window.benchFrame`,
 * `window.setFocus`): always on the dev server, and in a production build
 * opened with `?bench`, since speed is measured on a production build (the dev
 * server's React runs several times slower and its frames vary far more).
 */
export const benchHooks = import.meta.env.DEV || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('bench'))
