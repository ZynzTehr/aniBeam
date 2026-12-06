// The start of chat's own file, which lib/chat.ts loads as "Chat about it" is pressed, never
// before: the chat scene, and its stylesheet (chat.css), a file of its own too. The stylesheet comes
// in by its address, here, not as Vite brings in a stylesheet a lazy file imports: that would put
// both files' names, and a list Vite reads them from, at the head of the code every visit loads,
// about 95 B more of it (brotli), where the plan's D17 leaves few (privacy.test.ts). So this file
// holds the stylesheet's name, and waits for it, as Vite's own code would.
import sheet from './chat.css?url'
import { ChatScene } from './ChatScene.tsx'

let styling: Promise<unknown> | undefined

/**
 * The chat scene, once its stylesheet has loaded, put in the page's head the first time it is
 * asked for, so that the scene never shows unstyled. A stylesheet that fails to load is taken out
 * again, and fails the load of chat as its code's failure would: asked again, as Try again does,
 * it asks for the file again.
 */
export function scene() {
  styling ??= new Promise((resolve, reject) => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href = sheet
    link.onload = resolve
    link.onerror = () => {
      link.remove()
      styling = undefined
      reject(new Error(`Chat's stylesheet didn't load: ${sheet}`))
    }
    document.head.append(link)
  })
  return styling.then(() => ChatScene)
}
