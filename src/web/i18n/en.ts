/**
 * English dictionary — the reference. Keys: dotted, lowercase-camel segments, grouped by screen.
 * Placeholders: {name}. Plurals: "<key>_one" / "<key>_other".
 * Every ErrorCode and ClientErrorCode MUST have an "error.<CODE>" entry (enforced by types below).
 */
import type { AnyErrorCode } from '../../shared/api'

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
  'error.LOGIN_DISABLED':
    'Sign-in is not set up yet. Add the OWNER_PASSWORD secret in the Cloudflare dashboard.',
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
  'error.FILE_NOT_YOURS':
    'You can only delete files you uploaded from this browser.',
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
  'nav.settings': 'Settings',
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
  'login.subtitle': 'Sign in to manage your transfer folders.',
  'login.password': 'Password',
  'login.passwordRequired': 'Please enter the password.',
  'login.submit': 'Sign in',
  'login.signingIn': 'Signing in…',
  'login.rateLimited': 'Too many attempts. Please try again in {minutes} min.',
  'login.setupTitle': 'Sign-in is not set up',
  'login.setupStep1':
    'Open the Cloudflare dashboard and go to Workers & Pages → this Worker.',
  'login.setupStep2':
    'Under Settings → Variables and Secrets, add a secret named',
  'login.setupStep3':
    'Use a long passphrase (at least 12 characters) and deploy.',
  'login.setupStep4': 'Reload this page and sign in.',
  'login.setupSecure':
    'Until then nobody can sign in. Share links that already exist keep working.',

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
  'dashboard.extend': 'Extend…',
  'dashboard.extendFor': 'Extend {name}',
  'dashboard.extendTitle': 'Expiry of “{name}”',
  'dashboard.extendExpiredBody':
    'This folder has expired. Its files are deleted automatically within a few hours unless you extend it now.',
  'dashboard.extendLabel': 'New expiry',
  'dashboard.deleteFor': 'Delete {name}',
  'dashboard.emptyTitle': 'No transfer folders yet',
  'dashboard.emptyBody': 'Create a folder and share its link.',

  'newFolder.title': 'New folder',
  'newFolder.name': 'Name',
  'newFolder.namePlaceholder': 'e.g. Project X – rough cut',
  'newFolder.nameHint': 'Anyone with the link sees this name.',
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
  'newFolder.createdTitle': 'Link ready',
  'newFolder.createdBody':
    'Share this link to “{name}”. Anyone with the link can upload and download files in this folder.',
  'newFolder.linkLabel': 'Share link',
  'newFolder.linkHint': 'The link works until {date}.',
  'newFolder.linkHintNever': 'The link does not expire.',
  'newFolder.openFolder': 'Open folder',
  'newFolder.linkHelp': 'Check the address below before you send it.',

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
  'attention.byOwner': 'from {ownerName}',
  'attention.byYou': 'from you',
  'attention.cancel': 'Discard',
  'attention.cancelLabel': 'Discard the unfinished upload of {name}',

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
  'progress.doneOwner': 'Anyone with the link can see the files now.',
  'progress.nextStep.rename': 'Rename the file and send it again.',
  'progress.nextStep.space': 'Please ask {ownerName} for more space.',
  'progress.nextStep.spaceOwner': 'Delete files to make space.',
  'progress.status.offline': 'Offline. Continues automatically.',

  'ownerFiles.title': 'Shared with you',
  'ownerFiles.titleOwner': 'From you',
  'ownerFiles.titleNamed': 'From {ownerName}',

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

  'files.title': 'Files',
  'files.empty': 'No files yet. Drop files above to send them.',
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
  'files.byYou': 'You',
  'files.byOwner': 'The sender',
  'files.byLink': 'Via the link',
  'files.renamed': 'renamed',
  'files.renamedFrom': 'Uploaded as',
  'files.renamedHint':
    'Uploaded as “{name}”. A different file already had that name, so this one was renamed.',
  'files.copyChecksum': 'Copy SHA-256',
  'files.copyCrc': 'Copy CRC-32',
  'files.delete': 'Delete',
  'files.deleteLabel': 'Delete {name}',
  'files.deleteTitle': 'Delete “{name}”?',
  'files.deleteBody':
    '“{path}” is deleted permanently for everyone with the link.',
  'files.deleteConfirm': 'Delete file',
  'files.deleteFolderLabel': 'Delete folder {name}',
  'files.deleteFolderBody_one':
    '{count} file ({size}) in “{path}” is deleted permanently for everyone with the link.',
  'files.deleteFolderBody_other':
    '{count} files ({size}) in “{path}” are deleted permanently for everyone with the link.',
  'files.deleteFolderPartBody_one':
    '{count} file ({size}) in “{path}” is deleted permanently for everyone with the link. Other files in this folder stay.',
  'files.deleteFolderPartBody_other':
    '{count} files ({size}) in “{path}” are deleted permanently for everyone with the link. Other files in this folder stay.',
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
  'notFound.home': 'Go to start'
} as const

export type MessageKey = keyof typeof en
