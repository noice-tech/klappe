/** Settings, storage usage and branding. Branding is applied to the page whenever it arrives. */
import { queryOptions } from '@tanstack/preact-query'
import type { SettingsDto } from '../../shared/api'
import { api } from '../lib/api-client'
import { setBranding } from '../state/branding'
import { queryClient } from './client'
import { signInMethodsQuery } from './session'

export const settingsQuery = () =>
  queryOptions({
    queryKey: ['settings'],
    queryFn: async ({ signal }) => {
      const settings = await api.settings(signal)
      setBranding(settings)

      return settings
    }
  })

/** Total storage and its estimated cost. Apart from the settings, because only an owner may read it. */
export const storageCostQuery = () =>
  queryOptions({
    queryKey: ['storage-cost'],
    queryFn: ({ signal }) => api.storageCost(signal)
  })

/** Puts the server's answer to a change into the cache. A read still running could be older: stop it. */
export function settingsSaved(settings: SettingsDto): void {
  const { queryKey } = settingsQuery()
  void queryClient.cancelQueries({ queryKey })
  queryClient.setQueryData(queryKey, (cur) => cur && settings)
  void queryClient.invalidateQueries({
    queryKey: signInMethodsQuery().queryKey
  })
  setBranding(settings)
}
