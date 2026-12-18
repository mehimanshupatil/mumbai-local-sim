import { useEffect, useState } from 'react'
import { coachSettings } from './scene/coach-settings'

/** Beside the speaker: shows or hides the posters on every coach. */
export function AdsToggle() {
  const [show, setShow] = useState(coachSettings.showAds)
  useEffect(() => coachSettings.watch(() => setShow(coachSettings.showAds)), [])

  return (
    <button
      className={show ? 'speed-btn active' : 'speed-btn'}
      title={show ? 'Hide the ads on the coaches' : 'Show the ads on the coaches'}
      aria-label={show ? 'Hide ads' : 'Show ads'}
      aria-pressed={show}
      onClick={() => coachSettings.setShowAds(!show)}
    >
      Ads
    </button>
  )
}
