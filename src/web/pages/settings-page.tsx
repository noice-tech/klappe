/**
 * "/admin/settings" — display name, logo, accent color, defaults for new folders, instance cap,
 * ZIP timezone, optional features and current usage. Branding changes apply to the page immediately after saving.
 * Layout: sections on the paper (h2 + one sentence left, fields right), and a save row
 * that turns sticky while the form has unsaved changes.
 */
import { useQuery } from '@tanstack/preact-query'
import type { JSX, TargetedEvent } from 'preact'
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks'
import type { SettingsDto } from '../../shared/api'
import type { FeatureId } from '../../shared/features'
import type { SettingsUpdateRequest } from '../../shared/schemas'
import {
  LOGO_CONTENT_TYPES,
  MAX_LOGO_BYTES,
  TEAM_PATH
} from '../../shared/constants'
import { t } from '../i18n'
import { api } from '../lib/api-client'
import { errorCodeOf, errorText } from '../lib/errors'
import { formatBytes, formatNumber } from '../lib/format'
import { AppVersion } from '../components/admin/app-version'
import {
  FeatureSwitches,
  type FeatureEdits
} from '../components/admin/feature-switches'
import { FieldError } from '../components/admin/new-folder-dialog'
import { StorageCost } from '../components/admin/storage-cost'
import { Delayed } from '../components/delayed'
import { Link } from '../components/link'
import { ProgressBar, meterTone, showMeter } from '../components/progress-bar'
import { Section } from '../components/section'
import { Select } from '../components/select'
import {
  btn,
  btnSm,
  container,
  credit,
  field,
  page,
  titlePage
} from '../components/ui'
import { buttonColorsFor, darkAccentFor } from '../lib/color'
import { settingsQuery, settingsSaved } from '../queries/settings'
import { isHexColor, pageTitle } from '../state/branding'
import { showToast } from '../state/toast'
import { handleOwnerError, useOwnerPage } from '../state/session'

const GB = 1e9

type FeatureGroup = 'sharing' | 'signIn' | 'notifications'

const FEATURE_GROUP: Record<FeatureId, FeatureGroup> = {
  anyoneWithLink: 'sharing',
  passwordSignIn: 'signIn',
  magicLink: 'signIn',
  notifications: 'notifications'
}

const EXPIRY_PRESETS = [7, 14, 30, 60, 90, 180, 365] as const

interface Form {
  displayName: string
  accentColor: string
  /** Days as a string, or "never" */
  expiry: string
  quotaGb: string
  capGb: string
  zipTimezone: string
}

type FieldName = keyof Form

function toForm(s: SettingsDto): Form {
  return {
    displayName: s.displayName,
    accentColor: s.accentColor,
    expiry:
      s.defaultExpiryDays === null ? 'never' : String(s.defaultExpiryDays),
    quotaGb: String(Number((s.defaultQuotaBytes / GB).toFixed(3))),
    capGb: String(Number((s.instanceCapBytes / GB).toFixed(3))),
    zipTimezone: s.zipTimezone
  }
}

function parseGb(v: string): number | null {
  const n = Number(v.replace(',', '.'))

  if (!Number.isFinite(n) || n <= 0) {
    return null
  }

  return Math.round(n * GB)
}

function timeZones(): string[] {
  try {
    return (
      (
        Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
      ).supportedValuesOf?.('timeZone') ?? []
    )
  } catch {
    return []
  }
}

const SERVER_FIELD: Record<string, FieldName> = {
  displayName: 'displayName',
  accentColor: 'accentColor',
  defaultExpiryDays: 'expiry',
  defaultQuotaBytes: 'quotaGb',
  instanceCapBytes: 'capGb',
  zipTimezone: 'zipTimezone'
}

function AccentPreview({ hex }: { hex: string }): JSX.Element | null {
  if (!isHexColor(hex)) {
    return null
  }

  const light = buttonColorsFor(hex)
  const dark = buttonColorsFor(darkAccentFor(hex))

  return (
    <span
      aria-hidden="true"
      class="inline-flex items-center rounded-control bg-(--pv) px-3 py-1.5 text-base/6 font-medium text-(--pv-on) sm:py-2 sm:text-sm/5 dark:bg-(--pv-dk) dark:text-(--pv-on-dk)"
      style={{
        '--pv': light.fill,
        '--pv-on': light.text,
        '--pv-dk': dark.fill,
        '--pv-on-dk': dark.text
      }}
    >
      {t('settings.accentPreview')}
    </span>
  )
}

