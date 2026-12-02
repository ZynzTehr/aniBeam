// Draft PR 0 only, never merged: the chat lab's own start, which main.tsx imports at ?proto=chat in
// place of drawing the app. The sandbox comes first, before anything reads the list (see
// sandbox.ts).
import './sandbox.ts'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { Lab } from './Lab.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Lab />
  </StrictMode>,
)
