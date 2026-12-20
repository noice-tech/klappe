import type { ComponentChildren, JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'

const DELAY_MS = 400

/** Loading placeholders go in here: they appear after 400 ms, so a fast answer never flashes one. */
export function Delayed({
  children
}: {
  children: ComponentChildren
}): JSX.Element | null {
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const timer = setTimeout(() => setShown(true), DELAY_MS)

    return () => clearTimeout(timer)
  }, [])

  return shown ? <>{children}</> : null
}
