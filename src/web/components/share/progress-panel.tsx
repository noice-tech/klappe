/**
 * Upload progress: no box. A state title ("Sending 6 files", "Paused", "All 6
 * files arrived", "5 of 6 files arrived"), Pause/Resume, the overall bar and summary, one
 * reassurance line, and one row per file in the order of selection. When the batch settles,
 * failed rows move to the top. "Try again" appears only when a retry can help; otherwise the row
 * names the next step.
 */
import type { JSX } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { AnyErrorCode } from '../../../shared/api'
import { t, tn } from '../../i18n'
import { errorText } from '../../lib/errors'
import {
  formatBytes,
  formatDuration,
  formatNumber,
  formatSpeed
} from '../../lib/format'
import {
  isUserRetryable,
  nextStepFor,
  type FileUploadState,
  type FileUploadStatus,
  type UploadSnapshot
} from '../../upload'
import { Badge } from '../badge'
import { Icon, fileGlyph, type IconName } from '../icon'
import { ProgressBar, type ProgressTone } from '../progress-bar'
import { body, btnSm, btnSmLead, credit, divided, h2, touchTarget } from '../ui'

const VISIBLE_ROWS = 300

/** Screen-reader announcements of upload progress: at most one per this interval (state changes aside). */
const ANNOUNCE_INTERVAL_MS = 10_000

/** Errors after which the unfinished server session must be discarded before trying again. */
const DISCARD_ERRORS: ReadonlySet<AnyErrorCode> = new Set([
  'FILE_CHANGED',
  'FINGERPRINT_MISMATCH',
  'PART_CONFLICT'
])

const FINAL: ReadonlySet<FileUploadStatus> = new Set([
  'done',
  'skipped',
  'error',
  'cancelled'
])

export interface ProgressPanelProps {
  snapshot: UploadSnapshot
  /** Studio name for the copy ("Nordlicht Film can see the files now."). */
  studio: string
  /** Owner view: the end state addresses the studio ("Your client can see the files now."). */
  owner?: boolean
  onPause: () => void
  onResume: () => void
  onCancel: (key: string) => void
  onRetry: (key: string) => void
  /** Discard the server's unfinished session for this file, then start it again. */
  onDiscardAndRetry: (file: FileUploadState) => void
  onClearFinished: () => void
}

function capitalize(s: string): string {
  return s.charAt(0).toLocaleUpperCase() + s.slice(1)
}

interface RowStatus {
  icon: IconName | null
  iconClass: string
  text: string
  textClass: string
}

/** One status vocabulary. */
function rowStatus(f: FileUploadState, online: boolean): RowStatus {
  const ofTotal = () =>
    t('common.ofTotal', {
      done: formatBytes(f.sentBytes),
      total: formatBytes(f.size)
    })

  switch (f.status) {
    case 'queued':
      return {
        icon: 'clock',
        iconClass: 'fill-muted',
        text: `${t('progress.status.queued')} · ${formatBytes(f.size)}`,
        textClass: 'text-muted'
      }
    case 'hashing':
      return {
        icon: null,
        iconClass: '',
        text:
          f.size > 0
            ? t('progress.status.hashingPct', {
                pct: Math.floor((f.hashedBytes / f.size) * 100)
              })
            : t('progress.status.hashing'),
        textClass: 'text-muted'
      }
    case 'uploading':
      return {
        icon: null,
        iconClass: '',
        text: `${f.resumed ? t('progress.status.resuming') : t('progress.status.uploading')} · ${ofTotal()}`,
        textClass: 'text-ink'
      }
    case 'finishing':
      return {
        icon: null,
        iconClass: '',
        text: t('progress.status.finishing'),
        textClass: 'text-ink'
      }
    case 'done':
      return {
        icon: 'check-circle',
        iconClass: 'fill-success',
        text: `${t('progress.status.done')} · ${formatBytes(f.size)}`,
        textClass: 'text-muted'
      }
    case 'skipped':
      return {
        icon: 'check',
        iconClass: 'fill-muted',
        text: t('progress.status.skipped'),
        textClass: 'text-muted'
      }
    case 'paused':
      return {
        icon: 'pause',
        iconClass: 'fill-muted',
        text: `${t('progress.status.paused')} · ${ofTotal()}`,
        textClass: 'text-muted'
      }
    case 'retrying':
      return online
        ? {
            icon: 'arrow-path',
            iconClass: 'fill-muted',
            text: t('progress.status.retrying'),
            textClass: 'text-muted'
          }
        : {
            icon: 'signal-slash',
            iconClass: 'fill-warning',
            text: t('progress.status.offline'),
            textClass: 'text-warning'
          }
    case 'error':
      return {
        icon: 'x-circle',
        iconClass: 'fill-danger',
        text: f.error ? errorText(f.error) : t('progress.status.error'),
        textClass: 'text-danger'
      }
    case 'cancelled':
      return {
        icon: 'x-mark',
        iconClass: 'fill-muted',
        text: t('progress.status.cancelled'),
        textClass: 'text-muted'
      }
  }
}

