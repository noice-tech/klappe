/** In-app link: a real <a href> that navigates without reloading (modifier clicks open normally). */
import type { ComponentChildren, JSX, TargetedMouseEvent } from 'preact'
import { navigate } from '../state/router'

export interface LinkProps {
  href: string
  children: ComponentChildren
  class?: string
  title?: string
  'aria-label'?: string
  'aria-current'?: 'page' | undefined
  'data-testid'?: string
}

export function Link({ href, children, ...rest }: LinkProps): JSX.Element {
  const onClick = (e: TargetedMouseEvent<HTMLAnchorElement>) => {
    if (
      e.defaultPrevented ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey
    ) {
      return
    }

    e.preventDefault()
    navigate(href)
  }

  return (
    <a href={href} onClick={onClick} {...rest}>
      {children}
    </a>
  )
}
