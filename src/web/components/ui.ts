/**
 * Shared Tailwind class recipes. Semantic tokens only — no raw palette colors. Kept as plain
 * string literals so Tailwind's source scan finds them.
 * Compose with template strings: `${btnSm.secondary} max-sm:w-full`.
 */

/* ── Focus ─────────────────────────────────────────────────────────────────────────────── */

/** Focus ring for buttons, links and other non-input controls. */
export const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus'

/** Focus ring for text inputs/selects (inset, no offset: form-controls). */
export const focusRingInset =
  'focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus'

/* ── Buttons: two heights, 36px (md) and 28px (sm), on every breakpoint ──────────────── */

const base =
  'relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-control font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50'

// Tone parts (no size).
const primaryTone =
  'bg-accent text-on-accent hover:bg-[color-mix(in_oklch,var(--color-accent)_88%,black)]'

const secondaryTone =
  'bg-surface text-ink ring-1 ring-inset ring-line-strong hover:bg-hover dark:bg-transparent'

const ghostTone = 'text-muted hover:bg-hover hover:text-ink'
const dangerGhostTone = 'text-danger hover:bg-hover'

const dangerTone =
  'bg-danger-solid text-white hover:bg-[color-mix(in_oklch,var(--color-danger-solid)_88%,black)]'

/** 36px. Text-only buttons. */
export const btn = {
  primary: `${base} px-3 py-1.5 text-base/6 sm:py-2 sm:text-sm/5 ${primaryTone}`,
  secondary: `${base} px-3 py-1.5 text-base/6 sm:py-2 sm:text-sm/5 ${secondaryTone}`,
  ghost: `${base} px-3 py-1.5 text-base/6 sm:py-2 sm:text-sm/5 ${ghostTone}`,
  dangerGhost: `${base} px-3 py-1.5 text-base/6 sm:py-2 sm:text-sm/5 ${dangerGhostTone}`,
  /** Filled red: ONLY the confirm button of a delete dialog. */
  danger: `${base} px-3 py-1.5 text-base/6 sm:py-2 sm:text-sm/5 ${dangerTone}`,
  /** Square icon button: 40px on mobile, 28px from sm. Prefer the <IconButton> component (adds the touch span). */
  icon: `${base} size-10 sm:size-7 text-muted hover:bg-hover hover:text-ink`,
  /** @deprecated Use `btnSm.secondary`. Kept so old call sites compile. */
  small: `${base} px-2 py-0.5 text-base/6 sm:py-1 sm:text-sm/5 ${secondaryTone}`
} as const

/** 36px with a leading <Icon> (asymmetric padding: icon side = vertical padding). */
export const btnLead = {
  primary: `${base} py-1.5 pr-3 pl-2 text-base/6 sm:py-2 sm:text-sm/5 ${primaryTone}`,
  secondary: `${base} py-1.5 pr-3 pl-2 text-base/6 sm:py-2 sm:text-sm/5 ${secondaryTone}`,
  ghost: `${base} py-1.5 pr-3 pl-2 text-base/6 sm:py-2 sm:text-sm/5 ${ghostTone}`,
  dangerGhost: `${base} py-1.5 pr-3 pl-2 text-base/6 sm:py-2 sm:text-sm/5 ${dangerGhostTone}`
} as const

/** 28px: inline row and form actions (Copy link in rows, Discard, Upload logo, Extend…, Pause). */
export const btnSm = {
  primary: `${base} px-2 py-0.5 text-base/6 sm:py-1 sm:text-sm/5 ${primaryTone}`,
  secondary: `${base} px-2 py-0.5 text-base/6 sm:py-1 sm:text-sm/5 ${secondaryTone}`,
  ghost: `${base} px-2 py-0.5 text-base/6 sm:py-1 sm:text-sm/5 ${ghostTone}`,
  dangerGhost: `${base} px-2 py-0.5 text-base/6 sm:py-1 sm:text-sm/5 ${dangerGhostTone}`
} as const

/** 28px with a leading <Icon>. */
export const btnSmLead = {
  primary: `${base} py-0.5 pr-2 pl-1.5 text-base/6 sm:py-1 sm:text-sm/5 ${primaryTone}`,
  secondary: `${base} py-0.5 pr-2 pl-1.5 text-base/6 sm:py-1 sm:text-sm/5 ${secondaryTone}`,
  ghost: `${base} py-0.5 pr-2 pl-1.5 text-base/6 sm:py-1 sm:text-sm/5 ${ghostTone}`,
  dangerGhost: `${base} py-0.5 pr-2 pl-1.5 text-base/6 sm:py-1 sm:text-sm/5 ${dangerGhostTone}`
} as const

/** 48×48 touch target for small/icon buttons: a direct child `<span class={touchTarget} aria-hidden="true" />`. */
export const touchTarget =
  'absolute top-1/2 left-1/2 size-[max(100%,3rem)] -translate-1/2 pointer-fine:hidden'

/* ── Form controls ─────────────────────────────────────────────────────────────────────── */