function barTone(s: FileUploadStatus): ProgressTone | null {
  if (s === 'uploading' || s === 'finishing') {
    return 'running'
  }

  if (s === 'hashing') {
    return 'checking'
  }

  if (s === 'paused') {
    return 'paused'
  }

  return null
}

function UploadRow({
  f,
  online,
  props
}: {
  f: FileUploadState
  online: boolean
  props: ProgressPanelProps
}): JSX.Element {
  const st = rowStatus(f, online)
  const tone = barTone(f.status)

  const fraction =
    f.status === 'finishing'
      ? 1
      : f.status === 'hashing'
        ? f.size > 0
          ? f.hashedBytes / f.size
          : 0
        : f.size > 0
          ? f.sentBytes / f.size
          : 0

  const active = !FINAL.has(f.status)

  const discard =
    f.status === 'error' && f.error !== null && DISCARD_ERRORS.has(f.error)

  const retry = f.status === 'error' && !discard && isUserRetryable(f.error)

  const step =
    f.status === 'error' && !retry && !discard ? nextStepFor(f.error) : null

  const name = f.clientPath.slice(f.clientPath.lastIndexOf('/') + 1)

  return (
    <li
      data-testid="upload-row"
      data-client-path={f.clientPath}
      data-status={f.status}
      class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 py-3 text-base/6 sm:py-2.5 sm:text-sm/6"
    >
      <Icon name={fileGlyph(name)} class="fill-faint" />
      <div class="flex min-w-0 flex-col gap-1">
        <p class="text-ink [overflow-wrap:anywhere]">{f.clientPath}</p>
        <p class={`flex items-start gap-x-1.5 tabular-nums ${st.textClass}`}>
          {st.icon && <Icon name={st.icon} class={st.iconClass} />}
          <span class="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {st.text}
            {f.renamed && f.targetPath && f.status === 'done' && (
              <span class="text-muted">
                <span aria-hidden="true"> · </span>
                {t('progress.renamed', { name: f.targetPath })}
              </span>
            )}
            {f.renamed && f.targetPath && (
              <>
                {' '}
                <Badge
                  testid="upload-renamed"
                  title={t('progress.renamedHint')}
                >
                  {t('files.renamed')}
                </Badge>
              </>
            )}
          </span>
        </p>
        {step && (
          <p class="text-ink">
            {step === 'rename'
              ? t('progress.nextStep.rename')
              : props.owner
                ? t('progress.nextStep.spaceOwner')
                : t('progress.nextStep.space', { studio: props.studio })}
          </p>
        )}
        {tone && (
          <ProgressBar
            value={fraction}
            tone={tone}
            label={t('progress.fileLabel', { name: f.clientPath })}
          />
        )}
      </div>
      <div class="flex justify-end gap-2">
        {discard && (
          <button
            type="button"
            class={btnSm.secondary}
            onClick={() => props.onDiscardAndRetry(f)}
          >
            <span class={touchTarget} aria-hidden="true" />
            {t('progress.discardRetry')}
          </button>
        )}
        {retry && (
          <button
            type="button"
            class={btnSmLead.secondary}
            onClick={() => props.onRetry(f.key)}
          >
            <span class={touchTarget} aria-hidden="true" />
            <Icon name="arrow-path" class="fill-muted" />
            {t('common.retry')}
          </button>
        )}
        {active && (
          <button
            type="button"
            class={btnSm.ghost}
            onClick={() => props.onCancel(f.key)}
            aria-label={t('progress.cancelLabel', { name: f.clientPath })}
          >
            <span class={touchTarget} aria-hidden="true" />
            {t('progress.cancel')}
          </button>
        )}
      </div>
    </li>
  )
}

