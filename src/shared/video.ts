/** Videos a browser may be able to play, recognised by file extension. */

const VIDEO_TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska'
}

/** Content type for playing the file, or null when no browser plays this kind of file. */
export function videoType(path: string): string | null {
  return (
    VIDEO_TYPES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] ?? null
  )
}

/** The download URL as the source of a <video>: same route, same access checks, a video type. */
export const previewUrl = (downloadUrl: string) => `${downloadUrl}?preview=1`
