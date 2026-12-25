import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import RunRules from './RunRules.jsx'

// Puts the rules of a running town inside the town hall. Returns how to take them out again.
export function mountRules(host, town) {
  const root = createRoot(host)
  root.render(createElement(RunRules, { town }))
  // A panel can be rebuilt while React is drawing, and React does not let go of a root in the middle of that.
  return () => setTimeout(() => root.unmount())
}
