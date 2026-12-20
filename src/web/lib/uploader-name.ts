/** The name shown for whoever uploaded something. What the viewer may know was decided by the Worker. */
import type { UploaderDto } from '../../shared/api'
import { t } from '../i18n'

export function uploaderLabel({ kind, name, you }: UploaderDto): string {
  if (you) {
    return name && kind !== 'link'
      ? t('uploader.youNamed', { name })
      : t('uploader.you')
  }

  switch (kind) {
    case 'team':
      return name ?? t('uploader.team')
    case 'guest':
      return name ? t('uploader.guestNamed', { name }) : t('uploader.guest')
    case 'link':
      return name ? t('uploader.unverified', { name }) : t('uploader.link')
  }
}
