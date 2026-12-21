/** Emails about new files: the account's setting, and the one of a folder. */
import { queryOptions } from '@tanstack/preact-query'
import { api } from '../lib/api-client'

export const notificationsQuery = () =>
  queryOptions({
    queryKey: ['notifications'],
    queryFn: ({ signal }) => api.notifications(signal)
  })

export const folderNotificationsQuery = (code: string) =>
  queryOptions({
    queryKey: ['notifications', code],
    queryFn: ({ signal }) => api.folderNotifications(code, signal)
  })