export function ProgressPanel(props: ProgressPanelProps): JSX.Element | null {
  const { snapshot } = props
  const [showAll, setShowAll] = useState(false)

  const counts = useMemo(() => {
    let done = 0
    let skipped = 0
    let errors = 0
    let cancelled = 0
    let dailyLimit = false

    for (const f of snapshot.files) {
      if (f.status === 'done') {
        done++
      } else if (f.status === 'skipped') {
        skipped++
      } else if (f.status === 'error') {
        errors++
      } else if (f.status === 'cancelled') {
        cancelled++
      }

      if (f.error === 'DAILY_LIMIT' && !FINAL.has(f.status)) {
        dailyLimit = true
      }
    }

    return { done, skipped, errors, cancelled, dailyLimit }
  }, [snapshot.files])

  // Selection order while anything runs (rows never jump); failures pin to the top once settled.
  const ordered = useMemo(() => {
    if (snapshot.active) {
      return snapshot.files
    }

    const failed = snapshot.files.filter((f) => f.status === 'error')

    return failed.length === 0
      ? snapshot.files
      : [...failed, ...snapshot.files.filter((f) => f.status !== 'error')]
  }, [snapshot.files, snapshot.active])

  const total = snapshot.files.length
  const counted = total - counts.cancelled
  const arrived = counts.done + counts.skipped

  const title = snapshot.paused
    ? t('progress.titlePaused')
    : snapshot.active
      ? tn('progress.titleActive', counted, { count: formatNumber(counted) })
      : arrived === counted
        ? tn('progress.titleDone', counted, { count: formatNumber(counted) })
        : t('progress.titlePartial', {
            done: formatNumber(arrived),
            total: formatNumber(counted)
          })

  const summary =
    total === 0
      ? ''
      : [
          title,
          t('progress.filesDone', {
            done: formatNumber(arrived),
            total: formatNumber(counted)
          }),
          counts.errors > 0
            ? tn('progress.failed', counts.errors, {
                count: formatNumber(counts.errors)
              })
            : ''
        ]
          .filter(Boolean)
          .join('. ')

  const announcement = useThrottledAnnouncement(
    total === 0
      ? ''
      : snapshot.paused
        ? 'paused'
        : snapshot.active
          ? 'active'
          : `settled-${counts.errors}`,
    summary
  )

  // Always mounted (also while empty), so the first "Sending" state is announced too.
  const live = (
    <div
      class="sr-only"
      aria-live="polite"
      aria-atomic="true"
      data-testid="progress-live"
    >
      {announcement}
    </div>
  )

  if (total === 0) {
    return live
  }

  const running = snapshot.active && !snapshot.paused

  const fraction =
    snapshot.totalBytes > 0
      ? snapshot.sentBytes / snapshot.totalBytes
      : arrived === total
        ? 1
        : 0

  const parts: string[] = [
    t('common.ofTotal', {
      done: formatBytes(snapshot.sentBytes),
      total: formatBytes(snapshot.totalBytes)
    })
  ]

  if (running && snapshot.bytesPerSecond > 0) {
    parts.push(formatSpeed(snapshot.bytesPerSecond))

    if (snapshot.etaSeconds !== null) {
      parts.push(
        t('progress.eta', { time: formatDuration(snapshot.etaSeconds) })
      )
    }
  }

  const visible = showAll ? ordered : ordered.slice(0, VISIBLE_ROWS)
  const settled = !snapshot.active
  const anyFinished = arrived + counts.cancelled + counts.errors > 0
  const studio = capitalize(props.studio)

  let reassurance: JSX.Element | null = null

  if (snapshot.active && !snapshot.online) {
    reassurance = (
      <p class={`${body} flex items-start gap-2 text-ink`} role="status">
        <Icon name="signal-slash" class="fill-warning" />
        <span>{t('progress.offline')}</span>
      </p>
    )
  } else if (running) {
    reassurance = (
      <p class={`${credit} max-w-[65ch] text-pretty`}>
        {t('progress.keepOpen')}
      </p>
    )
  } else if (settled && counts.errors === 0 && arrived > 0) {
    reassurance = (
      <p class={`${body} flex items-start gap-2 text-ink`}>
        <Icon name="check-circle" class="fill-success" />
        <span>
          {props.owner
            ? t('progress.doneOwner')
            : t('progress.doneGuest', { studio })}
        </span>
      </p>
    )
  }

  return (
    <section
      data-testid="progress-panel"
      aria-labelledby="progress-title"
      class="flex flex-col gap-4"
    >
      {live}
      <div class="flex flex-col gap-2">
        <div
          class="flex flex-wrap items-center gap-x-4 gap-y-2"
          data-testid="progress-summary"
        >
          <h2 id="progress-title" class={h2}>
            {title}
          </h2>
          {counts.errors > 0 && settled && (
            <p class={`${credit} text-danger`}>
              {tn('progress.failed', counts.errors, {
                count: formatNumber(counts.errors)
              })}
            </p>
          )}
          <div class="ml-auto flex gap-2">
            {running && (
              <button
                type="button"
                class={btnSmLead.secondary}
                onClick={props.onPause}
                data-testid="progress-pause"
              >
                <span class={touchTarget} aria-hidden="true" />
                <Icon name="pause" class="fill-muted" />
                {t('progress.pause')}
              </button>
            )}
            {snapshot.paused && (
              <button
                type="button"
                class={btnSmLead.secondary}
                onClick={props.onResume}
                data-testid="progress-resume"
              >
                <span class={touchTarget} aria-hidden="true" />
                <Icon name="play" class="fill-muted" />
                {t('progress.resume')}
              </button>
            )}
          </div>
        </div>
        {snapshot.active && (
          <>
            <ProgressBar
              size="md"
              value={fraction}
              tone={snapshot.paused ? 'paused' : 'running'}
              label={t('progress.overallLabel')}
              valueText={t('common.ofTotal', {
                done: formatBytes(snapshot.sentBytes),
                total: formatBytes(snapshot.totalBytes)
              })}
            />
            <p class={`${credit} tabular-nums`}>{parts.join(' · ')}</p>
          </>
        )}
      </div>
      {reassurance}
      {counts.dailyLimit && (
        <p class={`${body} flex items-start gap-2 text-ink`} role="status">
          <Icon name="exclamation-triangle" class="fill-warning" />
          <span>{errorText('DAILY_LIMIT')}</span>
        </p>
      )}
      <ul role="list" class={divided} aria-label={t('progress.listLabel')}>
        {visible.map((f) => (
          <UploadRow key={f.key} f={f} online={snapshot.online} props={props} />
        ))}
      </ul>
      {(ordered.length > visible.length || (settled && anyFinished)) && (
        <div class="-ml-2 flex flex-wrap gap-2">
          {ordered.length > visible.length && (
            <button
              type="button"
              class={btnSm.ghost}
              onClick={() => setShowAll(true)}
            >
              <span class={touchTarget} aria-hidden="true" />
              {t('common.showAll', { count: formatNumber(ordered.length) })}
            </button>
          )}
          {settled && anyFinished && (
            <button
              type="button"
              class={btnSm.ghost}
              onClick={props.onClearFinished}
            >
              <span class={touchTarget} aria-hidden="true" />
              {t('progress.clearFinished')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/**
 * Coarse screen-reader updates for the live region: a change of `state` (sending / paused /
 * settled) is announced at once; other changes of `text` (file and error counts) at most every
 * ANNOUNCE_INTERVAL_MS. Snapshots arrive several times a second, so announcing every count
 * would flood the screen reader.
 */
function useThrottledAnnouncement(state: string, text: string): string {
  const [announced, setAnnounced] = useState('')
  const lastAt = useRef(0)
  const lastState = useRef('')
  const latest = useRef(text)
  latest.current = text
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const announceNow = () => {
      if (timer.current !== null) {
        clearTimeout(timer.current)
      }

      timer.current = null
      lastAt.current = Date.now()
      setAnnounced(latest.current)
    }

    if (state !== lastState.current) {
      lastState.current = state
      announceNow()

      return
    }

    if (text === announced || timer.current !== null) {
      return
    }

    const wait = lastAt.current + ANNOUNCE_INTERVAL_MS - Date.now()

    if (wait <= 0) {
      announceNow()
    } else {
      timer.current = setTimeout(announceNow, wait)
    }
  }, [state, text, announced])

  useEffect(
    () => () => {
      if (timer.current !== null) {
        clearTimeout(timer.current)
      }
    },
    []
  )

  return announced
}
