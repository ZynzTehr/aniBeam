/**
 * The scroll slam: parts of the page that land once, as they scroll into view (DESIGN.md, the
 * native engine chosen from draft #16). Each part carries data-land, which the motion gates in
 * components.css read:
 *   wait  not seen yet: see-through, still in its place and in the Tab order;
 *   go    landing: its slam plays, --k steps of the stagger after the first of those landing with
 *         it;
 *   done  landed, with no animation left, so moving it in the page (React reorders keyed items)
 *         replays nothing;
 *   morph a trending panel the hero's shatter has taken (see features/shatter), which shows it as
 *         its shard comes in with the scroll: left out of the slam, whatever happens to it, until
 *         the shatter hands it back, waiting or done.
 * Under reduced motion, from the device or the site, the gates show every part as it is, still,
 * whatever its data-land says. This file only decides when; CSS does all the moving.
 */
export type Land = 'wait' | 'go' | 'done' | 'morph'

/** How much of a part must show before it lands at once. */
export const LANDING_RATIO = 0.15

/**
 * How long a part must stay in view, short of LANDING_RATIO, with the page at rest, before it
 * lands all the same: so a decade's card peeking in at the row's edge shows, but one scrolled past,
 * or coming into view on a slow scroll, lands as 15% of it shows, not before.
 */
export const LINGER_MS = 200

/**
 * The parts that land: the trending panels, the decade and search cards (their list items, which
 * the row snaps to; the card inside moves), not the empty ones that hold their place; the pull
 * machine; and the section headings, whose sound effect booms (not the intro's).
 */
export const LANDING_PARTS =
  '.ab-grid:not([aria-hidden]) > .ab-panel, .ab-strip-row:not([aria-hidden]) > .ab-strip-item, .ab-machine, .ab-sfx'

/** What happens to a part: found on the page, seen on the screen, focused, its slam played. */
type Happening = 'found' | 'seen' | 'focused' | 'played'

/**
 * How a part stands after something happens to it. A part waits once found, lands once seen and is
 * done once its slam has played; keyboard focus lands it at once, waiting or mid-slam, so focus
 * never meets a part that is see-through or still moving. A part lands once: nothing takes it back.
 * A part the shatter has taken stays the shatter's.
 */
export function landAfter(land: Land | undefined, happening: Happening): Land | undefined {
  if (land === 'morph') return land
  if (happening === 'focused') return 'done'
  if (happening === 'found') return land ?? 'wait'
  if (happening === 'seen') return land === 'wait' ? 'go' : land
  return land === 'go' ? 'done' : land
}

/**
 * The parts an IntersectionObserver's report says land now, in reading order: those waiting with
 * at least LANDING_RATIO of them on screen. Parts that come into view together land one after
 * another, in this order.
 */
export function landingNow(
  entries: Pick<IntersectionObserverEntry, 'target' | 'intersectionRatio'>[],
): HTMLElement[] {
  return entries
    .filter(
      ({ target, intersectionRatio }) =>
        intersectionRatio >= LANDING_RATIO - 0.001 && landOf(target as HTMLElement) === 'wait',
    )
    .map(({ target }) => target as HTMLElement)
    .sort((a, b) => (a.compareDocumentPosition(b) & FOLLOWING ? -1 : 1))
}

/**
 * The waiting parts an IntersectionObserver's report says are in view, but short of landing at
 * once: slivers, which land only if they stay in view for LINGER_MS.
 */
export function slivers(
  entries: Pick<IntersectionObserverEntry, 'target' | 'intersectionRatio' | 'isIntersecting'>[],
): HTMLElement[] {
  return entries
    .filter(
      ({ target, intersectionRatio, isIntersecting }) =>
        isIntersecting &&
        intersectionRatio > 0 &&
        intersectionRatio < LANDING_RATIO - 0.001 &&
        landOf(target as HTMLElement) === 'wait',
    )
    .map(({ target }) => target as HTMLElement)
    .sort((a, b) => (a.compareDocumentPosition(b) & FOLLOWING ? -1 : 1))
}

/**
 * The parts a report says have left the screen: a sliver's wait to land ends. One that only touches
 * its edge counts as gone: the observer calls that intersecting, with nothing of it in view.
 */
export function outOfSight(
  entries: Pick<IntersectionObserverEntry, 'target' | 'isIntersecting' | 'intersectionRatio'>[],
): HTMLElement[] {
  return entries
    .filter(({ isIntersecting, intersectionRatio }) => !isIntersecting || intersectionRatio === 0)
    .map(({ target }) => target as HTMLElement)
}

/**
 * How far down the screen the observer starts: below the header, which stays on screen at every
 * width, rounded up, as its height can run to a fraction of a pixel and the sliver under it would
 * count as in view; at the top while a phone's header is hidden up the screen (`shown` false).
 */
export const coveredBy = (height: number, shown: boolean) => (shown ? Math.ceil(height) : 0)

// Node.DOCUMENT_POSITION_FOLLOWING, without needing a DOM to name it.
const FOLLOWING = 4

const landOf = (part: HTMLElement) => part.dataset.land as Land | undefined

/**
 * Lands the parts `selector` finds, those on the page now and each that arrives later (as titles
 * load, a decade or a search changes), as each scrolls into view. Returns a stop.
 */
