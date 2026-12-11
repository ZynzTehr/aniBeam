// Minimal safe DOM helpers for /admin: all user text goes strictly through createTextNode /
// textContent — never innerHTML or insertAdjacentHTML.

export type Child = Node | string | number | false | null | undefined

type Props = Record<string, unknown>

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue
      if (key === 'className') {
        el.className = String(value)
      } else if (key.startsWith('on') && typeof value === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), value as EventListener)
      } else if (
        key === 'value' &&
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)
      ) {
        el.value = String(value)
      } else if (
        key === 'disabled' &&
        (el instanceof HTMLButtonElement || el instanceof HTMLInputElement)
      ) {
        el.disabled = Boolean(value)
      } else if (value === true) {
        el.setAttribute(key, '')
      } else {
        el.setAttribute(key, String(value))
      }
    }
  }
  for (const child of children) {
    if (child === undefined || child === null || child === false) continue
    el.appendChild(
      typeof child === 'string' || typeof child === 'number'
        ? document.createTextNode(String(child))
        : child,
    )
  }
  return el
}

export function replace(parent: Element, ...children: Child[]) {
  parent.textContent = ''
  for (const child of children) {
    if (child === undefined || child === null || child === false) continue
    parent.appendChild(
      typeof child === 'string' || typeof child === 'number'
        ? document.createTextNode(String(child))
        : child,
    )
  }
}
