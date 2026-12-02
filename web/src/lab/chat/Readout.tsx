import { useEffect, useState } from 'react'
import { measure } from './fit.ts'

/**
 * The corner readout, for the iPhone check: the visual viewport's height and offset, the card's
 * height, and whether the composer is fully in view, read again each frame. Not a live region: it
 * changes too often to be read out.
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
    <output className="ab-lab-readout" data-lab="readout">
      {text}
    </output>
  )
}
