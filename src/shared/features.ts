/**
 * Every optional feature. The owner switches them in Settings (stored in settings.features); a feature
 * that was never switched has its `default`. The docs' table of requirements comes from here too.
 */

export const FEATURE_REQUIREMENTS = {
  /** Cannot be detected at runtime: shown as a note next to the switch. */
  workersPaid: { label: 'Workers Paid plan' },
  /** Detected: the feature is unavailable without it. */
  emailBinding: { label: 'Email sending set up on your own domain' }
} as const

export type FeatureRequirement = keyof typeof FEATURE_REQUIREMENTS

interface FeatureDefinition {
  label: string
  requires: readonly FeatureRequirement[]
  default: boolean
}

export const FEATURES = {
  /** Each folder has its own switch. Off here: every folder opens only for people it is shared with. */
  anyoneWithLink: {
    label: 'Open folders for anyone with the link',
    requires: [],
    default: true
  },
  /** Off by default: hashing a password takes more CPU time than the Free plan allows. */
  passwordSignIn: {
    label: 'Sign in with email and password',
    requires: ['workersPaid'],
    default: false
  },
  magicLink: {
    label: 'Sign in with an emailed link',
    requires: ['emailBinding'],
    default: true
  },
  notifications: {
    label: 'Email people when new files arrive',
    requires: ['emailBinding'],
    default: true
  }
} as const satisfies Record<string, FeatureDefinition>

export type FeatureId = keyof typeof FEATURES

export const FEATURE_IDS = Object.keys(FEATURES) as [FeatureId, ...FeatureId[]]

/** Why a feature cannot be used right now, whatever its switch says. */
export type FeatureUnavailableReason =
  | 'EMAIL_BINDING_MISSING'
  | 'EMAIL_FROM_MISSING'
