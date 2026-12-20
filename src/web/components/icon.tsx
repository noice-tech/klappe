/**
 * Heroicons Micro (16×16, solid), compiled to components by unplugin-icons. Decorative: hidden from
 * assistive tech. Never scaled (any size-* in `class` is ignored). Color with a fill class from the
 * caller (fill-muted, fill-danger, …); without one, the icon inherits the text color.
 */
import type { JSX } from 'preact'
import IArrowDownTray from '~icons/heroicons/arrow-down-tray-16-solid'
import IArrowUpTray from '~icons/heroicons/arrow-up-tray-16-solid'
import IEnvelope from '~icons/heroicons/envelope-16-solid'
import IFolder from '~icons/heroicons/folder-16-solid'
import IFolderPlus from '~icons/heroicons/folder-plus-16-solid'
import IPencil from '~icons/heroicons/pencil-16-solid'
import IDocument from '~icons/heroicons/document-16-solid'
import IFilm from '~icons/heroicons/film-16-solid'
import IMusicalNote from '~icons/heroicons/musical-note-16-solid'
import IPhoto from '~icons/heroicons/photo-16-solid'
import IDocumentText from '~icons/heroicons/document-text-16-solid'
import IArchiveBox from '~icons/heroicons/archive-box-16-solid'
import IChevronRight from '~icons/heroicons/chevron-right-16-solid'
import IChevronDown from '~icons/heroicons/chevron-down-16-solid'
import IInformationCircle from '~icons/heroicons/information-circle-16-solid'
import IUserPlus from '~icons/heroicons/user-plus-16-solid'
import ITrash from '~icons/heroicons/trash-16-solid'
import ILink from '~icons/heroicons/link-16-solid'
import ICheck from '~icons/heroicons/check-16-solid'
import ICheckCircle from '~icons/heroicons/check-circle-16-solid'
import IXCircle from '~icons/heroicons/x-circle-16-solid'
import IXMark from '~icons/heroicons/x-mark-16-solid'
import IExclamationTriangle from '~icons/heroicons/exclamation-triangle-16-solid'
import IPause from '~icons/heroicons/pause-16-solid'
import IPlay from '~icons/heroicons/play-16-solid'
import IArrowPath from '~icons/heroicons/arrow-path-16-solid'
import ISignalSlash from '~icons/heroicons/signal-slash-16-solid'
import IPlus from '~icons/heroicons/plus-16-solid'
import IBars3 from '~icons/heroicons/bars-3-16-solid'
import IClock from '~icons/heroicons/clock-16-solid'
import IDocumentDuplicate from '~icons/heroicons/document-duplicate-16-solid'
import ISpeakerWave from '~icons/heroicons/speaker-wave-16-solid'
import ISpeakerXMark from '~icons/heroicons/speaker-x-mark-16-solid'
import IArrowsPointingOut from '~icons/heroicons/arrows-pointing-out-16-solid'
import IArrowsPointingIn from '~icons/heroicons/arrows-pointing-in-16-solid'
import IEllipsisHorizontal from '~icons/heroicons/ellipsis-horizontal-16-solid'

const icons = {
  'arrow-down-tray': IArrowDownTray,
  'arrow-up-tray': IArrowUpTray,
  envelope: IEnvelope,
  folder: IFolder,
  'folder-plus': IFolderPlus,
  pencil: IPencil,
  document: IDocument,
  film: IFilm,
  'musical-note': IMusicalNote,
  photo: IPhoto,
  'document-text': IDocumentText,
  'archive-box': IArchiveBox,
  'chevron-right': IChevronRight,
  'chevron-down': IChevronDown,
  'information-circle': IInformationCircle,
  'user-plus': IUserPlus,
  trash: ITrash,
  link: ILink,
  check: ICheck,
  'check-circle': ICheckCircle,
  'x-circle': IXCircle,
  'x-mark': IXMark,
  'exclamation-triangle': IExclamationTriangle,
  pause: IPause,
  play: IPlay,
  'arrow-path': IArrowPath,
  'signal-slash': ISignalSlash,
  plus: IPlus,
  'bars-3': IBars3,
  clock: IClock,
  'document-duplicate': IDocumentDuplicate,
  'speaker-wave': ISpeakerWave,
  'speaker-x-mark': ISpeakerXMark,
  'arrows-pointing-out': IArrowsPointingOut,
  'arrows-pointing-in': IArrowsPointingIn,
  'ellipsis-horizontal': IEllipsisHorizontal
}

export type IconName = keyof typeof icons

export interface IconProps {
  name: IconName
  /** Extra classes, usually one fill-* color. size-* is ignored (icons are always size-4). */
  class?: string
}

export function Icon({ name, class: cls = '' }: IconProps): JSX.Element {
  const extra = cls
    .split(/\s+/)
    .filter((c) => c && !/^(?:[a-z-]+:)*size-/.test(c))
    .join(' ')

  const fill = /(?:^|\s|:)fill-/.test(extra) ? '' : ' fill-current'
  const Svg = icons[name]

  return (
    <Svg
      aria-hidden="true"
      focusable="false"
      class={`size-4 h-lh shrink-0${fill}${extra ? ` ${extra}` : ''}`}
    />
  )
}

/** File-type glyph by extension. */
export function fileGlyph(name: string): IconName {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()

  if (
    /^(mov|mp4|m4v|mxf|avi|mkv|webm|braw|r3d|ari|mts|m2ts|prores|dnxhd|dv|mpg|mpeg|wmv|3gp)$/.test(
      ext
    )
  ) {
    return 'film'
  }

  if (/^(wav|mp3|aif|aiff|aac|m4a|flac|ogg|opus|bwf|wma)$/.test(ext)) {
    return 'musical-note'
  }

  if (
    /^(jpg|jpeg|png|gif|webp|tif|tiff|heic|heif|avif|bmp|psd|exr|dpx|dng|cr2|cr3|nef|arw|raf|svg)$/.test(
      ext
    )
  ) {
    return 'photo'
  }

  if (
    /^(txt|md|pdf|doc|docx|rtf|odt|pages|csv|xls|xlsx|srt|vtt|xml|edl|fcpxml|aaf|ale|json|prproj|drp)$/.test(
      ext
    )
  ) {
    return 'document-text'
  }

  if (/^(zip|rar|7z|tar|gz|tgz|bz2|xz|dmg|iso)$/.test(ext)) {
    return 'archive-box'
  }

  return 'document'
}
