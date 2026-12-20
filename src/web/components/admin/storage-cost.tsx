/** Settings: total storage and what it costs per month at Cloudflare (estimate, owner only). */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import {
  R2_FREE_GB_MONTH,
  R2_OLD_PRICE_ENDS_AT,
  R2_OLD_USD_PER_TB_MONTH,
  R2_PRICING_URL,
  R2_USD_PER_TB_MONTH,
  storageUsdPerTb
} from '../../../shared/constants'
import { t } from '../../i18n'
import { errorCodeOf, errorText } from '../../lib/errors'
import { formatBytes, formatUsd, formatUsdRange } from '../../lib/format'
import { storageCostQuery } from '../../queries/settings'
import { Delayed } from '../delayed'
import { credit, field, link } from '../ui'
import { FieldError } from './new-folder-dialog'

export function StorageCost(): JSX.Element {
  const { data: cost, error } = useQuery(storageCostQuery())
  const now = Date.now()
  const perTb = storageUsdPerTb(now)

  return (
    <div class="flex max-w-md flex-col gap-3" data-testid="storage-cost">
      <h3 class={field.label}>{t('settings.costTitle')}</h3>
      {cost ? (
        <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-base/6 sm:text-sm/6">
          <dt class="font-medium text-ink">{t('settings.costTotal')}</dt>
          <dd class="text-muted tabular-nums">
            {formatBytes(cost.totalBytes)}
          </dd>
          <dt class="font-medium text-ink">{t('settings.costMonthly')}</dt>
          <dd class="text-muted tabular-nums" data-testid="storage-cost-usd">
            {t('settings.costAbout', { usd: formatUsdRange(cost.monthlyUsd) })}
          </dd>
          {cost.afterExpiryUsd.max < cost.monthlyUsd.max && (
            <>
              <dt class="font-medium text-ink">
                {t('settings.costAfterExpiry')}
              </dt>
              <dd class="text-muted tabular-nums">
                {t('settings.costAbout', {
                  usd: formatUsdRange(cost.afterExpiryUsd)
                })}
              </dd>
            </>
          )}
        </dl>
      ) : error ? (
        <FieldError>{errorText(errorCodeOf(error))}</FieldError>
      ) : (
        <Delayed>
          <p class={credit} data-testid="loading">
            {t('common.loading')}
          </p>
        </Delayed>
      )}
      <p class={field.hint}>
        {t('settings.costHint', {
          price: formatUsdRange({
            min: perTb.min / 1000,
            max: perTb.max / 1000
          }),
          free: R2_FREE_GB_MONTH
        })}{' '}
        {now < R2_OLD_PRICE_ENDS_AT &&
          `${t('settings.costPriceChange', {
            old: formatUsd(R2_OLD_USD_PER_TB_MONTH / 1000),
            new: formatUsd(R2_USD_PER_TB_MONTH / 1000)
          })} `}
        <a href={R2_PRICING_URL} target="_blank" rel="noreferrer" class={link}>
          {t('settings.costPricing')}
        </a>
      </p>
    </div>
  )
}