export function SettingsPage(): JSX.Element {
  const enabled = useOwnerPage()

  const {
    data: settings,
    error: loadError,
    refetch
  } = useQuery({ ...settingsQuery(), enabled })

  /** Only the fields the owner changed: a background refresh updates the others, never these. */
  const [edits, setEdits] = useState<Partial<Form>>({})
  const [featureEdits, setFeatureEdits] = useState<FeatureEdits>({})
  const [errors, setErrors] = useState<Partial<Record<FieldName, string>>>({})
  const [saving, setSaving] = useState(false)
  const [logoBusy, setLogoBusy] = useState(false)
  const [logoError, setLogoError] = useState<string | null>(null)
  const logoInput = useRef<HTMLInputElement>(null)
  const id = useId()
  const zones = useMemo(timeZones, [])

  useEffect(() => {
    pageTitle.value = t('settings.pageTitle')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  if (!enabled) {
    return <div class="py-24" aria-busy="true" />
  }

  if (!settings) {
    return (
      <div class={container}>
        <div class={page}>
          <h1 class={titlePage}>{t('settings.title')}</h1>
          {loadError ? (
            <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
              <FieldError>{errorText(errorCodeOf(loadError))}</FieldError>
              <button
                type="button"
                class={btnSm.secondary}
                onClick={() => void refetch()}
              >
                {t('common.retry')}
              </button>
            </div>
          ) : (
            <Delayed>
              <p class={credit} data-testid="loading">
                {t('common.loading')}
              </p>
            </Delayed>
          )}
        </div>
      </div>
    )
  }

  const saved = toForm(settings)
  const form: Form = { ...saved, ...edits }

  const changedFeatures = settings.features.filter(
    (f) => (featureEdits[f.id] ?? f.enabled) !== f.enabled
  )

  const dirty =
    JSON.stringify(form) !== JSON.stringify(saved) || changedFeatures.length > 0

  const set = (k: FieldName, v: string) => {
    setEdits({ ...edits, [k]: v })

    if (errors[k]) {
      setErrors({ ...errors, [k]: undefined })
    }
  }

  const discard = () => {
    setEdits({})
    setFeatureEdits({})
    setErrors({})
  }

  const save = async (e: Event) => {
    e.preventDefault()

    if (saving) {
      return
    }

    const errs: Partial<Record<FieldName, string>> = {}
    const body: SettingsUpdateRequest = {}
    const name = form.displayName.trim()

    if (name.length > 100) {
      errs.displayName = t('settings.nameTooLong')
    } else if (name !== settings.displayName) {
      body.displayName = name
    }

    const accent = form.accentColor.trim().toLowerCase()

    if (!isHexColor(accent)) {
      errs.accentColor = t('settings.accentInvalid')
    } else if (accent !== settings.accentColor) {
      body.accentColor = accent
    }

    const expiry = form.expiry === 'never' ? null : Number(form.expiry)

    if (
      expiry !== null &&
      (!Number.isInteger(expiry) || expiry < 1 || expiry > 3650)
    ) {
      errs.expiry = t('settings.expiryInvalid')
    } else if (expiry !== settings.defaultExpiryDays) {
      body.defaultExpiryDays = expiry
    }

    const quota = parseGb(form.quotaGb)

    if (quota === null) {
      errs.quotaGb = t('settings.sizeInvalid')
    } else if (quota !== settings.defaultQuotaBytes) {
      body.defaultQuotaBytes = quota
    }

    const cap = parseGb(form.capGb)

    if (cap === null) {
      errs.capGb = t('settings.sizeInvalid')
    } else if (cap !== settings.instanceCapBytes) {
      body.instanceCapBytes = cap
    }

    const tz = form.zipTimezone.trim()

    try {
      new Intl.DateTimeFormat('en', { timeZone: tz })

      if (tz !== settings.zipTimezone) {
        body.zipTimezone = tz
      }
    } catch {
      errs.zipTimezone = t('settings.timezoneInvalid')
    }

    if (changedFeatures.length > 0) {
      body.features = Object.fromEntries(
        changedFeatures.map((f) => [f.id, !f.enabled])
      )
    }

    setErrors(errs)

    if (Object.keys(errs).length > 0) {
      const first = Object.keys(errs)[0]
      document.getElementById(`${id}-${first}`)?.focus()

      return
    }

    if (Object.keys(body).length === 0) {
      setEdits({})
      showToast(t('toast.saved'))

      return
    }

    setSaving(true)

    try {
      settingsSaved(await api.updateSettings(body))
      setEdits({})
      setFeatureEdits({})
      showToast(t('toast.saved'))
    } catch (err) {
      if (handleOwnerError(err)) {
        return
      }

      const f = (err as { details?: Record<string, unknown> })?.details?.field
      const local = typeof f === 'string' ? SERVER_FIELD[f] : undefined

      if (local) {
        setErrors({ [local]: errorText(errorCodeOf(err)) })
      }

      showToast(t('toast.saveFailed'), { tone: 'danger' })
    } finally {
      setSaving(false)
    }
  }

  const onLogo = async (e: TargetedEvent<HTMLInputElement>) => {
    const file = e.currentTarget.files?.[0]
    e.currentTarget.value = ''

    if (!file) {
      return
    }

    setLogoError(null)

    if (!(LOGO_CONTENT_TYPES as readonly string[]).includes(file.type)) {
      setLogoError(errorText('LOGO_INVALID'))

      return
    }

    if (file.size > MAX_LOGO_BYTES) {
      setLogoError(errorText('LOGO_TOO_LARGE'))

      return
    }

    setLogoBusy(true)

    try {
      settingsSaved(await api.uploadLogo(file))
    } catch (err) {
      if (handleOwnerError(err)) {
        return
      }

      setLogoError(errorText(errorCodeOf(err)))
    } finally {
      setLogoBusy(false)
    }
  }

  const removeLogo = async () => {
    setLogoBusy(true)
    setLogoError(null)

    try {
      settingsSaved(await api.deleteLogo())
    } catch (err) {
      if (handleOwnerError(err)) {
        return
      }

      setLogoError(errorText(errorCodeOf(err)))
    } finally {
      setLogoBusy(false)
    }
  }

  const fieldProps = (k: FieldName) => ({
    id: `${id}-${k}`,
    name: k,
    'aria-invalid': errors[k] ? ('true' as const) : undefined,
    'aria-describedby': errors[k] ? `${id}-${k}-err` : `${id}-${k}-hint`
  })

  const fieldMsg = (k: FieldName, hint?: string) =>
    errors[k] ? (
      <FieldError id={`${id}-${k}-err`}>{errors[k]!}</FieldError>
    ) : hint ? (
      <p id={`${id}-${k}-hint`} class={field.hint}>
        {hint}
      </p>
    ) : null

  const usage = settings.usage
  const usedTotal = usage.usedBytes + usage.reservedBytes

  const ratio =
    settings.instanceCapBytes > 0 ? usedTotal / settings.instanceCapBytes : 0

  const expiryOptions: number[] = [...EXPIRY_PRESETS]

  if (
    settings.defaultExpiryDays !== null &&
    !expiryOptions.includes(settings.defaultExpiryDays)
  ) {
    expiryOptions.push(settings.defaultExpiryDays)
    expiryOptions.sort((a, b) => a - b)
  }

  const accentPreview = form.accentColor.trim().toLowerCase()

  const gbSuffix = (
    <span class="pointer-events-none absolute inset-y-0 right-3 flex items-center text-base/6 text-muted sm:text-sm/6">
      GB
    </span>
  )

  return (
    <div class={container}>
      <div class={page}>
        <h1 class={titlePage}>{t('settings.title')}</h1>

        <form class="flex flex-col gap-10" onSubmit={save} noValidate>
          <Section
            id={`${id}-team`}
            title={t('team.title')}
            desc={t('team.settingsDesc')}
          >
            <Link
              href={TEAM_PATH}
              class={`${btn.secondary} self-start`}
              data-testid="settings-team"
            >
              {t('team.manage')}
            </Link>
          </Section>

          <Section
            id={`${id}-s1`}
            title={t('settings.branding')}
            desc={t('settings.brandingDesc')}
          >
            <div class={`${field.group} max-w-md`}>
              <label class={field.label} for={`${id}-displayName`}>
                {t('settings.displayName')}
              </label>
              <input
                type="text"
                class={field.input}
                value={form.displayName}
                maxLength={100}
                onInput={(e) => set('displayName', e.currentTarget.value)}
                data-testid="settings-display-name"
                autocomplete="organization"
                {...fieldProps('displayName')}
              />
              {fieldMsg('displayName', t('settings.displayNameHint'))}
            </div>

            <div class={`${field.group} max-w-md`}>
              <span class={field.label} id={`${id}-logo-label`}>
                {t('settings.logo')}
              </span>
              <div class="flex flex-wrap items-center gap-3">
                {settings.logoUrl ? (
                  <div class="flex size-14 shrink-0 items-center justify-center rounded-control bg-sunken p-2">
                    <img
                      src={settings.logoUrl}
                      alt={t('settings.logoCurrent')}
                      class="max-h-full max-w-full object-contain"
                    />
                  </div>
                ) : (
                  <p class={credit}>{t('settings.logoNone')}</p>
                )}
                <input
                  ref={logoInput}
                  type="file"
                  name="logo"
                  accept={LOGO_CONTENT_TYPES.join(',')}
                  class="sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  aria-labelledby={`${id}-logo-label`}
                  onChange={onLogo}
                />
                <div class="flex flex-wrap gap-2">
                  <button
                    type="button"
                    class={btnSm.secondary}
                    onClick={() => logoInput.current?.click()}
                    disabled={logoBusy}
                    aria-describedby={`${id}-logo-hint`}
                  >
                    {settings.logoUrl
                      ? t('settings.logoReplace')
                      : t('settings.logoUpload')}
                  </button>
                  {settings.logoUrl && (
                    <button
                      type="button"
                      class={btnSm.dangerGhost}
                      onClick={removeLogo}
                      disabled={logoBusy}
                    >
                      {t('settings.logoRemove')}
                    </button>
                  )}
                </div>
              </div>
              {logoError ? (
                <FieldError>{logoError}</FieldError>
              ) : (
                <p id={`${id}-logo-hint`} class={field.hint}>
                  {t('settings.logoHint', {
                    max: `${MAX_LOGO_BYTES / 1024} KB`
                  })}
                </p>
              )}
            </div>

            <div class={`${field.group} max-w-md`}>
              <label class={field.label} for={`${id}-accentColor`}>
                {t('settings.accent')}
              </label>
              <div class="flex flex-wrap items-center gap-3">
                <input
                  type="color"
                  name="accent-picker"
                  class={`size-9 shrink-0 cursor-pointer appearance-none rounded-control bg-surface p-1 ring-1 ring-line-strong ring-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus dark:bg-white/5 [&::-moz-color-swatch]:rounded-sm [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:rounded-sm [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0`}
                  value={
                    isHexColor(form.accentColor)
                      ? form.accentColor
                      : settings.accentColor
                  }
                  onInput={(e) => set('accentColor', e.currentTarget.value)}
                  aria-label={t('settings.accentPicker')}
                />
                <div class="w-32">
                  <input
                    type="text"
                    class={field.inputMono}
                    value={form.accentColor}
                    maxLength={7}
                    spellcheck={false}
                    autocomplete="off"
                    onInput={(e) => set('accentColor', e.currentTarget.value)}
                    data-testid="settings-accent"
                    {...fieldProps('accentColor')}
                  />
                </div>
                <AccentPreview hex={accentPreview} />
              </div>
              {fieldMsg('accentColor', t('settings.accentHint'))}
            </div>
          </Section>

          <Section
            id={`${id}-s2`}
            title={t('settings.defaults')}
            desc={t('settings.defaultsDesc')}
          >
            <div class={`${field.group} max-w-md`}>
              <label class={field.label} for={`${id}-expiry`}>
                {t('settings.defaultExpiry')}
              </label>
              <Select
                class="w-full"
                value={form.expiry}
                onValue={(v) => set('expiry', v)}
                invalid={!!errors.expiry}
                {...fieldProps('expiry')}
              >
                {expiryOptions.map((d) => (
                  <option key={d} value={String(d)}>
                    {t('expiry.days', { days: d })}
                  </option>
                ))}
                <option value="never">{t('expiry.never')}</option>
              </Select>
              {fieldMsg('expiry', t('settings.defaultExpiryHint'))}
            </div>
            <div class={`${field.group} max-w-md`}>
              <label class={field.label} for={`${id}-quotaGb`}>
                {t('settings.defaultQuota')}
              </label>
              <div class="relative w-40">
                <input
                  type="text"
                  inputMode="decimal"
                  class={`${field.input} pr-12 tabular-nums`}
                  value={form.quotaGb}
                  onInput={(e) => set('quotaGb', e.currentTarget.value)}
                  {...fieldProps('quotaGb')}
                />
                {gbSuffix}
              </div>
              {fieldMsg('quotaGb', t('settings.defaultQuotaHint'))}
            </div>
          </Section>

          <Section
            id={`${id}-s3`}
            title={t('settings.instance')}
            desc={t('settings.storageDesc')}
          >
            <div class={`${field.group} max-w-md`}>
              <label class={field.label} for={`${id}-capGb`}>
                {t('settings.instanceCap')}
              </label>
              <div class="relative w-40">
                <input
                  type="text"
                  inputMode="decimal"
                  class={`${field.input} pr-12 tabular-nums`}
                  value={form.capGb}
                  onInput={(e) => set('capGb', e.currentTarget.value)}
                  {...fieldProps('capGb')}
                />
                {gbSuffix}
              </div>
              {fieldMsg('capGb', t('settings.instanceCapHint'))}
            </div>
            <div class={`${field.group} max-w-md`}>
              <label class={field.label} for={`${id}-zipTimezone`}>
                {t('settings.zipTimezone')}
              </label>
              <input
                type="text"
                class={field.input}
                value={form.zipTimezone}
                list={`${id}-zones`}
                spellcheck={false}
                autocomplete="off"
                onInput={(e) => set('zipTimezone', e.currentTarget.value)}
                {...fieldProps('zipTimezone')}
              />
              <datalist id={`${id}-zones`}>
                {zones.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
              {fieldMsg('zipTimezone', t('settings.zipTimezoneHint'))}
            </div>
            <div class="flex max-w-md flex-col gap-3">
              <h3 class={field.label}>{t('settings.usageTitle')}</h3>
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-base/6 sm:text-sm/6">
                <dt class="truncate font-medium text-ink">
                  {t('settings.usageStored')}
                </dt>
                <dd class="text-muted tabular-nums">
                  {formatBytes(usage.usedBytes)}
                </dd>
                <dt class="truncate font-medium text-ink">
                  {t('settings.usageReserved')}
                </dt>
                <dd class="text-muted tabular-nums">
                  {formatBytes(usage.reservedBytes)}
                </dd>
                <dt class="truncate font-medium text-ink">
                  {t('settings.usageLimit')}
                </dt>
                <dd class="text-muted tabular-nums">
                  {formatBytes(settings.instanceCapBytes)}
                </dd>
                <dt class="truncate font-medium text-ink">
                  {t('settings.usageFolders')}
                </dt>
                <dd class="text-muted tabular-nums">
                  {formatNumber(usage.folderCount)}
                </dd>
              </dl>
              {showMeter(ratio) && (
                <ProgressBar
                  meter
                  value={ratio}
                  tone={meterTone(ratio)}
                  label={t('dashboard.instanceUsage')}
                  valueText={t('common.ofTotal', {
                    done: formatBytes(usedTotal),
                    total: formatBytes(settings.instanceCapBytes)
                  })}
                />
              )}
            </div>
            <StorageCost />
          </Section>

          {(['sharing', 'signIn', 'notifications'] as const).map((group) => (
            <Section
              key={group}
              id={`${id}-${group}`}
              title={t(`settings.${group}`)}
              desc={t(`settings.${group}Desc`)}
            >
              <FeatureSwitches
                features={settings.features.filter(
                  (f) => FEATURE_GROUP[f.id] === group
                )}
                edits={featureEdits}
                onEdit={(feature, enabled) =>
                  setFeatureEdits({ ...featureEdits, [feature]: enabled })
                }
              />
            </Section>
          ))}

          <div
            class={`flex items-center justify-end gap-3 border-t border-line ${dirty ? 'sticky bottom-0 z-10 bg-paper/95 py-3 backdrop-blur-sm' : 'pt-6'}`}
          >
            {dirty && (
              <>
                <p class={`${credit} min-w-0 flex-1`} role="status">
                  {t('settings.unsaved')}
                </p>
                <button
                  type="button"
                  class={btn.ghost}
                  onClick={discard}
                  disabled={saving}
                >
                  {t('settings.discard')}
                </button>
              </>
            )}
            <button
              type="submit"
              class={btn.primary}
              disabled={saving}
              aria-busy={saving}
              data-testid="settings-save"
            >
              {saving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </form>

        <AppVersion />
      </div>
    </div>
  )
}
