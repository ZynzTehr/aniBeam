import { useEffect, useRef } from 'react'
import { reducedMotion } from '../../lib/motion.ts'
import { sharedLoad } from '../anime/fallback.ts'
import type { Shatter } from './shatter.ts'

// The intro's shatter (see shatter.ts) is a file of its own, so every visit pays only for this
// loader. It loads once the page has loaded, when the browser is next idle, only while the intro
// shows, and never for a visitor who asks for reduced motion (on the device or the site), uses a
// contrast theme, or has pressed Tab: they keep the page as it was, the panels slamming in as they
// show. Should the file fail to load, the page is that page too.

const loadShatter = sharedLoad(() => import('./shatter.ts'))

// Set by the visitor's first Tab: from then on, for the rest of the visit, no shatter.
let keyboard = false
// The shatter running, if any.
let running: Shatter | null = null

// Focus that isn't Tab's, on a panel the shatter holds (a screen reader's swipe, voice control, a
// script, or focus handed back as a title's card closes), ends it as Tab does, every panel whole at
// once: no panel may hold focus see-through. Heard before anything on the page hears the focus.
addEventListener(
  'focusin',
  (event) => {
    if ((event.target as Element).closest?.('[data-land="morph"]')) {
      keyboard = true
      running?.end(true)
    }
  },
  true,
)

/**
 * Runs the shatter while the intro and trending show (`shows`), paused while a title's card
 * covers them (`covered`), and ends it as the intro goes, as a search or My List takes its place.
 */
export function useShatter(shows: boolean, covered: boolean) {
  const coveredNow = useRef(covered)
  useEffect(() => {
    coveredNow.current = covered
    running?.pause(covered)
  }, [covered])
  useEffect(() => {
    if (!shows) return
    let gone = false
    // Tab shows every panel whole, in its place, at once (see Shatter's end).
    const tab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      keyboard = true
      running?.end(true)
    }
    const start = () => {
      if (gone || keyboard || reducedMotion() || !matchMedia('(forced-colors: none)').matches)
        return
      loadShatter().then(
        ({ startShatter }) => {
          // All it does to the page is guarded in its own file (see its safely): should it fail,
          // the page is as it is without it.
          if (!gone && !keyboard) running = startShatter(coveredNow.current)
        },
        () => {},
      )
    }
    // Safari has no requestIdleCallback.
    const idle = () => void (window.requestIdleCallback ?? setTimeout)(start)
    addEventListener('keydown', tab, true)
    if (document.readyState === 'complete') idle()
    else addEventListener('load', idle, { once: true })
    return () => {
      gone = true
      removeEventListener('keydown', tab, true)
      removeEventListener('load', idle)
      running?.end()
      running = null
    }
  }, [shows])
}
