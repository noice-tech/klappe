/**
 * Square icon-only button or link: 40px on mobile, 28px from sm, Micro icon at
 * size-4, `aria-label` + `title` from `label`, and a 48px touch span on coarse pointers. Adjacent
 * icon buttons need `gap-2` on mobile so their touch spans don't overlap.
 *
 * Pass `href` to render an <a> (e.g. `file-download` must stay an <a href download>).
 */
import type { ButtonHTMLAttributes, JSX, Ref, TargetedMouseEvent } from 'preact'
import { Icon, type IconName } from './icon'
import { btn, touchTarget } from './ui'

interface Common {
  icon: IconName
  /** Accessible name and tooltip. */
  label: string
  /** Icon color class (default fill-current: muted at rest, ink on hover). */
  iconClass?: string
  /** Extra classes for the button itself. */
  class?: string
  testid?: string
  /** Tone: default muted→ink; "danger" for delete actions. */
  tone?: 'default' | 'danger'
}

type ButtonProps = {
  href?: undefined
  buttonRef?: Ref<HTMLButtonElement>
} & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  | 'icon'
  | 'label'
  | 'class'
  | 'className'
  | 'ref'
  | 'title'
  | 'aria-label'
  | 'href'
>

interface LinkProps {
  href: string
  download?: string | boolean
  target?: string
  rel?: string
  linkRef?: Ref<HTMLAnchorElement>
  onClick?: (e: TargetedMouseEvent<HTMLAnchorElement>) => void
  'aria-describedby'?: string
}

export type IconButtonProps = Common & (ButtonProps | LinkProps)

const dangerTone = 'text-danger hover:text-danger'

export function IconButton(props: IconButtonProps): JSX.Element {
  const {
    icon,
    label,
    iconClass = '',
    class: cls = '',
    testid,
    tone = 'default',
    ...rest
  } = props

  const classes = `${btn.icon} ${tone === 'danger' ? dangerTone : ''} ${cls}`

  const inner = (
    <>
      <span class={touchTarget} aria-hidden="true" />
      <Icon name={icon} class={iconClass} />
    </>
  )

  if (props.href !== undefined) {
    const { linkRef, ...a } = rest as LinkProps

    return (
      <a
        {...a}
        ref={linkRef}
        class={classes}
        aria-label={label}
        title={label}
        data-testid={testid}
      >
        {inner}
      </a>
    )
  }

  const { buttonRef, type = 'button', ...b } = rest as ButtonProps

  return (
    <button
      {...b}
      type={type}
      ref={buttonRef}
      class={classes}
      aria-label={label}
      title={label}
      data-testid={testid}
    >
      {inner}
    </button>
  )
}
