/** Section of a settings-like page: h2 + one sentence left, fields right. */
import type { ComponentChildren, JSX } from 'preact'
import { credit, h2 } from './ui'

export function Section({
  id,
  title,
  desc,
  children
}: {
  id: string
  title: string
  desc: string
  children: ComponentChildren
}): JSX.Element {
  return (
    <section
      class="grid gap-6 border-t border-line pt-8 lg:grid-cols-[16rem_minmax(0,1fr)] lg:gap-x-12"
      aria-labelledby={id}
    >
      <div class="flex flex-col gap-1">
        <h2 id={id} class={h2}>
          {title}
        </h2>
        <p class={`${credit} text-pretty`}>{desc}</p>
      </div>
      <div class="flex min-w-0 flex-col gap-6">{children}</div>
    </section>
  )
}
