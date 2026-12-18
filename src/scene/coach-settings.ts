/**
 * How the coaches are drawn, as the visitor set it. Ads are on by default (the real
 * Rakes carry them) and a visitor who hides them finds them hidden next time too.
 */
const STORAGE_KEY = 'mumbai-local-sim:ads'

function storedShowAds(): boolean {
  if (typeof localStorage === 'undefined') return true
  return localStorage.getItem(STORAGE_KEY) !== 'off'
}

const watchers = new Set<() => void>()

export const coachSettings = {
  showAds: storedShowAds(),
  setShowAds(show: boolean) {
    coachSettings.showAds = show
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, show ? 'on' : 'off')
    for (const w of watchers) w()
  },
  watch(fn: () => void): () => void {
    watchers.add(fn)
    return () => {
      watchers.delete(fn)
    }
  },
}
