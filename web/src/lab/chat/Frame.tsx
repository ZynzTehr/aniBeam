import { useEffect, useState } from 'react'
import css from './lab.css?inline'
import { read } from './switches.ts'

/**
 * The width switch's frame: the lab again, at this address, inside a frame as wide as the switch
 * says, as tall as the window, so a phone's width can be tried on a laptop. The lab inside keeps
 * every pick, and sends its address out as it changes (see Lab), so this page shows the same one,
 * and a reload or a link opens the same view. Picking the window's width inside comes back out.
 */
export function Frame() {
  const [width, setWidth] = useState(() => read(new URLSearchParams(location.search)).width)
  // The frame's own address, once: after that the lab inside moves itself.
  const [src] = useState(() => location.href)
  useEffect(() => {
    const heard = (event: MessageEvent) => {
      const search = (event.data as { abLabChat?: unknown } | null)?.abLabChat
      if (event.origin !== location.origin || typeof search !== 'string') return
      const picked = read(new URLSearchParams(search)).width
      if (picked === 'fit') return location.replace(`/${search}`)
      history.replaceState(null, '', `/${search}`)
      setWidth(picked)
    }
    addEventListener('message', heard)
    return () => removeEventListener('message', heard)
  }, [])
  return (
    <div className="ab-lab-framed">
      <style>{css}</style>
      <title>Chat lab · AniBeam</title>
      <p className="ab-lab-frame-bar">
        <b>Chat lab</b> at {width} px wide. Pick the window’s width in Switches to leave the frame.
      </p>
      <main id="main" className="ab-lab-frame-main">
        <iframe
          className="ab-lab-frame"
          title={`The chat lab, ${width} px wide`}
          src={src}
          style={{ width: `${width}px` }}
        />
      </main>
    </div>
  )
}
