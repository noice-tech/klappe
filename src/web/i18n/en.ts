/**
 * English dictionary — the reference. Keys: dotted, lowercase-camel segments, grouped by screen.
 * Placeholders: {name}. Plurals: "<key>_one" / "<key>_other".
 * Every ErrorCode and ClientErrorCode MUST have an "error.<CODE>" entry (enforced by types below).
 */
import type { AnyErrorCode } from '../../shared/api'
import {
  FEATURES,
  type FeatureId,
  type FeatureUnavailableReason
} from '../../shared/features'

const errors = {
  'error.BAD_REQUEST':
    'Something about this request was not right. Please reload the page and try again.',
  'error.NOT_FOUND': 'Not found.',
  'error.FORBIDDEN_ORIGIN':
    'This request came from another site and was blocked.',
  'error.PAYLOAD_TOO_LARGE': 'That is too large to send.',
  'error.RATE_LIMITED':
    'Too many attempts. Please wait a few minutes and try again.',
  'error.INTERNAL': 'Something went wrong on the server. Please try again.',
  'error.STORAGE_ERROR': 'The storage service did not respond. Retrying…',
  'error.DAILY_LIMIT':
    'The free daily database allowance is used up. Transfers continue automatically after midnight (UTC).',
  'error.ZIP_CHANGED':
    'The folder changed since this download started. Please start the download again.',
  'error.UNAUTHORIZED': 'Please sign in again.',
  'error.FORBIDDEN': 'Your account isn’t allowed to do this.',
  'error.NO_ACCESS':
    'This folder isn’t shared with you. Please ask the person who shared it.',
  'error.ALREADY_ON_TEAM':
    'This person is on the team and can already open every folder.',
  'error.LAST_OWNER':
    'At least one owner has to remain. Make someone else an owner first.',
  'error.AUTH_NOT_CONFIGURED':
    'Sign-in is not set up yet. Add the BETTER_AUTH_SECRET secret (at least 32 characters) in the Cloudflare dashboard.',
  'error.FEATURE_DISABLED': 'This is switched off on this instance.',
  'error.INVALID_TOKEN':
    'This link was already used or has expired. Please ask for a new one.',
  'error.LOGIN_DISABLED':
    'Sign-in is not set up yet. Add the OWNER_PASSWORD secret in the Cloudflare dashboard.',
  'error.OWNER_PASSWORD_RETIRED':
    'This owner password stopped working when its owner was removed or got another role. Set a new OWNER_PASSWORD in the Cloudflare dashboard.',
  'error.INVALID_EMAIL_OR_PASSWORD':
    'Email or password is not correct. Please try again.',
  'error.PASSWORD_TOO_SHORT': 'Please use at least 8 characters.',
  'error.PASSWORD_TOO_LONG': 'Please use at most 128 characters.',
  'error.PASSWORD_ALREADY_SET':
    'You already have a password. Please reload the page to change it.',
  'error.OWNER_EMAIL_MISSING':
    'You need an email address before you can set a password. Add the OWNER_EMAIL variable in the Cloudflare dashboard, then sign in again.',
  'error.INVALID_PASSWORD': 'That password is not correct.',
  'error.LINK_INVALID':
    'This transfer has expired or the link is wrong. Please ask whoever sent you the link for a new one.',
  'error.INVALID_PATH': 'This file name or folder path cannot be stored.',
  'error.FILE_TOO_LARGE': 'This file is larger than the maximum of {max}.',
  'error.QUOTA_FOLDER': 'This transfer folder is full.',
  'error.QUOTA_INSTANCE': 'Storage is full.',
  'error.UPLOAD_NOT_FOUND':
    'This upload was cancelled or cleaned up. It will start again.',
  'error.UPLOAD_STORAGE_EXPIRED':
    'This unfinished upload was too old and has to start again.',
  'error.PART_OUT_OF_RANGE': 'Upload error (part number). Retrying…',
  'error.PART_SIZE_MISMATCH': 'Upload error (part size). Retrying…',
  'error.PART_HASH_MISMATCH': 'Data arrived damaged. Retrying…',
  'error.PARTS_MISSING': 'Some parts are still missing. Retrying…',
  'error.FILE_NOT_FOUND': 'This file is no longer available.',
  'error.COMMENT_NOT_FOUND': 'This comment no longer exists.',
  'error.FILE_NOT_YOURS': 'You can only delete files you uploaded yourself.',
  'error.DIR_NOT_FOUND':
    'This folder is no longer there. It was renamed, moved or deleted.',
  'error.DIR_BUSY':
    'Files are being uploaded into this folder, or one has only just arrived. Wait a moment or discard the unfinished uploads, then try again.',
  'error.NAME_TAKEN': 'There is already a file or folder with this name.',
  'error.DIR_INTO_ITSELF': 'A folder can’t be moved into itself.',
  'error.ZIP_ARCHIVE_NOT_FOUND':
    'This download changed. Please reload the page.',
  'error.LOGO_INVALID': 'Please use a PNG, JPEG or WebP image.',
  'error.LOGO_TOO_LARGE': 'The logo must be smaller than 512 KB.',
  'error.NETWORK': 'Connection lost. Retrying when you are back online…',
  'error.FILE_CHANGED':
    'This file changed on your disk after you selected it. Please select it again.',
  'error.FILE_UNREADABLE': 'This file could not be read from your disk.',
  'error.DISK_WRITE_FAILED':
    'Could not write to the chosen folder (disk full or no permission).',
  'error.PERMISSION_DENIED': 'Permission to the chosen folder was not granted.',
  'error.UNKNOWN': 'Something went wrong.'
} satisfies Record<`error.${AnyErrorCode}`, string>

