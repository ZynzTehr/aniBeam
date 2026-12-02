import { useEffect, useState } from 'react'
import { measure } from './fit.ts'

/**
 * The corner readout, for the iPhone check: the visual viewport's height and offset, the card's
 * height, and whether the composer is fully in view, read again each frame. A plain paragraph, not
 * an <output>, which is a live region (role status): it changes as the keyboard comes and goes, and
 * would talk over someone typing with VoiceOver on. It can still be read by moving to it.
 */
export function Readout() {
  const [text, setText] = useState('')
  useEffect(() => {
    let frame = 0
    const read = () => {
      setText(measure())
      frame = requestAnimationFrame(read)
    }
    frame = requestAnimationFrame(read)
    return () => cancelAnimationFrame(frame)
  }, [])
  return (
    <p className="ab-lab-readout" data-lab="readout">
      {text}
    </p>
  )
}
