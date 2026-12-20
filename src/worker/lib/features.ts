/** Which optional features are switched on and can work on this instance. */
import type { FeatureDto } from '../../shared/api'
import {
  FEATURE_IDS,
  FEATURES,
  type FeatureId,
  type FeatureRequirement,
  type FeatureUnavailableReason
} from '../../shared/features'
import type { Settings } from '../db'
import type { Env } from '../env'
import { emailUnavailable } from './email'

const CHECKS: Partial<
  Record<FeatureRequirement, (env: Env) => FeatureUnavailableReason | null>
> = { emailBinding: emailUnavailable }

function unavailableReason(
  env: Env,
  id: FeatureId
): FeatureUnavailableReason | null {
  for (const requirement of FEATURES[id].requires) {
    const reason = CHECKS[requirement]?.(env)

    if (reason) {
      return reason
    }
  }

  return null
}

export function featureList(env: Env, settings: Settings): FeatureDto[] {
  return FEATURE_IDS.map((id) => ({
    id,
    enabled: settings.features[id] ?? FEATURES[id].default,
    requires: [...FEATURES[id].requires],
    unavailableReason: unavailableReason(env, id)
  }))
}

/** Switched on, and everything it needs is there. */
export function featureActive(
  env: Env,
  settings: Pick<Settings, 'features'>,
  id: FeatureId
): boolean {
  return (
    (settings.features[id] ?? FEATURES[id].default) &&
    unavailableReason(env, id) === null
  )
}
