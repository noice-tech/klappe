/**
 * Progress of "Download all" / a folder download, inline under the Files toolbar,
 * no well. Directory mode (Chrome/Edge: per-file progress, pause, resume, cancel) or the ZIP
 * archive list (one link per archive; each click is a gesture, and the browser's own download
 * manager resumes them).
 */
import type { JSX } from 'preact'
import { useMemo } from 'preact/hooks'
import { t, tn } from '../../i18n'
import { errorText } from '../../lib/errors'
import {
  formatBytes,
  formatDuration,
  formatNumber,
  formatSpeed
} from '../../lib/format'
import type { DirectoryJob, DownloadStore, ZipJob } from '../../state/downloads'
import { Icon } from '../icon'
import { IconButton } from '../icon-button'
import { ProgressBar } from '../progress-bar'
import {
  body,
  btnSm,
  btnSmLead,
  credit,
  divided,
  field,
  touchTarget
} from '../ui'

const isSafari =
  typeof navigator !== 'undefined' &&
  /^((?!chrome|android|crios|fxios|edg).)*safari/i.test(navigator.userAgent)

const h3 = 'text-base/6 font-semibold text-ink sm:text-sm/6'

function DirectoryView({
  job,
  store
}: {
  job: DirectoryJob
  store: DownloadStore
}): JSX.Element {
  const s = job.snapshot

  const counts = useMemo(() => {
    let done = 0
    let skipped = 0
    let errors = 0

    for (const f of s.files) {
      if (f.status === 'done') {
        done++
      } else if (f.status === 'skipped') {
        skipped++
      } else if (f.status === 'error') {
        errors++
      }
    }

    return { done, skipped, errors }
  }, [s.files])

  const failed = useMemo(
    () => s.files.filter((f) => f.status === 'error'),
    [s.files]
  )

  const active = useMemo(
    () =>
      s.files.filter(
        (f) =>
          f.status === 'downloading' ||
          f.status === 'committing' ||
          f.status === 'retrying' ||
          f.status === 'checking'
      ),
    [s.files]
  )

  const permissionLost =
    job.error === 'PERMISSION_DENIED' ||
    failed.some((f) => f.error === 'PERMISSION_DENIED')

  const cancelled = !s.active && s.files.some((f) => f.status === 'cancelled')
  const target = job.dirName ? `${job.dirName}/${job.rootName}` : job.rootName
  const finished = !s.active && !job.error && !cancelled && s.files.length > 0

  const title = job.error
    ? t('download.failedTitle')
    : s.active
      ? s.paused
        ? t('download.pausedTitle')
        : t('download.activeTitle', { target })
      : cancelled
        ? t('download.cancelledTitle')
        : counts.errors > 0
          ? t('download.errorsTitle')
          : t('download.doneTitle', { target })

  return (
    <>
      <div class="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div
          class="flex min-w-0 flex-1 flex-col"
          aria-live="polite"
          aria-atomic="true"
        >
          <h3 class={`${h3} flex items-start gap-2 [overflow-wrap:anywhere]`}>
            {finished && counts.errors === 0 && (
              <Icon name="check-circle" class="fill-success" />
            )}
            <span>{title}</span>
          </h3>
          {s.files.length > 0 && (
            <p class={`${credit} tabular-nums`}>
              {t('download.filesDone', {
                done: formatNumber(counts.done + counts.skipped),
                total: formatNumber(s.files.length)
              })}
              {counts.skipped > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  {tn('download.alreadyThere', counts.skipped, {
                    count: formatNumber(counts.skipped)
                  })}
                </>
              )}
              {counts.errors > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span class="text-danger">
                    {tn('progress.failed', counts.errors, {
                      count: formatNumber(counts.errors)
                    })}
                  </span>
                </>
              )}
            </p>
          )}
        </div>
        <div class="flex items-center gap-2">
          {s.active && !s.paused && (
            <button
              type="button"
              class={btnSmLead.secondary}
              onClick={() => store.pause()}
            >
              <span class={touchTarget} aria-hidden="true" />
              <Icon name="pause" class="fill-muted" />
              {t('progress.pause')}
            </button>
          )}
          {s.active && s.paused && (
            <button
              type="button"
              class={btnSmLead.secondary}
              onClick={() => store.resume()}
            >
              <span class={touchTarget} aria-hidden="true" />
              <Icon name="play" class="fill-muted" />
              {t('progress.resume')}
            </button>
          )}
          {s.active && (
            <button
              type="button"
              class={btnSm.ghost}
              onClick={() => store.cancel()}
            >
              <span class={touchTarget} aria-hidden="true" />
              {t('common.cancel')}
            </button>
          )}
          {(permissionLost ||
            (!s.active && counts.errors > 0) ||
            cancelled) && (
            <button
              type="button"
              class={btnSm.secondary}
              onClick={() => void store.startDirectory(job.prefix)}
            >
              <span class={touchTarget} aria-hidden="true" />
              {permissionLost ? t('download.pickAgain') : t('download.restart')}
            </button>
          )}
          {!s.active && (
            <IconButton
              icon="x-mark"
              label={t('common.close')}
              onClick={() => store.close()}
            />
          )}
        </div>
      </div>
      {job.error && (
        <p class={field.error} role="alert">
          <Icon name="exclamation-triangle" class="fill-danger" />
          {errorText(job.error)}
        </p>
      )}
      {s.files.length > 0 && !finished && (
        <div class="flex flex-col gap-2">
          <ProgressBar
            size="md"
            value={s.totalBytes > 0 ? s.writtenBytes / s.totalBytes : 0}
            tone={
              s.paused
                ? 'paused'
                : counts.errors > 0 && !s.active
                  ? 'danger'
                  : 'running'
            }
            label={t('download.overallLabel')}
            valueText={t('common.ofTotal', {
              done: formatBytes(s.writtenBytes),
              total: formatBytes(s.totalBytes)
            })}
          />
          <p class={`${credit} tabular-nums`}>
            {t('common.ofTotal', {
              done: formatBytes(s.writtenBytes),
              total: formatBytes(s.totalBytes)
            })}
            {s.active && !s.paused && s.bytesPerSecond > 0 && (
              <>
                <span aria-hidden="true"> · </span>
                {formatSpeed(s.bytesPerSecond)}
                {s.etaSeconds !== null && (
                  <>
                    <span aria-hidden="true"> · </span>
                    {t('progress.eta', { time: formatDuration(s.etaSeconds) })}
                  </>
                )}
              </>
            )}
          </p>
        </div>
      )}
      {s.active && active.length > 0 && (
        <ul role="list" class={`${divided} ${credit}`}>
          {active.slice(0, 4).map((f) => (
            <li
              key={f.fileId}
              class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-2 tabular-nums"
            >
              <span class="[overflow-wrap:anywhere]">{f.relPath}</span>
              <span>
                {f.status === 'retrying'
                  ? t('progress.status.retrying')
                  : f.status === 'checking'
                    ? t('download.checking')
                    : t('common.ofTotal', {
                        done: formatBytes(f.writtenBytes),
                        total: formatBytes(f.size)
                      })}
              </span>
            </li>
          ))}
        </ul>
      )}
      {failed.length > 0 && (
        <ul role="list" class={divided}>
          {failed.slice(0, 20).map((f) => (
            <li key={f.fileId} class={`${body} flex flex-col py-2`}>
              <span class="text-ink [overflow-wrap:anywhere]">{f.relPath}</span>
              <span class="text-danger">
                {f.error ? errorText(f.error) : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      {s.active && (
        <p class={`${credit} max-w-[65ch] text-pretty`}>
          {t('download.keepOpen')}
        </p>
      )}
    </>
  )
}

function ZipView({
  job,
  store
}: {
  job: ZipJob
  store: DownloadStore
}): JSX.Element {
  const m = job.manifest

  return (
    <>
      <div class="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div
          class="flex min-w-0 flex-1 flex-col"
          aria-live="polite"
          aria-atomic="true"
        >
          <h3 class={h3}>
            {job.status === 'loading' && !m
              ? t('download.zipPreparing')
              : m && m.archives.length > 1
                ? t('download.zipSplitTitle', {
                    count: formatNumber(m.archives.length)
                  })
                : t('download.zipTitle')}
          </h3>
          {m && (
            <p class={`${credit} max-w-[65ch] text-pretty`}>
              {m.archives.length > 1
                ? t('download.zipSplitBody')
                : t('download.zipSingleBody')}
            </p>
          )}
        </div>
        <IconButton
          icon="x-mark"
          label={t('common.close')}
          onClick={() => store.close()}
        />
      </div>
      {job.status === 'error' && job.error && (
        <div class="flex flex-wrap items-center gap-3">
          <p class={field.error} role="alert">
            <Icon name="exclamation-triangle" class="fill-danger" />
            {errorText(job.error)}
          </p>
          <button
            type="button"
            class={btnSm.secondary}
            onClick={() => void store.startZip(job.prefix, false)}
          >
            <span class={touchTarget} aria-hidden="true" />
            {t('common.retry')}
          </button>
        </div>
      )}
      {job.refreshed && (
        <p class={`${body} flex items-start gap-2 text-ink`} role="status">
          <Icon name="information-circle" class="fill-warning" />
          <span>{t('download.zipRefreshed')}</span>
        </p>
      )}
      {m && (
        <>
          <ul role="list" class={divided}>
            {m.archives.map((a) => {
              const name =
                m.archives.length > 1
                  ? t('download.zipPart', {
                      index: a.index,
                      count: m.archives.length
                    })
                  : a.filename

              return (
                <li
                  key={a.index}
                  class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-3 text-base/6 sm:py-2.5 sm:text-sm/6"
                >
                  <Icon name="archive-box" class="fill-faint" />
                  <div class="flex min-w-0 flex-col">
                    <span class="text-ink [overflow-wrap:anywhere]">
                      {name}
                    </span>
                    <span class="text-muted tabular-nums">
                      {formatBytes(a.size)}
                      <span aria-hidden="true"> · </span>
                      {tn('share.fileCount', a.fileCount, {
                        count: formatNumber(a.fileCount)
                      })}
                    </span>
                  </div>
                  <a
                    href={a.url}
                    download={a.filename}
                    data-testid="zip-archive-link"
                    class={btnSmLead.secondary}
                    aria-label={t('files.downloadLabel', { name })}
                    onClick={(ev) => {
                      // Plain clicks go through a freshness check (a stale link would save a 412 body);
                      // modified clicks keep the browser's own link handling.
                      if (
                        ev.button !== 0 ||
                        ev.metaKey ||
                        ev.ctrlKey ||
                        ev.shiftKey ||
                        ev.altKey
                      ) {
                        return
                      }

                      ev.preventDefault()
                      void store.openZipArchive(a)
                    }}
                  >
                    <span class={touchTarget} aria-hidden="true" />
                    <Icon name="arrow-down-tray" class="fill-muted" />
                    {t('files.download')}
                  </a>
                </li>
              )
            })}
          </ul>
          <p class={`${credit} max-w-[65ch] text-pretty`}>
            {isSafari ? t('download.safariTip') : t('download.zipResumeTip')}
          </p>
        </>
      )}
    </>
  )
}

export function DownloadPanel({
  store
}: {
  store: DownloadStore
}): JSX.Element | null {
  const job = store.job.value

  if (!job) {
    return null
  }

  return (
    <div
      data-testid="download-panel"
      data-mode={job.mode}
      class="flex flex-col gap-3 border-t border-line pt-3"
    >
      {job.mode === 'directory' ? (
        <DirectoryView job={job} store={store} />
      ) : (
        <ZipView job={job} store={store} />
      )}
    </div>
  )
}