const features = {
  'feature.passwordSignIn': FEATURES.passwordSignIn.label,
  'feature.magicLink': FEATURES.magicLink.label,
  'feature.anyoneWithLink': FEATURES.anyoneWithLink.label,
  'feature.notifications': FEATURES.notifications.label,
  'featureHint.passwordSignIn':
    'Everyone sets their own password on the account page.',
  'featureHint.magicLink':
    'Klappe emails a link that works once, for 15 minutes.',
  'featureHint.anyoneWithLink':
    'You decide for each folder. Switched off here, every folder opens only for people it is shared with, links you already sent included. Switch it on again and each folder is as before.',
  'featureHint.notifications':
    'One email a few minutes after an upload, to the team and to the guests of the folder. Everyone can turn it off for themselves.',
  'featureUnavailable.EMAIL_BINDING_MISSING':
    'This instance has no email binding. Add "send_email" to wrangler.jsonc and deploy again.',
  'featureUnavailable.EMAIL_FROM_MISSING':
    'Email is not set up. Add the EMAIL_FROM variable in the Cloudflare dashboard; it needs your own domain. The setup guide shows how.'
} satisfies Record<
  | `feature.${FeatureId}`
  | `featureHint.${FeatureId}`
  | `featureUnavailable.${FeatureUnavailableReason}`,
  string
>

