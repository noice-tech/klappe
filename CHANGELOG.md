# Changelog

What changed in Klappe, newest first. The version you run is shown at the bottom of **Settings**; if
there is none, you run 0.1.0 or older. How to update: [docs/UPDATE.md](docs/UPDATE.md)
(Deutsch: [docs/UPDATE.de.md](docs/UPDATE.de.md)).

## Unreleased

- Work as a team: invite team members and further owners under **Settings → Team**. Team members manage every folder;
  only owners see the team, the settings and the costs. Owners can change roles and remove people, whose folders,
  files and comments stay. The dashboard shows who created each folder and who changed it last. Migration `0008`.
- Share a folder with guests by email: they can view, or also upload, find their folders under "Shared with you", and
  lose access as soon as you remove them. Without email, Klappe gives you an invite link to send. Migration `0006`.
- New folders open only for people you invite. "Anyone with the link" is now a switch per folder; it stays on for
  folders you already have, so their links keep working.
- Files show who uploaded them. People with the link can type in a name, which is shown as not verified.
- An unfinished upload of a signed-in person can only be continued or discarded by that person or by the team.
- Emails about new files: one per upload, a few minutes after its last file, with the folder, the files and a link. On
  for you and for guests, off for team members. Everyone can turn them off on the account page, for one folder in its
  menu, or with the link in the email. Needs email sending. Migration `0009`.
- Accounts: sign in with an emailed link or your own password, see where you are signed in and sign out
  everywhere. The owner password keeps working. **Before updating, add the `BETTER_AUTH_SECRET` secret**, or
  nobody can sign in: see [what each release needs](docs/UPDATE.md#6-what-each-release-needs). Migration `0005`.
- You stay signed in as long as you come back once a year.
- Klappe always switches to https, also on your own domain.
- Settings can switch optional features on and off, and says what each one needs.
- Folders inside folders: open a folder on the page, create new ones and upload right into them. Guests who can only
  view open and download them. You can also rename, move and delete them and move files, by dragging or with the menu.
  Empty folders are kept and are part of "Download all". Migration `0007`.
- See uploads in progress: everybody with access to a folder sees which files are being uploaded, by whom, how far they
  are and whether one has stalled. Other people's unfinished uploads are in the file list for the first hour, then in
  the "didn't finish uploading" box as before.
- Watch videos in the browser without downloading them first.
- Comment on a video at a moment in it. You, your team and the guests of the folder can write; people with the link can
  read. Comments show on the timeline and next to the player, and the file list shows how many there are. Migration
  `0010`.
- Pages you already opened appear at once and refresh in the background, without a loading flash.
- Settings shows which version is running and links to this list.
- Settings shows the total storage used and an estimate of what it costs per month at Cloudflare.
- The dashboard also shows the space that unfinished uploads reserve in each folder.
- New guide for updating Klappe and for going back if an update fails.
- Pressing Esc right after a dialog opened always closes it properly.
- Deploying works with any name for the Worker, and changes the database only when the build is there.

## 0.1.0 (2026-12-20)

First version. Database migrations `0001` to `0004`.

- Transfer folders with one private link each, for uploading and downloading, with an expiry date and a
  storage limit.
- Uploads of large files and whole folders that resume after an interruption.
- "Download all" straight into a folder in Chrome and Edge, as ZIP in Safari and Firefox.
- People with the link can delete the files they uploaded; the owner can delete any file or folder.
- Your own name, logo and accent color, in English and German.
