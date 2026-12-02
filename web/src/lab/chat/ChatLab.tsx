// Draft PR 0 only, never merged: the chat lab's own start, which main.tsx imports at ?proto=chat in
// place of drawing the app. The sandbox comes first, before anything reads the list (see
// sandbox.ts). With a width picked (see switches.ts), the page is a frame that wide around the lab.
import './sandbox.ts'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Frame } from './Frame.tsx'
import { Lab } from './Lab.tsx'
import { framed, read } from './switches.ts'

const width = read(new URLSearchParams(location.search)).width

createRoot(document.getElementById('root')!).render(
  <StrictMode>{framed || width === 'fit' ? <Lab /> : <Frame />}</StrictMode>,
)