export const en = {
  ...errors,

  'app.name': 'Klappe',
  'app.skipToContent': 'Skip to content',
  'app.footer': 'Klappe · private file transfer',

  'lang.en': 'EN',
  'lang.de': 'DE',
  'lang.enName': 'English',
  'lang.deName': 'Deutsch',
  'lang.switchLabel': 'Language',
  'lang.switchTo': 'Language: switch to {language}',

  'nav.label': 'Main',
  'nav.dashboard': 'Folders',
  'nav.shared': 'Shared with you',
  'nav.settings': 'Settings',
  'nav.account': 'Account',
  'nav.logout': 'Sign out',
  'nav.home': 'Homepage',
  'nav.menu': 'Menu',

  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.copy': 'Copy',
  'common.copyLink': 'Copy link',
  'common.copied': 'Copied',
  'common.copyFailed':
    'Couldn’t copy. Please select the text and copy it manually.',
  'common.done': 'Done',
  'common.retry': 'Try again',
  'common.save': 'Save',
  'common.saving': 'Saving…',
  'common.apply': 'Apply',
  'common.loading': 'Loading…',
  'common.working': 'One moment…',
  'common.ofTotal': '{done} of {total}',
  'common.showAll': 'Show all {count}',

  'toast.saved': 'Settings saved.',
  'toast.saveFailed': 'Couldn’t save. Please try again.',
  'toast.notificationsSaved': 'Notifications saved.',
  'toast.nameSaved': 'Name saved.',
  'toast.passwordSaved': 'Password saved.',
  'toast.newLink': 'New link created. The old link no longer works.',
  'toast.folderDeleted': 'Folder deleted.',
  'toast.fileDeleted': 'File deleted.',
  'toast.filesDeleted_one': '{count} file deleted.',
  'toast.filesDeleted_other': '{count} files deleted.',
  'toast.expiryUpdated': 'Expiry updated.',

  'format.perSecond': '{size}/s',
  'format.underMinute': 'less than a minute',
  'format.minutes': 'about {m} min',
  'format.hours': 'about {h} h',
  'format.hoursMinutes': 'about {h} h {m} min',
  'format.days': 'about {d} days',

  'expiry.days': '{days} days',
  'expiry.custom': 'Custom date…',
  'expiry.never': 'Never',
  'expiry.date': 'Date',
  'expiry.dateEcho': 'Expires on {date}.',

  'landing.body':
    'Got a link from {ownerName}? Open it directly. It takes you straight to your folder.',
  'landing.login': 'Sign in',
  'landing.title': 'Private transfer folders',
  'landing.bodyUnnamed':
    'Got a transfer link? Open it directly. It takes you straight to your folder.',

  'login.pageTitle': 'Sign in',
  'login.title': 'Sign in',
  'login.slate': 'Sign in',
  'login.wrongPassword': 'That password isn’t correct. Please try again.',
  'login.back': 'Back to start',
  'login.password': 'Password',
  'login.passwordRequired': 'Please enter the password.',
  'login.email': 'Email',
  'login.emailRequired': 'Please enter your email address.',
  'login.sendLink': 'Email me a sign-in link',
  'login.linkSending': 'Sending…',
  'login.linkSent':
    'If {email} has an account here, a sign-in link is on its way.',
  'login.linkSentHint':
    'It works once, for 15 minutes. Nothing there? Check your spam folder.',
  'login.linkAgain': 'Get a new link',
  'login.linkConfirm': 'Press the button to finish signing in.',
  'login.recover': 'Recover with the owner password',
  'login.ownerPassword': 'Owner password',
  'login.ownerPasswordHint':
    'The OWNER_PASSWORD secret from the Cloudflare dashboard.',
  'login.invitedHint':
    'Were you invited to a folder? Open the link from your invite.',
  'login.withEmail': 'Sign in with email',
  'login.submit': 'Sign in',
  'login.signingIn': 'Signing in…',
  'login.rateLimited': 'Too many attempts. Please try again in {minutes} min.',
  'login.setupTitle': 'Sign-in is not set up',
  'login.setupStep1':
    'Open the Cloudflare dashboard and go to Workers & Pages → this Worker.',
  'login.setupStep2':
    'Under Settings → Variables and Secrets, add as a secret and deploy:',
  'login.setupOwnerPassword': 'a long passphrase with at least 12 characters',
  'login.setupAuthSecret':
    'at least 32 random characters, for example from a password manager',
  'login.setupStep3': 'Reload this page and sign in.',
  'login.setupSecure':
    'Until then nobody can sign in. Folders that anyone with the link can open keep working.',

  'dashboard.pageTitle': 'Folders',
  'dashboard.title': 'Transfer folders',
  'dashboard.newFolder': 'New folder',
  'dashboard.usage': '{used} of {cap} used',
  'dashboard.usageStored': '{size} stored',
  'dashboard.usageReserved': '{size} reserved',
  'dashboard.usageCap': '{size} limit',
  'dashboard.instanceFull': 'Storage is {pct} full.',
  'dashboard.instanceUsage': 'Storage used',
  'dashboard.folderCount_one': '{count} folder',
  'dashboard.folderCount_other': '{count} folders',
  'dashboard.tableCaption': 'Transfer folders, most recently active first',
  'dashboard.colName': 'Folder',
  'dashboard.colSize': 'Size',
  'dashboard.colActivity': 'Last activity',
  'dashboard.colExpires': 'Expires',
  'dashboard.colActions': 'Actions',
  'dashboard.updated': 'updated {date}',
  'dashboard.createdBy': 'created by {name}',
  'dashboard.changedBy': 'changed by {name}',
  /** Stands for {name} in the two above. */
  'dashboard.byFormer': 'a former team member',
  'dashboard.expiresIn_one': 'in {count} day',
  'dashboard.expiresIn_other': 'in {count} days',
  'dashboard.never': 'Never',
  'dashboard.expiresOn': 'Expires {date}',
  'dashboard.neverExpires': 'Never expires',
  'dashboard.percentFull': '{pct} full',
  'dashboard.full': 'Full',
  'dashboard.storedOf': '{size} of {quota}',
  'dashboard.files_one': '{count} file',
  'dashboard.files_other': '{count} files',
  'dashboard.unfinished_one': '{count} unfinished upload',
  'dashboard.unfinished_other': '{count} unfinished uploads',
  'dashboard.usageLabel': 'Storage used by {name}',
  'dashboard.expired': 'Expired',
  'dashboard.copyLinkFor': 'Copy link to {name}',
  'dashboard.open': 'Open',
  'dashboard.openFolder': 'Open {name}',
  'dashboard.shareFolder': 'Share {name}',
  'dashboard.extend': 'Extend…',
  'dashboard.extendFor': 'Extend {name}',
  'dashboard.extendTitle': 'Expiry of “{name}”',
  'dashboard.extendExpiredBody':
    'This folder has expired. Its files are deleted automatically within a few hours unless you extend it now.',
  'dashboard.extendLabel': 'New expiry',
  'dashboard.deleteFor': 'Delete {name}',
  'dashboard.emptyTitle': 'No transfer folders yet',
  'dashboard.emptyBody':
    'Create a folder, then invite people or send its link.',

  'newFolder.title': 'New folder',
  'newFolder.name': 'Name',
  'newFolder.namePlaceholder': 'e.g. Project X – rough cut',
  'newFolder.nameHint': 'Everyone who can open the folder sees this name.',
  'newFolder.nameRequired': 'Please enter a name.',
  'newFolder.nameTooLong': 'The name can have at most 200 characters.',
  'newFolder.expiry': 'Link expires after',
  'newFolder.dateRequired': 'Please choose a date.',
  'newFolder.dateInPast': 'Please choose a date in the future.',
  'newFolder.showSlug': 'Show the folder name in the link',
  'newFolder.showSlugHint':
    'Turn this off to hide the folder name from the link.',
  'newFolder.create': 'Create folder',
  'newFolder.creating': 'Creating…',
  'newFolder.createdTitle': 'Folder created',
  'newFolder.createdBody':
    'Share this link to “{name}”. Anyone with the link can upload and download files in this folder.',
  'newFolder.createdClosed':
    'Only your team can open “{name}” so far. Invite the people you want to share it with.',
  'newFolder.invite': 'Invite people',
  'newFolder.linkLabel': 'Link to the folder',
  'newFolder.linkHint': 'The link works until {date}.',
  'newFolder.linkHintNever': 'The link does not expire.',
  'newFolder.openFolder': 'Open folder',

  'settings.pageTitle': 'Settings',
  'settings.title': 'Settings',
  'settings.back': 'Back to dashboard',
  'settings.branding': 'Appearance',
  'settings.brandingDesc': 'What people see when they open your links.',
  'settings.displayName': 'Your name',
  'settings.displayNameHint':
    'Shown at the top of every page and in the browser tab.',
  'settings.nameTooLong': 'The name can have at most 100 characters.',
  'settings.accent': 'Accent color',
  'settings.accentPicker': 'Pick accent color',
  'settings.accentHint': 'Hex value, for example #b4532a.',
  'settings.accentInvalid': 'Please enter a color like #b4532a.',
  'settings.logo': 'Logo',
  'settings.logoCurrent': 'Current logo',
  'settings.logoNone': 'No logo yet.',
  'settings.logoUpload': 'Upload logo',
  'settings.logoReplace': 'Replace logo',
  'settings.logoRemove': 'Remove',
  'settings.logoHint': 'PNG, JPEG or WebP. Up to {max}.',
  'settings.defaults': 'New folders',
  'settings.defaultsDesc': 'Defaults for folders you create.',
  'settings.defaultExpiry': 'Default expiry',
  'settings.defaultExpiryHint': 'Preselected in the New folder dialog.',
  'settings.expiryInvalid': 'Please choose between 1 and 3650 days.',
  'settings.defaultQuota': 'Storage limit per folder',
  'settings.defaultQuotaHint': 'Applies to folders created from now on.',
  'settings.sizeInvalid': 'Please enter a size greater than 0.',
  'settings.instance': 'Storage',
  'settings.storageDesc': 'Limits for this Klappe instance.',
  'settings.instanceCap': 'Total storage limit',
  'settings.instanceCapHint':
    'Uploads stop when all folders together reach this size.',
  'settings.zipTimezone': 'Time zone for ZIP downloads',
  'settings.zipTimezoneHint':
    'File dates inside ZIP archives use this time zone.',
  'settings.timezoneInvalid':
    'Please enter a valid time zone, e.g. Europe/Berlin.',
  'settings.usageLine':
    '{used} stored, {reserved} reserved by unfinished uploads, limit {cap}',
  'settings.costTitle': 'Estimated storage cost',
  'settings.costTotal': 'Total storage used',
  'settings.costMonthly': 'Cost per month',
  'settings.costAbout': 'about {usd}',
  'settings.costAfterExpiry': 'Without expiring folders',
  'settings.costHint':
    'This is an estimate: Cloudflare charges {price} per GB stored for a month, and the first {free} GB are free. Requests and other Cloudflare charges are not included, and everything else in your Cloudflare account shares the free {free} GB.',
  'settings.costPriceChange':
    'The price rises from {old} to {new}: on 1 January 2027 for new R2 subscriptions, on 15 March 2027 for older ones.',
  'settings.costPricing': 'R2 pricing',
  'settings.saved': 'Saved.',
  'settings.unsaved': 'Unsaved changes',
  'settings.discard': 'Discard',
  'settings.accentPreview': 'Preview',
  'settings.usageStored': 'Stored',
  'settings.usageReserved': 'Reserved by unfinished uploads',
  'settings.usageLimit': 'Limit',
  'settings.usageFolders': 'Folders',
  'settings.usageTitle': 'Current usage',
  'settings.signIn': 'Sign-in',
  'settings.signInDesc':
    'How people sign in. The owner password always works too.',
  'settings.featureUnavailable': 'Unavailable',
  'settings.featureWorkersPaid':
    'Needs the Workers Paid plan. Klappe can’t check your plan: on the free plan, signing in with a password can fail.',
  'settings.sharing': 'Sharing',
  'settings.sharingDesc': 'Who can open your folders.',
  ...features,
  'settings.notifications': 'Notifications',
  'settings.notificationsDesc': 'Emails that Klappe sends by itself.',

  'account.title': 'Account',
  'account.profile': 'Profile',
  'account.profileDesc': 'Your name and the address you sign in with.',
  'account.name': 'Name',
  'account.nameSave': 'Save name',
  'account.email': 'Email',
  'account.emailNone': 'No email address yet',
  'account.emailHint':
    'The owner’s address is the OWNER_EMAIL variable in the Cloudflare dashboard. A change applies the next time you sign in.',
  'account.password': 'Password',
  'account.passwordDesc': 'Set a password to sign in with it and your email.',
  'account.passwordDescChange':
    'A new password signs you out in all other browsers.',
  'account.currentPassword': 'Current password',
  'account.currentRequired': 'Please enter your current password.',
  'account.currentWrong': 'The current password is not correct.',
  'account.forgot': 'Forgot it? Use the owner password',
  'account.useCurrent': 'Use the current password',
  'account.newPassword': 'New password',
  'account.newPasswordHint': 'At least {min} characters.',
  'account.repeatPassword': 'Repeat the new password',
  'account.passwordMismatch': 'The two new passwords are not the same.',
  'account.passwordSet': 'Set password',
  'account.passwordChange': 'Change password',
  'notifications.title': 'Notifications',
  'notifications.desc':
    'One email for everything someone uploads in one go, never for your own uploads.',
  'notifications.label': 'Email me when new files arrive',
  'notifications.hint':
    'Applies to every folder you can open, unless you chose something else in the folder’s menu.',
  'notifications.unavailable.NO_EMAIL':
    'Not available: this Klappe isn’t set up to send emails.',
  'notifications.unavailable.SWITCHED_OFF':
    'Not available: notifications are switched off on this Klappe.',
  'notifications.unavailable.NO_ADDRESS':
    'Not available: your account has no email address yet.',
  'notifications.item': 'Email notifications…',
  'notifications.folderTitle': 'Email notifications',
  'notifications.folderLabel': 'When new files arrive in this folder',
  'notifications.asAccountOn': 'As set in my account (on)',
  'notifications.asAccountOff': 'As set in my account (off)',
  'notifications.on': 'Email me',
  'notifications.off': 'Don’t email me',
  'unsubscribe.title': 'Turn off emails',
  'unsubscribe.body':
    'Press the button and you won’t get emails about new files in this folder any more.',
  'unsubscribe.button': 'Turn off emails for this folder',
  'unsubscribe.done':
    'Done. You won’t get emails about new files in this folder any more.',
  'unsubscribe.back':
    'To turn them on again, open the folder and choose “Email notifications” in its menu.',
  'unsubscribe.invalid':
    'This link doesn’t work any more. Sign in and turn the emails off on your account page.',
  'account.sessions': 'Active sessions',
  'account.sessionsDesc':
    'Browsers where you are signed in. A session ends after a year without a visit.',
  'account.unknownDevice': 'Unknown browser',
  'account.thisDevice': 'This browser',
  'account.sessionDates': 'Signed in {since} · last used {used}',
  'account.signOutEverywhere': 'Sign out everywhere',
  'account.signOutEverywhereTitle': 'Sign out everywhere?',
  'account.signOutEverywhereBody':
    'This ends every session at once, in this browser too.',

  'settings.version': 'Klappe {version}',
  'settings.whatsNew': 'What’s new',

  'share.fileCount_one': '{count} file',
  'share.fileCount_other': '{count} files',
  'share.expiresOn': 'available until {date}',
  'share.expiresNever': 'no expiry date',
  'share.daysLeft_one': 'available for {count} more day',
  'share.daysLeft_other': 'available for {count} more days',
  'share.lastDay': 'available until today',
  'share.almostFull': 'almost full',
  'share.leaveConfirm':
    'Uploads are still running. If you leave this page they stop (you can resume them later). Leave anyway?',
  'share.ownerFallback': 'the sender',

  'ownerBar.label': 'Folder controls',
  'ownerBar.badge': 'You',
  'ownerBar.expiry': 'Expires',
  'ownerBar.expiresOn': 'Expires {date}',
  'ownerBar.expiresNever': 'Never expires',
  'ownerBar.expiryUpdated': 'Expiry updated.',
  'ownerBar.more': 'More actions',
  'ownerBar.linkSettings': 'Link settings',
  'ownerBar.linkSettingsItem': 'Link settings…',
  'ownerBar.deleteFolderItem': 'Delete folder…',
  'ownerBar.newLinkHint':
    'Replace the link with a new one. The current link stops working.',
  'ownerBar.newLinkItem': 'Create new link…',
  'ownerBar.newLink': 'New link',
  'ownerBar.newLinkTitle': 'Create a new link?',
  'ownerBar.newLinkBody':
    'The current link stops working immediately, including download links that were already sent. Files are not affected.',
  'ownerBar.newLinkUploading':
    'Uploads running on this page stop and must be resumed via the new link.',
  'ownerBar.newLinkConfirm': 'Create new link',
  'ownerBar.deleteTitle': 'Delete “{name}”?',
  'ownerBar.deleteBody_one':
    'The folder, its link and {count} file ({size}) are deleted permanently. This cannot be undone.',
  'ownerBar.deleteBody_other':
    'The folder, its link and {count} files ({size}) are deleted permanently. This cannot be undone.',
  'ownerBar.deleteConfirm': 'Delete folder',
  'ownerBar.reserved': '{size} reserved by unfinished uploads',
  'ownerBar.quotaFull': '{pct} of {total} used',

  'drop.title': 'Send files to {ownerName}',
  'drop.titleOwner': 'Add files to this folder',
  'drop.release': 'Drop to send to {ownerName}',
  'drop.chooseFiles': 'Choose files',
  'drop.chooseFolder': 'Choose folder',
  'drop.collecting': 'Reading the selection…',
  'drop.nothingFound':
    'No files found in this selection (empty folders and system files are skipped).',
  'drop.readFailed':
    'The selection could not be read. Please try “Choose files” or “Choose folder”.',
  'drop.unavailable':
    'Uploading is not available in this browser. Please use a current version of Chrome, Edge, Firefox or Safari.',
  'drop.body':
    'Drag files or whole folders here, or choose them below. The folder structure is kept.',
  'drop.bodyTouch': 'Choose the files you want to send.',
  'drop.strip': 'Send more files to {ownerName}.',
  'drop.stripOwner': 'Add more files.',
  'drop.stripDrop': 'You can also drop them anywhere on this page.',
  'drop.releaseOwner': 'Drop to add files',
  'drop.full': 'This folder is full. Please ask {ownerName} for more space.',
  'drop.fullOwner': 'This folder is full. Delete files to make space.',
  'drop.fullInstance':
    'There is no space left for new files. Please ask {ownerName} for more space.',
  'drop.fullInstanceOwner':
    'Your storage limit is reached. Delete files or raise the limit in Settings.',

  'attention.title_one': '{count} file didn’t finish uploading',
  'attention.title_other': '{count} files didn’t finish uploading',
  'attention.body':
    'Nothing is lost. Select {names} again and only the missing parts are sent.',
  'attention.namesAnd': '{names} and {last}',
  'attention.quotedName': '“{name}”',
  'attention.namesMore': '{names} and {count} more',
  'attention.progress': '{done} of {total} received',
  'attention.progressLabel': 'Received so far of {name}',
  'attention.lastActivity': 'last activity {date}',
  'attention.by': 'from {name}',
  'attention.byYou': 'from you',
  'attention.cancel': 'Discard',
  'attention.cancelLabel': 'Discard the unfinished upload of {name}',

  'live.by': '{name} is uploading…',
  'live.team': 'The sender is uploading…',
  'live.you': 'You are uploading this in another tab or on another device…',
  'live.stalled': 'Stalled, last progress {date}',
  'live.count_one': '{count} uploading',
  'live.count_other': '{count} uploading',
  'live.discardTitle': 'Discard the upload of “{name}”?',
  'live.discardBody':
    'What has arrived so far is deleted. If the upload is still running on a slow connection, it starts again from the beginning.',
  'live.announceRunning': 'Files are being uploaded to this folder.',
  'live.announceStalled': 'An upload has stalled.',
  'live.announceDone': 'No uploads in progress.',

  'progress.titlePaused': 'Paused',
  'progress.filesDone': '{done} of {total} files done',
  'progress.failed_one': '{count} failed',
  'progress.failed_other': '{count} failed',
  'progress.overallLabel': 'Upload progress',
  'progress.eta': '{time} left',
  'progress.pause': 'Pause',
  'progress.resume': 'Resume',
  'progress.clearFinished': 'Clear list',
  'progress.offline':
    'You are offline. The upload continues automatically when the connection is back.',
  'progress.keepOpen':
    'Please keep this page open. If it closes, open the link again and select the same files. The upload continues where it stopped.',
  'progress.listLabel': 'Files in this upload',
  'progress.fileLabel': 'Progress of {name}',
  'progress.alreadyThere': '{size} were already on the server',
  'progress.renamed': 'saved as “{name}”',
  'progress.renamedHint':
    'A different file with this name already exists, so this one was saved under a new name. Nothing was overwritten.',
  'progress.cancel': 'Cancel',
  'progress.cancelLabel': 'Cancel upload of {name}',
  'progress.discardRetry': 'Discard and start over',
  'progress.status.queued': 'Waiting',
  'progress.status.hashing': 'Checking file',
  'progress.status.hashingPct': 'Checking file… {pct}%',
  'progress.status.uploading': 'Uploading',
  'progress.status.resuming': 'Resuming',
  'progress.status.finishing': 'Finishing',
  'progress.status.done': 'Done',
  'progress.status.skipped': 'Already there',
  'progress.status.paused': 'Paused',
  'progress.status.retrying': 'Retrying…',
  'progress.status.error': 'Failed',
  'progress.status.cancelled': 'Cancelled',
  'progress.titleActive_one': 'Sending {count} file',
  'progress.titleActive_other': 'Sending {count} files',
  'progress.titleDone_one': 'The file arrived',
  'progress.titleDone_other': 'All {count} files arrived',
  'progress.titlePartial': '{done} of {total} files arrived',
  'progress.doneGuest':
    '{ownerName} can see the files now. You can close this page.',
  'progress.doneOwner':
    'Everyone with access to this folder can see the files now.',
  'progress.nextStep.rename': 'Rename the file and send it again.',
  'progress.nextStep.space': 'Please ask {ownerName} for more space.',
  'progress.nextStep.spaceOwner': 'Delete files to make space.',
  'progress.status.offline': 'Offline. Continues automatically.',

  'ownerFiles.title': 'Shared with you',
  'ownerFiles.titleOwner': 'From you',
  'ownerFiles.titleTeam': 'From your team',
  'ownerFiles.titleNamed': 'From {ownerName}',

  'dirs.new': 'New folder',
  'dirs.create': 'Create folder',
  'dirs.created': 'Folder created.',
  'dirs.path': 'Folder path',
  'dirs.menu': 'More actions for {name}',
  'dirs.expandLabel': 'Contents of {name}',
  'dirs.empty': 'empty',
  'dirs.emptyHere': 'This folder is empty.',
  'dirs.gone':
    'The folder “{name}” is no longer here. It was renamed, moved or deleted.',
  'dirs.nameInvalid':
    'This name can’t be used. Leave out / and \\ and keep it short.',
  'dirs.rename': 'Rename',
  'dirs.renameItem': 'Rename…',
  'dirs.renameTitle': 'Rename “{name}”',
  'dirs.renamed': 'Folder renamed.',
  'dirs.move': 'Move',
  'dirs.moveItem': 'Move…',
  'dirs.moveLabel': 'Move {name}',
  'dirs.moveTitle': 'Move “{name}”',
  'dirs.moveFilesTitle_one': 'Move {count} file',
  'dirs.moveFilesTitle_other': 'Move {count} files',
  'dirs.moveTo': 'To folder',
  'dirs.topLevel': 'Top level',
  'dirs.noTarget':
    'There is no other folder to move this to. Create one first.',
  'dirs.moveTaken':
    '“{name}” already exists in “{folder}”. Nothing is ever replaced, so it was not moved.',
  'dirs.moved': 'Folder moved.',
  'dirs.filesMoved_one': '{count} file moved.',
  'dirs.filesMoved_other': '{count} files moved.',
  'dirs.selectLabel': 'Select {name}',
  'dirs.selection': 'Selected files',
  'dirs.selected_one': '{count} file selected',
  'dirs.selected_other': '{count} files selected',
  'dirs.selectAll': 'Select all files here',
  'dirs.clearSelection': 'Clear selection',
  'dirs.deleteEmptyBody': 'The empty folder “{path}” is deleted.',
  'dirs.newFilesKept':
    'New files arrived in this folder in the meantime, so it stays.',
  'files.downloadFolderSize': 'Download folder · {size}',
  'files.showMore': 'Show {count} more (of {rest})',
  'drop.stripDir': 'Add files to “{folder}”.',
  'drop.releaseDir': 'Drop to add to “{folder}”',

  'video.watchLabel': 'Watch {name}',
  'video.play': 'Play',
  'video.pause': 'Pause',
  'video.mute': 'Mute',
  'video.unmute': 'Unmute',
  'video.fullscreen': 'Full screen',
  'video.exitFullscreen': 'Exit full screen',
  'video.timeline': 'Position in the video',
  'video.unsupported': 'This file can’t be previewed. Download it instead.',
  'video.gone':
    'This video is no longer available. The file was deleted or your access has ended.',
  'video.failed':
    'The video couldn’t be loaded. Check your connection and try again.',

  'comments.title': 'Comments',
  'comments.add': 'Add a comment',
  'comments.at': 'at {time}',
  'comments.useTime': 'Change to {time}',
  'comments.submit': 'Add comment',
  'comments.added': 'Comment added at {time}.',
  'comments.empty': 'No comments yet.',
  'comments.readOnly':
    'To comment, you need to be signed in, and the folder has to be shared with you.',
  'comments.jump': 'Go to {time}',
  'comments.marker_one': 'Comment at {time}',
  'comments.marker_other': '{count} comments from {time}',
  'comments.count_one': '{count} comment',
  'comments.count_other': '{count} comments',
  'comments.edited': 'edited',
  'comments.edit': 'Edit comment at {time}',
  'comments.editLabel': 'Edit comment',
  'comments.delete': 'Delete comment at {time}',
  'comments.deleteTitle': 'Delete this comment?',
  'comments.deleteBody': 'It is deleted for everyone and can’t be restored.',

  'files.title': 'Files',
  'files.empty': 'No files yet. Drop files above to send them.',
  'files.emptyView': 'No files yet.',
  'files.emptyReceived': 'Nothing received yet.',
  'files.downloadAll': 'Download all',
  'files.downloadZip': 'Download as ZIP',
  'files.expandAll': 'Expand all',
  'files.collapseAll': 'Collapse all',
  'files.download': 'Download',
  'files.downloadLabel': 'Download {name}',
  'files.downloadFolder': 'Download folder',
  'files.downloadFolderLabel': 'Download folder {name}',
  'files.details': 'Details',
  'files.detailsLabel': 'Details for {name}',
  'files.path': 'Path',
  'files.size': 'Size',
  'files.bytes': '{count} bytes',
  'files.uploadedAt': 'Uploaded',
  'files.modifiedAt': 'Last modified',
  'files.uploadedBy': 'From',
  'uploader.you': 'You',
  'uploader.youNamed': '{name} (you)',
  'uploader.team': 'The sender',
  'uploader.former': 'Former team member',
  'uploader.guestNamed': '{name} (guest)',
  'uploader.guest': 'A guest',
  'uploader.link': 'Someone with the link',
  'uploader.unverified': 'Someone with the link: “{name}” (not verified)',
  'uploader.nameLabel': 'Your name (optional)',
  'uploader.nameHint': 'Shown on the files you upload, marked as not verified.',
  'files.renamed': 'renamed',
  'files.renamedFrom': 'Uploaded as',
  'files.renamedHint':
    'Uploaded as “{name}”. A different file already had that name, so this one was renamed.',
  'files.copyChecksum': 'Copy SHA-256',
  'files.copyCrc': 'Copy CRC-32',
  'files.delete': 'Delete',
  'files.deleteLabel': 'Delete {name}',
  'files.deleteTitle': 'Delete “{name}”?',
  'files.deleteBody': '“{path}” is deleted permanently for everyone.',
  'files.deleteConfirm': 'Delete file',
  'files.deleteFolderLabel': 'Delete folder {name}',
  'files.deleteFolderBody_one':
    '{count} file ({size}) in “{path}” is deleted permanently for everyone.',
  'files.deleteFolderBody_other':
    '{count} files ({size}) in “{path}” are deleted permanently for everyone.',
  'files.deleteFolderPartBody_one':
    '{count} file ({size}) in “{path}” is deleted permanently for everyone. Other files in this folder stay.',
  'files.deleteFolderPartBody_other':
    '{count} files ({size}) in “{path}” are deleted permanently for everyone. Other files in this folder stay.',
  'files.deleteCount_one': 'Delete {count} file',
  'files.deleteCount_other': 'Delete {count} files',
  'files.downloadAllSize': 'Download all · {size}',
  'files.downloadHint':
    'Saves the folders where you choose and skips files you already have.',

  'download.activeTitle': 'Downloading to “{target}”',
  'download.pausedTitle': 'Download paused',
  'download.doneTitle': 'Saved to “{target}”',
  'download.errorsTitle': 'Download finished with errors',
  'download.cancelledTitle': 'Download cancelled',
  'download.failedTitle': 'Download could not start',
  'download.filesDone': '{done} of {total} files',
  'download.alreadyThere_one': '{count} was already complete',
  'download.alreadyThere_other': '{count} were already complete',
  'download.overallLabel': 'Download progress',
  'download.checking': 'checking',
  'download.pickAgain': 'Choose folder again',
  'download.restart': 'Continue',
  'download.keepOpen':
    'Keep this page open. If it is interrupted, start the same download again: finished files are skipped and partial files continue.',
  'download.leaveConfirm':
    'A download is still running. Leave anyway? You can continue it later.',
  'download.zipPreparing': 'Preparing download…',
  'download.zipTitle': 'ZIP download',
  'download.zipSplitTitle': 'Download in {count} parts',
  'download.zipSingleBody':
    'The download should start automatically. If it doesn’t, use the link below.',
  'download.zipSplitBody':
    'This folder has too many files for one archive, so it is split into parts. Please download each part.',
  'download.zipPart': 'Part {index} of {count}',
  'download.zipRefreshed':
    'The folder has changed. The download links were updated.',
  'download.zipResumeTip':
    'If a download is interrupted, resume it in your browser’s download list.',
  'download.safariTip':
    'Tip for large downloads in Safari: turn off “Open safe files after downloading” in Safari’s settings, otherwise the ZIP is unpacked automatically and needs twice the disk space.',

  'expired.pageTitle': 'Link not available',

  'expired.slate': 'Link not available',
  'expired.title': 'This transfer has expired or the link is wrong',
  'expired.askOwner':
    'Please check the link or ask whoever sent it for a new one.',
  'expired.askOwnerNamed':
    'Please check the link or ask {ownerName} for a new one.',
  'expired.rateLimited':
    'Too many attempts from your connection. Please try again in a few minutes.',

  'notFound.pageTitle': 'Page not found',
  'notFound.title': 'Page not found',
  'notFound.body': 'There is nothing at this address.',
  'notFound.home': 'Go to start',
  'noAccess.slate': 'No access',
  'noAccess.title': 'You don’t have access to this folder',
  'noAccess.ask': 'Please ask the person who shared it to invite you.',
  'noAccess.signedInAs': 'You are signed in as {email}.',
  'noAccess.switch': 'Use another account',
  'shared.title': 'Shared with you',
  'shared.by': 'from {ownerName}',
  'shared.empty': 'No folder is shared with you right now.',
  'invite.pageTitle': 'Invitation',
  'invite.body': 'A folder was shared with you. Press the button to open it.',
  'invite.open': 'Open the folder',
  'invite.invalid':
    'This invite was already used, has expired or was withdrawn. If you have opened it before, sign in. Otherwise ask the person who shared the folder for a new one.',
  'invite.teamBody': 'You are invited to the team. Press the button to accept.',
  'invite.teamOpen': 'Accept the invite',
  'invite.teamInvalid':
    'This invite was already used, has expired or was withdrawn. If you have accepted it before, sign in. Otherwise ask the person who invited you for a new one.',
  'invite.signedIn':
    'You are signed in as {name} in this browser. If the invite is for someone else, opening it signs you out.',
  'invite.signedInTeam':
    'You are signed in as {name} in this browser. Opening the invite uses it up and signs you out. To test it, use a private window.',
  'sharing.open': 'Share',
  'sharing.title': 'Share “{name}”',
  'sharing.email': 'Email',
  'sharing.emailRequired': 'Please enter a valid email address.',
  'sharing.name': 'Name',
  'sharing.role': 'This person can',
  'sharing.roleOption.view': 'View and download',
  'sharing.roleOption.upload': 'View, download and upload',
  'sharing.roleLabel.view': 'Can view',
  'sharing.roleLabel.upload': 'Can upload',
  'sharing.invite': 'Invite',
  'sharing.inviting': 'Inviting…',
  'sharing.sent': 'Invite sent to {email}. The link works once, for 7 days.',
  'sharing.emailFailed': 'The email to {email} couldn’t be sent.',
  'sharing.sendLink': 'Please send this link to {name} yourself.',
  'sharing.sendFolderLink':
    '{name} already has an account here. Please send the link to the folder yourself.',
  'sharing.linkFor': 'Link for {name}',
  'sharing.linkHint':
    'It works once, for 7 days. Whoever opens it first is signed in as this person.',
  'sharing.folderLinkHint':
    'It opens the folder after signing in, for which this person needs a sign-in link by email or a password.',
  'sharing.ownAddressHint':
    'Don’t invite your own address. Add it as the OWNER_EMAIL variable in the Cloudflare dashboard instead.',
  'sharing.sharedWith': 'Shared with',
  'sharing.nobody': 'Nobody yet.',
  'sharing.teamHint': 'Your team can open every folder.',
  'sharing.pending': 'Invited',
  'sharing.inviteExpired': 'Invite expired',
  'sharing.inviteUntil': 'invite works until {date}',
  'sharing.resend': 'Resend',
  'sharing.resendFor': 'Resend the invite to {name}',
  'sharing.cancel': 'Withdraw invite',
  'sharing.cancelFor': 'Withdraw the invite to {name}',
  'sharing.cancelTitle': 'Withdraw the invite to {name}?',
  'sharing.cancelBody': 'The link in the invite stops working immediately.',
  'sharing.remove': 'Remove',
  'sharing.removeFor': 'Remove {name} from this folder',
  'sharing.removeTitle': 'Remove {name}?',
  'sharing.removeBody':
    'This person loses access to this folder immediately. Files they uploaded stay.',
  'sharing.removeOpenBody':
    'This person can still open the folder through its link and upload files until you switch off “Anyone with the link”. Files they uploaded stay.',
  'sharing.anyone': 'Anyone with the link',
  'sharing.anyoneHint':
    'Anyone who has the link can open this folder and upload files, without signing in.',
  'sharing.anyoneOff': 'Switched off for all folders in Settings.',

  'team.title': 'Team',
  'team.settingsDesc': 'Who works with you, and which guests have an account.',
  'team.manage': 'Manage the team',
  'team.invite': 'Invite to the team',
  'team.inviteDesc':
    'For people who work with you. To give someone only certain folders, share the folder with them instead.',
  'team.role': 'Role',
  'team.role.owner': 'Owner',
  'team.role.member': 'Team member',
  'team.role.guest': 'Guest',
  'team.roleOption.owner': 'Owner: also the team, settings and costs',
  'team.roleOption.member': 'Team member: every folder',
  'team.members': 'Owners and team members',
  'team.membersDesc':
    'Everyone here can open and manage every folder. Only owners see this page and the settings.',
  'team.guests': 'Guests',
  'team.guestsDesc':
    'They only open folders that are shared with them, and never see who is on the team.',
  'team.neverSignedIn': 'Never signed in',
  'team.roleFor': 'Role of {name}',
  'team.removeFor': 'Remove {name}',
  'team.newLink': 'New sign-in link',
  'team.newLinkFor': 'New sign-in link for {name}',
  'team.inviteGuest': 'Invite to the team…',
  'team.inviteGuestFor': 'Invite {name} to the team',
  'team.sendAccountLink':
    '{name} already has an account here. Please send this link yourself.',
  'team.accountLinkHint':
    'It works once, for 7 days, and adds this person to the team. After that they sign in as usual.',
  'team.roleTitle': 'Change the role of {name} to “{role}”?',
  'team.roleConfirm': 'Change role',
  'team.roleBody.owner':
    'An owner can do everything, including changing the settings and removing you.',
  'team.roleBody.member':
    'A team member opens and manages every folder, but not the team or the settings. It applies immediately.',
  'team.roleBody.guest':
    'This person can’t open any folder until you share one with them. It applies immediately.',
  'team.removeBody':
    'This person is signed out immediately and their account is deleted. Their folders, files and comments stay, shown as “Former team member”.',
  'team.removeGuestBody':
    'This person is signed out immediately and their account is deleted, with their access to every folder. Their files and comments stay.',
  'team.ownerPasswordEnds':
    'The current owner password stops working too. To be able to recover access, set a new OWNER_PASSWORD in the Cloudflare dashboard.'
} as const

export type MessageKey = keyof typeof en