export function startLanding(selector: string) {
  const set = (part: HTMLElement, happening: Happening) => {
    const land = landAfter(landOf(part), happening)
    if (land && land !== landOf(part)) part.dataset.land = land
    if (land === 'done') {
      observer.unobserve(part)
      part.style.removeProperty('--k')
    }
    return land
  }
  // Lands a part, --k steps of the stagger after the first of those landing with it.
  const land = (part: HTMLElement, k: number) => {
    clearTimeout(lingering.get(part))
    lingering.delete(part)
    observer.unobserve(part)
    part.style.setProperty('--k', String(k))
    set(part, 'seen')
    // Done once its animations on the page's own clock have finished: at once under reduced
    // motion, which has none. Asking for them brings the part's styles up to date first.
    const playing = part
      .getAnimations({ subtree: true })
      .filter(
        (animation) =>
          animation.timeline === document.timeline &&
          animation.effect?.getComputedTiming().endTime !== Infinity,
      )
      .map((animation) => animation.finished)
    void Promise.allSettled(playing).then(() => set(part, 'played'))
  }
  // Each sliver's timer, until it lands or leaves the screen.
  const lingering = new Map<HTMLElement, ReturnType<typeof setTimeout>>()
  const report = (entries: IntersectionObserverEntry[]) => {
    for (const part of outOfSight(entries)) {
      clearTimeout(lingering.get(part))
      lingering.delete(part)
    }
    landingNow(entries).forEach(land)
    for (const part of slivers(entries)) if (!lingering.has(part)) linger(part)
  }
  // A sliver lands once the page has been still for LINGER_MS: each scroll, of the page or of a
  // row, starts its wait over.
  const linger = (part: HTMLElement) => {
    clearTimeout(lingering.get(part))
    lingering.set(
      part,
      setTimeout(() => {
        lingering.delete(part)
        if (landOf(part) === 'wait') land(part, 0)
      }, LINGER_MS),
    )
  }
  const moved = () => [...lingering.keys()].forEach(linger)
  addEventListener('scroll', moved, { capture: true, passive: true })
  // What is under the sticky header isn't seen, so the screen the observer watches starts below
  // it, or at the top while a phone's header is hidden (data-hide, see lib/sectionNav.ts). Its
  // height can change (a second row with wider text), and a phone's header hides and comes back,
  // so the observer is made again for the new top, watching the parts still waiting.
  const header = document.querySelector<HTMLElement>('.ab-top')
  const covered = () =>
    header ? coveredBy(header.getBoundingClientRect().height, !header.hasAttribute('data-hide')) : 0
  let top = covered()
  const watch = () =>
    new IntersectionObserver(report, {
      rootMargin: `-${top}px 0px 0px 0px`,
      threshold: [0, LANDING_RATIO],
    })
  let observer = watch()
  const rebuild = () => {
    if (covered() === top) return
    top = covered()
    observer.disconnect()
    observer = watch()
    for (const part of document.querySelectorAll<HTMLElement>(selector))
      if (landOf(part) === 'wait') observer.observe(part)
  }
  const headerSize = new ResizeObserver(rebuild)
  if (header) headerSize.observe(header)
  const headerShown = new MutationObserver(rebuild)
  if (header) headerShown.observe(header, { attributes: true, attributeFilter: ['data-hide'] })
  // Waiting parts too, not only new ones: started again (as React's StrictMode does in
  // development), the parts the first start marked would otherwise never be watched.
  const find = () => {
    for (const part of document.querySelectorAll<HTMLElement>(selector))
      if (set(part, 'found') === 'wait') observer.observe(part)
  }
  // A MutationObserver's report comes before the browser draws, so a part that arrives later never
  // shows unmarked (and those there at the start are marked now, before the first frame, see App).
  // A part the shatter hands back waiting is watched afresh: an observer already watching it
  // reports only as it crosses a threshold, so one handed back in view would never land.
  const arrivals = new MutationObserver((records) => {
    let handedBack = false
    for (const { type, target, oldValue } of records)
      if (type === 'attributes' && oldValue === 'morph') {
        observer.unobserve(target as Element)
        handedBack = true
      }
    if (handedBack || records.some(({ type }) => type === 'childList')) find()
  })
  arrivals.observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ['data-land'],
    attributeOldValue: true,
  })
  find()
  // In the capture phase, so the part has landed before anything on the way handles the focus,
  // such as the strip scrolling the focused card into view. A part that takes focus itself while
  // out of the Tab order (tabindex -1), as a section heading does when a link jumps to it, lands as
  // if seen, so its boom plays where the visitor arrives; focus inside a part, from the keyboard,
  // lands it at once.
  const focused = (event: FocusEvent) => {
    const part = (event.target as Element | null)?.closest?.<HTMLElement>('[data-land]')
    if (!part) return
    if (part === event.target && part.getAttribute('tabindex') === '-1') {
      if (landOf(part) === 'wait') land(part, 0)
    } else set(part, 'focused')
  }
  document.addEventListener('focusin', focused, true)
  return () => {
    observer.disconnect()
    headerSize.disconnect()
    headerShown.disconnect()
    arrivals.disconnect()
    document.removeEventListener('focusin', focused, true)
    removeEventListener('scroll', moved, { capture: true })
    lingering.forEach(clearTimeout)
    lingering.clear()
  }
}
