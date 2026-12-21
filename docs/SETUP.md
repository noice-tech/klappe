# Setting up Klappe

For the person who will use Klappe every day; no developer knowledge needed. It takes about
20 minutes. At the end you have your own transfer site, your password and a first folder
to share. Deutsch: [SETUP.de.md](SETUP.de.md)

**You need** a free **Cloudflare** account, a free **GitHub** account
([github.com/signup](https://github.com/signup)), where Cloudflare keeps your copy of Klappe, and
possibly a credit card when you turn on R2 (Cloudflare's file storage). Inside the free allowance
nothing is charged; see [section 6](#6-costs-and-limits). Button names in the Cloudflare dashboard
change now and then: if a label differs, look for the closest match.

## 1. Turn on R2

1. Create an account at [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) and
   confirm your email address.
2. Open **Storage & databases → R2** and click the button to enable (or purchase) R2. This creates
   no storage yet and costs nothing on its own.

Do this **before** step 2: on a new account the deploy cannot create the storage until R2 is on.

## 2. Deploy

1. Open <https://github.com/noice-tech/klappe> and click **Deploy to Cloudflare**. Log in if asked.
2. **Connect GitHub** when asked and pick your account. Cloudflare creates a private copy of Klappe
   there.
3. On the setup page, keep the suggested names (`klappe`, `klappe-db`, `klappe-files`). The project
   name becomes part of your web address. Then fill in:
   - **OWNER_PASSWORD**: your password, a long passphrase of at least 12 characters, for example four
     random words. Save it in your password manager. Anyone who knows it can see and delete every
     folder.
   - **BETTER_AUTH_SECRET**: at least 32 random characters that protect sign-ins. Let your password
     manager generate them, or run `openssl rand -base64 32`. You never type this in again. Without it
     nobody can sign in.
   - **OWNER_EMAIL**: your email address. Optional; you need it to sign in with your email address
     ([section 5](#5-signing-in)).
   - **EMAIL_FROM**: leave this empty for now.
4. Click **Create and deploy** and wait 2 to 5 minutes until the build log says it finished.
5. Near the end of the build log, look for **`[r2-lifecycle] done.`** If it is missing, set the
   rule by hand once: **R2 → klappe-files → Settings → Object lifecycle rules**, edit
   **"Abort incomplete multipart uploads"** and set it to **30 days**. Otherwise Cloudflare drops
   an unfinished large upload 7 days after it _started_, even while someone is still uploading.

## 3. Sign in and share your first folder

1. **Workers & Pages → klappe** shows your address, for example
   `https://klappe.your-name.workers.dev`. Open it with **/admin** at the end, enter your password
   and bookmark the page. You stay signed in on that browser as long as you come back at least once a year.
2. Optional: under **Settings**, set your display name, logo and accent color (everyone who opens a folder sees them), the default expiry and the storage limits.
3. Click **New folder**, type a name the recipient recognises (for example
   "Müller Imagefilm – Rohmaterial"), choose how long the link works (7, 30 or 90 days, a date, or
   never) and click **Create folder**.
4. Click **Invite people** and share the folder, or tick **Anyone with the link** before you create it and just
   send the link.

The link looks like `https://…/mueller-imagefilm-rohmaterial-k7p2xq9mfa3d`. The 12 characters at
the end are the key.

**Share a folder with guests:** open the folder and click **Share**. Enter an email address and a name and choose
what the person may do: **Can view** is for browsing and downloading, **Can upload** also for uploading and for
deleting their own files. They get an email with a link that works once, for 7 days, and signs them in; after that
they find the folder under **Shared with you**. The same dialog shows who has access, sends an invite again, and
removes people. Removing somebody locks them out at once, unless **Anyone with the link** is on. Guests see your display name on your files, never your
own name or email address, and the names of other guests in the same folder.

Without email on your instance ([section 5](#sign-in-links-by-email)), Klappe shows the invite link instead, and you
send it yourself. Whoever opens it first is signed in as that guest, so send it only to that person. To sign
in again later or on another device, such a guest needs a new link: click **Resend**. Or switch on passwords
(section 5), so they can set one on their **Account** page.

**Anyone with the link:** folders are closed at first. In the same dialog you can let everybody who has the link open
the folder and upload, without signing in. The dashboard marks these folders. A folder link doesn't expire with a
person, so switch it off when you no longer need it; people you invited keep their access. **Settings → Sharing**
switches it off for all folders at once.

**Whoever opens a folder** sees your name and logo, the folder name, the files already there, and
**Download all**. To upload, they drag camera cards or folders onto the page (or use **Choose files** /
**Choose folder**), and the folder structure is kept. Files you upload appear under your
name. They can delete files they uploaded themselves: click **ⓘ** next to the file, then
**Delete file**, or the bin next to a folder. Without an account this works only in the browser that uploaded the files,
as long as its cookies are kept, and the name they can type in is shown as not verified. You can delete any file or folder.

**Folders inside the folder:** click a folder's name to open it. Uploads then go into it, and it can be downloaded on
its own. Everyone who can upload can add folders with **New folder**; only you and your team can rename, move and delete them
(**⋯** next to the folder) and move files (drag them onto a folder, or select them and click **Move…**). While files
are being uploaded into a folder, and for a few seconds after, it cannot be renamed or moved. Deleting it also waits
for running uploads.

**Watch a video** by clicking its name, without downloading it first. What plays depends on the
browser: H.264 in MP4 or MOV works everywhere, ProRes or DNxHR usually has to be downloaded.

**Comment on a video** next to the player: the comment belongs to the moment on screen, and clicking it later jumps
back there. You, your team and everyone the folder is shared with can comment once signed in; people who only have the
link can read. Everyone can edit and delete their own comments, and you and your team can delete any. A new upload starts
without comments.

**Interrupted uploads** (laptop closed, Wi-Fi gone, browser restarted) show as "N files didn't
finish uploading". Selecting or dragging the same files again, in any browser, sends only the missing parts. Guests
must be signed in as the same person.

**Uploads in progress** appear in the file list for everybody with access to the folder: who is uploading, how much
has arrived and how long it may still take. Without progress for 2 minutes an upload shows as stalled. On a slow line
(below about 4.5 Mbit/s) that can also happen between two parts of a running upload. You can discard a stalled upload.
After an hour without progress it moves to the box "N files didn't finish uploading", and after 7 days it is deleted.

**Opening a folder link while signed in** adds your controls at the top: share it, change the expiry, see how much
space the folder uses, copy the link, make a **new link** (the old one stops working at once), and
delete files or the whole folder.

Expired folders show "This transfer has expired or the link is wrong", and their files are deleted
automatically within a few hours. To keep one, extend it on the dashboard **before** it expires.
Folders set to "never" are never deleted automatically.

## 4. Your own web address (optional)

For an address like `transfer.your-name.de`, the domain must be managed by Cloudflare in the same
account. Then: **Workers & Pages → klappe → Settings → Domains & Routes → Add → Custom Domain**,
type the address and click **Add Custom Domain**. It usually works within minutes, sometimes an
hour. Klappe copies links with the address you are using, so open the dashboard on the new address
(and sign in there once) before copying links. Old links keep working.

## 5. Signing in

The **owner password** (`OWNER_PASSWORD`) needs nothing else and works as long as the first owner stays one (see [Your team](#your-team)). With an email address you can
also sign in with an emailed link or with your own password. Klappe shows what is possible on your instance
under **Settings**, where you can switch it on or off:

<!-- features: checked against src/shared/features.ts by test/unit/docs.test.ts -->

| Feature                               | Needs                                   | At first |
| ------------------------------------- | --------------------------------------- | -------- |
| Open folders for anyone with the link |                                         | On       |
| Sign in with email and password       | Workers Paid plan                       | Off      |
| Sign in with an emailed link          | Email sending set up on your own domain | On       |
| Email people when new files arrive    | Email sending set up on your own domain | On       |

All secrets and variables below are under **Workers & Pages → klappe → Settings → Variables and Secrets**. Save
and deploy after a change.

**Your email address:** add **OWNER_EMAIL** if you left it empty. It applies the next time you sign in. Your
name, your password and the browsers where you are signed in are on the **Account** page in Klappe.

### Sign-in links by email

You need a domain that Cloudflare manages in the same account; an address ending in `workers.dev` is not enough.
Without email, everything else keeps working.

1. In the Cloudflare dashboard, open **Compute → Email Service → Email Sending**, click **Onboard Domain** and
   choose your domain. With Wrangler: `npx wrangler email sending enable your-domain.com`.
2. Add the variable **EMAIL_FROM** with a sender address on that domain, for example `klappe@your-domain.com`.
   **OWNER_EMAIL** must be set too.
3. **On the free plan**, Cloudflare delivers only to addresses you have verified: add yours under **Compute →
   Email Service → Email Routing → Destination Addresses** and confirm the email you get. Workers Paid sends to
   everyone; 3,000 emails a month are included. The same is true for invites: if an email can't be sent to a guest,
   Klappe shows you the link to send yourself.
4. On the sign-in page, enter your address and click **Email me a sign-in link**. The link works once, for
   15 minutes. Klappe doesn't say whether an address has an account, so check it if nothing arrives.

### Emails about new files

With email set up, Klappe sends one email a few minutes after an upload, with the folder, the files and a link. You
and your guests hear about each other's uploads, nobody about their own. Uploads by **someone with the link** are only
emailed to the team. At first this is on for you and for guests and off for team members. Everyone can change it on
their **Account** page, for a single folder under **⋯ → Email notifications…** in the folder, or with the link in each
email. **Settings → Notifications** switches it off for everybody. On the free plan, guests only get these emails if you
verified their address at Cloudflare (step 3 above).

### Your own password

Checking a password safely takes more computing time than the free plan allows, so this needs **Workers Paid**.
Klappe cannot detect your plan. Switch on **Sign in with email and password** under **Settings**, then set your
password on the **Account** page.

If you forgot it, or someone else set it, sign in another way, open **Account** and click **Forgot it? Use the owner
password**. With the owner password you can set a new one; that also signs out every other browser.

### Your team

Under **Settings → Team**, owners invite the people they work with, as one of two roles:

- **Team member:** opens and manages every folder, and can invite guests to it. No access to the team, the settings
  or the costs.
- **Owner:** everything. There can be several, and at least one always stays.

The invite works once, for 7 days, and the role starts when it is accepted. If no email can be sent, Klappe shows
you the link to send yourself; without email, only owners can give someone who already has an account a new link to
sign in.

A new role or a removal applies at once. Someone who becomes a **guest** opens no folder until you share one with
them. Invite links they copied for guests and nobody used yet stop working; click **Share** on the folder to make new
ones. **Removing** someone signs them out and deletes their account; their folders, files and comments stay, shown to the team
as "Former team member". Only the team can continue their unfinished uploads.

**OWNER_PASSWORD and OWNER_EMAIL belong to the first owner's account.** If another owner removes that account or
gives it another role:

- The current **OWNER_PASSWORD** stops working, so that nobody who leaves can still sign in with it. Set a **new** one
  right away. It then signs in as the owner who has been there longest, and is your way back in if nothing else works.
  If that owner leaves too, it ends the same way.
- **OWNER_EMAIL** has no effect any more: it neither brings the account back nor makes anyone an owner.
- If you change **BETTER_AUTH_SECRET** later, set a new **OWNER_PASSWORD** too. Klappe no longer recognizes the old
  one after that.

If someone else who leaves knew the password, change it as well.

### Change the owner password

Edit **OWNER_PASSWORD**. Browsers that are signed in stay signed in. If someone else may know the password, also
open **Account** and click **Sign out everywhere**; that ends every session of yours at once. Folder links do not
change. A new **BETTER_AUTH_SECRET** signs out everyone. If an owner has left, change **OWNER_PASSWORD** along with it,
or the password they knew can work again (see [Your team](#your-team)).

## 6. Costs and limits

Klappe runs on Cloudflare's **free Workers plan**. Only **stored files** beyond the free allowance
cost money; downloads are always free.

- **Storage:** the first **10 GB** are free each month. Above that, R2 costs **$0.015 per GB
  per month**; it rises to $0.0185 on 15 March 2027, or at once if you turn R2 on in 2027 or later (check
  [the price page](https://developers.cloudflare.com/r2/pricing/)). At the new price, 100 GB
  kept for a month is about $1.70, 1 TB about $18. You pay only while files are stored; expired and
  deleted folders stop costing once the cleanup has removed them.
  **Settings** shows your total and an estimate of the monthly cost.
- **Your limits** (dashboard → Settings): 500 GB per folder and **2 TB in total** by default. The
  total default can cost money; set it to **10 GB** if Klappe should never cost anything. Uploads
  over a limit are refused with a clear message. Unfinished uploads count until they finish or are
  cancelled. A new per-folder limit applies to folders created afterwards.
- **Daily allowance** of the free plan (resets at **00:00 UTC**, 01:00/02:00 German time): about
  **390 GB of large files** or about **10,000 small files** uploaded per day, and 100,000 requests.
  Every open page that watches an upload makes about 720 of these requests per hour.
  When it is used up, the whole site pauses with a message until midnight UTC; running uploads wait
  and then continue by themselves. Deleting a folder of 10,000 files by hand uses about 40% of a
  day's allowance; letting it expire spreads the work. If you regularly need more, switch to
  **Workers Paid** ($5 per month, Workers & Pages → Plans).
- Single files can be up to about **879 GB**, as far as the folder and total limits allow.
- **Sign-in attempts** are limited to about 10 a minute per network for each way to sign in. Cloudflare counts
  this per location, so in practice it can take a few more tries before it blocks.

## 7. Big downloads

- **Chrome and Edge:** "Download all" asks for a folder and writes the files straight into it.
  Started again into the same folder, it skips finished files and continues half-finished ones.
- **Safari and Firefox:** "Download all" gives one ZIP (several numbered ZIPs above 900 files). If
  it stops, use **Resume** / **Retry** in the browser's download list. Safari unpacks ZIPs by
  itself, which needs twice the disk space for a while; turn that off under **Safari → Settings →
  General → "Open 'safe' files after downloading"**.
- Single files can always be resumed in the browser's download list.
- **Many small files on the free plan:** building a ZIP costs about 0.6 ms of CPU per file, so a
  ZIP of several hundred small files can be cut off on the free plan. Resume it in the download list
  or download the subfolders one by one. Chrome, Edge and Workers Paid are not affected.

Not tested yet: a real free-plan account (tests used a paid account limited to the free plan's CPU),
a 50 GB transfer through Cloudflare, branded Safari and Edge, dragging a real folder from Finder or
Explorer, resuming in the browser's download list, and ZIPs over 4 GiB in Windows Explorer, 7-Zip
or macOS Archive Utility.

## 8. If something goes wrong

| What you see                                               | What to do                                                                                                                                                                    |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The deploy fails with an error about **R2** or the bucket  | Do step 1, then **Workers & Pages → klappe → Deployments → Retry build** (or click the Deploy button again if no project was created).                                        |
| The deploy fails at **migrations** or the database         | Retry the build once. If it fails again, send the last 20 lines of the build log to whoever helps you, or open an issue on GitHub.                                            |
| **"Sign-in is not set up"**                                | The page names what is missing: add **OWNER_PASSWORD** or **BETTER_AUTH_SECRET** as a **Secret** under **Variables and Secrets** (section 5) and deploy.                      |
| **No sign-in link arrives**                                | Look in the spam folder and check the address. On the free plan, the address must be verified at Cloudflare (section 5). Until then, use **Recover with the owner password**. |
| **You forgot your own password**                           | Sign in with an emailed link or the owner password, then set a new one on the **Account** page (section 5). Your folders are not affected.                                    |
| **"Too many attempts"**                                    | Wrong passwords or links were tried too often. Wait a minute.                                                                                                                 |
| A guest sees **"You don't have access"**                   | They are signed in with an address the folder is not shared with. The page shows which one; invite that address or let them switch accounts.                                  |
| Someone with a folder link must **sign in**                | The folder is closed. Invite the person, or switch on **Anyone with the link** for this folder (section 3).                                                                   |
| Someone sees **"expired or the link is wrong"**            | Check on the dashboard whether the folder expired, whether you made a new link, and whether the whole link was copied.                                                        |
| **Daily allowance is used up** / Cloudflare error **1027** | Wait until 00:00 UTC; uploads continue on their own. Reloading does not help. See section 6.                                                                                  |
| **"This transfer folder is full"** / **"Storage is full"** | Raise the limit in Settings, delete old folders, or cancel unfinished uploads on the folder page.                                                                             |
| A file shows **"saved as name (2).ext"**                   | A different file with the same name existed, so the new one got a number. Nothing was overwritten.                                                                            |
| A ZIP download stops                                       | Resume it in the browser's download list, or download the subfolders one by one (↓ next to each folder).                                                                      |
| Cloudflare error **1102** or another error page            | Reload once. If it keeps happening, note the error number and the time and report it.                                                                                         |

**Updates:** your copy lives in your GitHub account and every change pushed there is deployed
automatically. Updates from the Klappe project are not pulled in by themselves:
[UPDATE.md](UPDATE.md) shows how to get them.

**Removing Klappe:** delete the Worker (**Workers & Pages → klappe → Settings → Delete**), empty and
delete the bucket (**R2 → klappe-files**), delete the database (**D1 → klappe-db → Settings**), and
optionally the repository in your GitHub account.