const inputBase =
  'w-full rounded-control bg-surface px-3 py-1.5 text-base/6 sm:text-sm/6 text-ink ring-1 ring-inset ring-line-strong placeholder:text-muted focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus aria-invalid:ring-danger disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white/5'

export const field = {
  /** Wrapper: label above, control, helper/error below. */
  group: 'flex flex-col gap-2',
  label: 'text-base/6 sm:text-sm/6 font-medium text-ink',
  /** 36px text/date input. */
  input: `block ${inputBase}`,
  /** Monospace variant (hex color, read-only link). */
  inputMono: `block ${inputBase} font-mono`,
  /** Raw <select> classes; prefer the <Select> component (adds the chevron grid). */
  select: `col-span-full row-start-1 appearance-none pr-8 ${inputBase}`,
  /** Helper under a control: a full sentence with a period. */
  hint: 'text-base/6 sm:text-sm/6 text-muted text-pretty',
  /** Error under a control (pair with <Icon name="exclamation-triangle" class="fill-danger" />). */
  error: 'flex items-start gap-1.5 text-base/6 sm:text-sm/6 text-danger'
} as const

/* ── Type roles ────────────────────────────────────────────────────────────────────────── */

/** Mono uppercase eyebrow above a page title (the film "slate"). Typed in sentence case; CSS uppercases. */
export const slate =
  'font-mono text-sm/5 sm:text-xs/5 uppercase tracking-wide text-muted'

/** Share folder h1. */
export const titleShare =
  'font-display text-3xl sm:text-4xl font-semibold tracking-tight text-balance text-ink max-w-[35ch] [overflow-wrap:anywhere]'

/** Page h1 (dashboard, settings, login, landing, status). */
export const titlePage =
  'text-2xl font-semibold tracking-tight text-balance text-ink'

/** Section h2. */
export const h2 = 'text-lg font-semibold sm:text-base text-ink'

export const dialogTitle =
  'text-lg font-semibold text-balance text-ink [overflow-wrap:anywhere]'

/** Body text (add `text-pretty max-w-[65ch]` on paragraphs). */
export const body = 'text-base/7 sm:text-sm/6'

/** Meta/helper/stats line; separate segments with " · " (U+00B7). */
export const credit = 'text-base/6 sm:text-sm/6 text-muted'
export const label = field.label

/** SHA-256, CRC32, URLs. */
export const monoData = 'font-mono text-sm/6 break-all'

/** Text link inside prose. */
export const link = `rounded-sm text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink ${focusRing}`

/** Header/nav text link; add `aria-current="page"` + `text-ink` for the current page (no weight change). */
export const navLink = `rounded-sm text-sm font-medium text-muted hover:text-ink aria-[current=page]:text-ink ${focusRing}`

/* ── Layout and surfaces ───────────────────────────────────────────────────────────────── */

/** The one container (header, owner strip, main, footer). Inner element of the two-element pattern. */
export const container = 'mx-auto w-full max-w-5xl px-4 sm:px-6 lg:px-8'

/** Vertical rhythm of a content page's root (inside <main>). */
export const page = 'flex flex-col gap-10 pt-8 pb-16 sm:gap-12 sm:pt-12'

/** Hairline list: `<ul role="list" class={divided}>`, rows use `py-3 sm:py-2.5`. */
export const divided = 'divide-y divide-line border-t border-line'

/** Recessed well (details expansion, logo tile). */
export const well = 'rounded-control bg-sunken p-4'

/** Large drop zone block. */
export const dropBlock =
  'rounded-card bg-surface outline-2 outline-dashed outline-line-strong -outline-offset-2'

/** Attention banner (status well). */
export const attentionWell =
  'rounded-card bg-warning-soft ring-1 ring-inset ring-warning/25'

/** Login / setup panel on the paper. */
export const panel =
  'rounded-card bg-surface ring-1 ring-line shadow-xs dark:shadow-none'

/** Floating layers: dialog, menu, toast, drag overlay. */
export const floating =
  'rounded-card bg-surface shadow-lg ring-1 ring-ink/10 dark:shadow-none dark:ring-0 dark:inset-ring dark:inset-ring-white/10'

/** Dialog action row: on mobile stacked, primary (last in DOM) on top and full width. */
export const dialogActions =
  'flex flex-col-reverse gap-3 pt-6 sm:flex-row sm:justify-end'

/* ── Badge; prefer the <Badge> component ───────────────────────────────────────────────── */

export const badge = {
  base: 'inline-flex items-center gap-1 rounded-sm py-0.5 text-sm/5 sm:text-xs/5 font-medium whitespace-nowrap',
  neutral: 'bg-hover text-muted',
  warning: 'bg-warning/12 text-warning',
  danger: 'bg-danger/10 text-danger',
  success: 'bg-success/10 text-success'
} as const

/* ── Deprecated (no longer part of the design; kept until the pages stop importing them) ── */

/** @deprecated No cards on the canvas. Use whitespace, `divided`, `panel` or `well`. */
export const card = 'rounded-card bg-surface ring-1 ring-line'

/** @deprecated Use `h2` (section heading) or `slate` (mono eyebrow). */
export const sectionTitle = h2
