import { useEffect, useRef } from 'react'
import { mountIsland } from './view/mount.js'

// The island draws and listens for itself. React only gives it a place and closes it again.
export default function IslandApp() {
  const host = useRef(null)
  useEffect(() => mountIsland(host.current).dispose, [])
  return <div ref={host} />
}
