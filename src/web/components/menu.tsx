/**
 * Overflow menu (⋯): an icon button that opens a small list of actions under it, right-aligned.
 * Menu button pattern: the first item gets focus on open, ↑ ↓ Home End move, Esc and Tab close,
 * a click outside closes. Choosing an item puts focus back on the trigger first, so a dialog the
 * item opens returns focus there when it closes.
 */
import type { JSX } from 'preact'
import { useEffect, useId, useRef, useState } from 'preact/hooks'
import { Icon, type IconName } from './icon'
import { IconButton } from './icon-button'
import { floating, focusRingInset } from './ui'

export interface MenuItem {
  label: string
  onSelect: () => void
  icon?: IconName
  tone?: 'default' | 'danger'
  testid?: string
}

export interface MenuButtonProps {
  /** Accessible name and tooltip of the trigger ("More actions"). */
  label: string
  items: readonly MenuItem[]
  testid?: string
  /** Extra classes for the trigger (e.g. `sm:size-9` next to 36px buttons). */
  class?: string
}

export function MenuButton({
  label,
  items,
  testid,
  class: cls
}: MenuButtonProps): JSX.Element {
  const [open, setOpen] = useState(false)
  const id = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const entries = () =>
    Array.from(
      listRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []
    )

  useEffect(() => {
    if (!open) {
      return
    }

    entries()[0]?.focus()

    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false)
      }
    }

    document.addEventListener('pointerdown', onPointerDown)

    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const close = () => {
    setOpen(false)
    triggerRef.current?.focus()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const list = entries()
    const at = list.indexOf(document.activeElement as HTMLElement)

    const move = (i: number) => {
      e.preventDefault()
      list[(i + list.length) % list.length]?.focus()
    }

    switch (e.key) {
      case 'ArrowDown':
        return move(at + 1)
      case 'ArrowUp':
        return move(at - 1)
      case 'Home':
        return move(0)
      case 'End':
        return move(list.length - 1)
      case 'Escape':
        e.preventDefault()

        return close()
      case 'Tab':
        setOpen(false)
    }
  }

  return (
    <div ref={rootRef} class="relative">
      <IconButton
        icon="ellipsis-horizontal"
        label={label}
        buttonRef={triggerRef}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        testid={testid}
        class={cls}
        onClick={() => setOpen((o) => !o)}
      />
      {open && (
        <div
          ref={listRef}
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={onKeyDown}
          class={`${floating} absolute top-full right-0 z-20 mt-1 flex min-w-52 flex-col p-1`}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              data-testid={item.testid}
              onClick={() => {
                close()
                item.onSelect()
              }}
              class={`flex items-center gap-2 rounded-control px-3 py-2 text-left text-base/6 font-medium hover:bg-hover focus-visible:bg-hover sm:py-1.5 sm:text-sm/5 ${focusRingInset} ${
                item.tone === 'danger' ? 'text-danger' : 'text-ink'
              }`}
            >
              {item.icon && (
                <Icon
                  name={item.icon}
                  class={item.tone === 'danger' ? 'fill-danger' : 'fill-muted'}
                />
              )}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
