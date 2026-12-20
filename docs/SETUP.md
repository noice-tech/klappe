# Setting up Klappe

For the person who will use Klappe every day; no developer knowledge needed. It takes about
20 minutes. At the end you have your own transfer site, your password and a first folder
link to share. Deutsch: [SETUP.de.md](SETUP.de.md)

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
   name becomes part of your web address. For **OWNER_PASSWORD** choose your password: a
   long passphrase of at least 12 characters, for example four random words. Save it in your
   password manager. It is the only password in Klappe, and anyone who knows it can see and delete
   every folder.
4. Click **Create and deploy** and wait 2 to 5 minutes until the build log says it finished.
5. Near the end of the build log, look for **`[r2-lifecycle] done.`** If it is missing, set the
   rule by hand once: **R2 → klappe-files → Settings → Object lifecycle rules**, edit
   **"Abort incomplete multipart uploads"** and set it to **30 days**. Otherwise Cloudflare drops
   an unfinished large upload 7 days after it _started_, even while someone is still uploading.

## 3. Log in and send your first link

1. **Workers & Pages → klappe** shows your address, for example
   `https://klappe.your-name.workers.dev`. Open it with **/admin** at the end, enter your password
   and bookmark the page. You stay logged in on that browser for 30 days. People with the link never need a password.
2. Optional: under **Settings**, set your display name, logo and accent color (everyone with a link sees them on
   every shared page), the default expiry and the storage limits.
3. Click **New folder**, type a name the recipient recognises (for example
   "Müller Imagefilm – Rohmaterial"), choose how long the link works (7, 30 or 90 days, a date, or
   never) and click **Create folder**. Copy the link and send it to whoever should get it.

The link looks like `https://…/mueller-imagefilm-rohmaterial-k7p2xq9mfa3d`. The 12 characters at
the end are the key: anyone with the link can upload to the folder and download from it.

**People with the link** see your name and logo, the folder name, the files already there, and
**Download all**. They drag camera cards or folders onto the page (or use **Choose files** /
**Choose folder**), and the folder structure is kept. Files you upload appear under your
name. They can delete files they uploaded themselves: click **ⓘ** next to the file, then
**Delete file**, or the bin next to a folder. This works only in the browser that uploaded the files,
as long as its cookies are kept. You can delete any file or folder.

**Watch a video** by clicking its name, without downloading it first. What plays depends on the
browser: H.264 in MP4 or MOV works everywhere, ProRes or DNxHR usually has to be downloaded.

**Interrupted uploads** (laptop closed, Wi-Fi gone, browser restarted) show as "N files didn't
finish uploading". Selecting or dragging the same files again, in any browser, sends only the missing parts.

**Opening a folder link while logged in** adds a bar at the top: change the expiry, see how much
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
(and log in there once) before copying links. Old links keep working.

## 5. Change your password

**Workers & Pages → klappe → Settings → Variables and Secrets**, edit **OWNER_PASSWORD**, save and
deploy. This logs out every browser, which is also what to do if someone else may know it. Folder
links do not change.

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
  When it is used up, the whole site pauses with a message until midnight UTC; running uploads wait
  and then continue by themselves. Deleting a folder of 10,000 files by hand uses about 40% of a
  day's allowance; letting it expire spreads the work. If you regularly need more, switch to
  **Workers Paid** ($5 per month, Workers & Pages → Plans).
- Single files can be up to about **879 GB**, as far as the folder and total limits allow.
- **Login attempts** are limited to about 10 wrong passwords a minute per network. Cloudflare counts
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

| What you see                                               | What to do                                                                                                                             |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| The deploy fails with an error about **R2** or the bucket  | Do step 1, then **Workers & Pages → klappe → Deployments → Retry build** (or click the Deploy button again if no project was created). |
| The deploy fails at **migrations** or the database         | Retry the build once. If it fails again, send the last 20 lines of the build log to whoever helps you, or open an issue on GitHub.     |
| **"Sign-in is not set up yet"**                            | The password is missing: add **OWNER_PASSWORD** as a **Secret** as in step 5 (click **Add** instead of edit).                          |
| **"Too many attempts"**                                    | Wrong passwords or links were tried too often. Wait 15 minutes.                                                                        |
| Someone sees **"expired or the link is wrong"**            | Check on the dashboard whether the folder expired, whether you made a new link, and whether the whole link was copied.                 |
| **Daily allowance is used up** / Cloudflare error **1027** | Wait until 00:00 UTC; uploads continue on their own. Reloading does not help. See section 6.                                           |
| **"This transfer folder is full"** / **"Storage is full"** | Raise the limit in Settings, delete old folders, or cancel unfinished uploads on the folder page.                                      |
| A file shows **"saved as name (2).ext"**                   | A different file with the same name existed, so the new one got a number. Nothing was overwritten.                                     |
| A ZIP download stops                                       | Resume it in the browser's download list, or download the subfolders one by one (↓ next to each folder).                               |
| Cloudflare error **1102** or another error page            | Reload once. If it keeps happening, note the error number and the time and report it.                                                  |

**Updates:** your copy lives in your GitHub account and every change pushed there is deployed
automatically. Updates from the Klappe project are not pulled in by themselves:
[UPDATE.md](UPDATE.md) shows how to get them.

**Removing Klappe:** delete the Worker (**Workers & Pages → klappe → Settings → Delete**), empty and
delete the bucket (**R2 → klappe-files**), delete the database (**D1 → klappe-db → Settings**), and
optionally the repository in your GitHub account.
