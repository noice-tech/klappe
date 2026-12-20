/**
 * The open subfolder: the way back as breadcrumbs (also targets for dragged rows), its download and its
 * menu. Not shown at the top level, where the page title says the same.
 */
import type { JSX } from 'preact'
import { ancestorDirs, baseName } from '../../../shared/paths'
import { t } from '../../i18n'
import type { DirNode } from '../../lib/tree'
import type { DownloadStore } from '../../state/downloads'
import { Icon } from '../icon'
import { Link } from '../link'
import { MenuButton, type MenuItem } from '../menu'
import { focusRing, h2, link } from '../ui'
import { useDropTarget, type MoveDrag } from './dir-actions'
import { DownloadAll } from './file-tree'

function Crumb({
  name,
  path,
  href,
  drag
}: {
  name: string
  path: string
  href: string
  drag: MoveDrag | undefined
}): JSX.Element {
  const { over, handlers } = useDropTarget(drag, path)

  return (
    <li class="flex min-w-0 items-start gap-1" {...handlers}>
      <Link
        href={href}
        class={`${link} -mx-1 px-1 [overflow-wrap:anywhere] ${over ? 'bg-hover outline-2 outline-accent-ui' : ''}`}
        data-testid="dir-crumb"
      >
        {name}
      </Link>
      <Icon name="chevron-right" class="fill-faint" />
    </li>
  )
}

export function DirBar({
  node,
  folderName,
  dirUrl,
  downloads,
  onDownload,
  drag,
  menu
}: {
  node: DirNode
  folderName: string
  dirUrl: (path: string) => string
  downloads: DownloadStore
  onDownload: (prefix: string, zip: boolean) => void
  drag: MoveDrag | undefined
  menu: readonly MenuItem[]
}): JSX.Element {
  return (
    <div
      data-testid="dir-bar"
      data-path={node.path}
      class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between sm:gap-8"
    >
      <nav aria-label={t('dirs.path')} class="min-w-0 sm:pt-1">
        <ol
          role="list"
          class="flex flex-wrap items-start gap-x-1 gap-y-1 text-lg/7 sm:text-base/7"
        >
          <Crumb name={folderName} path="" href={dirUrl('')} drag={drag} />
          {ancestorDirs(node.path).map((path) => (
            <Crumb
              key={path}
              name={baseName(path)}
              path={path}
              href={dirUrl(path)}
              drag={drag}
            />
          ))}
          <li class="min-w-0">
            <h2
              id="dir-title"
              tabIndex={-1}
              aria-current="page"
              class={`${h2} rounded-sm sm:leading-7 [overflow-wrap:anywhere] ${focusRing}`}
            >
              {node.name}
            </h2>
          </li>
        </ol>
      </nav>
      <div class="flex shrink-0 items-start gap-2">
        {!node.pending && (node.fileCount > 0 || node.dirs.length > 0) && (
          <DownloadAll
            node={node}
            downloads={downloads}
            onDownload={onDownload}
          />
        )}
        {menu.length > 0 && (
          <MenuButton
            label={t('dirs.menu', { name: node.name })}
            testid="dir-bar-menu"
            class="sm:size-9"
            items={menu}
          />
        )}
      </div>
    </div>
  )
}
