# Updating Klappe

How to bring a running Klappe to the newest version. Your folders, files, links and settings stay. No
developer knowledge needed; it takes about 15 minutes, a little longer the first time. Deutsch:
[UPDATE.de.md](UPDATE.de.md)

Read through once before you start. Button names at Cloudflare and GitHub change now and then: if a
label differs, look for the closest match. `klappe` and `klappe-db` below are the suggested names; use
yours if you chose others.

## 1. See what is new

1. Open **Settings** in Klappe and look at the bottom of the page for your version. If there is none, you
   run 0.1.0 or older.
2. Read the [changelog](https://github.com/noice-tech/klappe/blob/main/CHANGELOG.md) above your version.
   An update also brings what is listed under "Unreleased"; the version number changes only with the next
   release.
3. Read [section 6](#6-what-each-release-needs) for every release above your version. Most need nothing
   from you.

## 2. Prepare

1. **Check for unfinished uploads.** On the dashboard, "unfinished upload" next to a folder means
   that somebody is still uploading or was interrupted. Wait until it is done, or tell them. An update can
   interrupt uploads, and some updates cancel unfinished ones (section 6 says which); those files then have
   to be uploaded again from the start. Finished files are not affected.
2. **Write down the date and time**, with your time zone. This is your backup point: Cloudflare keeps the
   history of your database (it calls this Time Travel) for **7 days** on the free plan and **30 days** on
   Workers Paid, and can restore any minute of it. You don't have to turn anything on.
3. **Add new secrets or variables** if section 6 asks for them: **Workers & Pages → klappe → Settings →
   Variables and Secrets**. Never change or delete the ones you have unless section 6 says so.

Then continue with section 3 if you used the **Deploy to Cloudflare** button, or section 4 if you deploy
from your own computer.

## 3. Update after "Deploy to Cloudflare"

The button made your own copy of Klappe on GitHub. It is not a fork, so GitHub has no "Sync fork"
button for it. Instead you merge the new version into your copy with a few commands. They run in a
terminal in your browser (GitHub Codespaces); you don't install anything. Personal GitHub accounts have a
free monthly allowance for this that is far more than you need.

1. Find your copy: **Workers & Pages → klappe → Settings → Build** shows the **Git repository**. Open it on
   GitHub.
2. Click **Code → Codespaces → Create codespace on main**. Wait until the editor shows a terminal at the
   bottom with a line ending in `$`.
3. **Only the first time**, paste this block into the terminal and press Enter. It finds the Klappe version
   your copy was made from and connects the two histories. It does not change any file, and running it again
   does no harm.

   ```sh
   git fetch --no-tags https://github.com/noice-tech/klappe main
   start=$(git log --diff-filter=A --format=%H -- wrangler.jsonc | tail -n 1)
   base=$(for c in $(git rev-list FETCH_HEAD); do echo "$(git diff --name-only $start $c | wc -l) $c"; done | sort -n | awk 'NR==1 {print $2}')
   git diff --stat $base $start
   git merge -s ours --allow-unrelated-histories -m "Connect to the Klappe project" $base
   ```

   Above the last line you see which files Cloudflare changed when it made your copy. That should be
   `wrangler.jsonc` and nothing or hardly anything else. If the list is long, stop and see
   [section 5](#5-if-something-goes-wrong).

4. Get the new version:

   ```sh
   git fetch --no-tags https://github.com/noice-tech/klappe main
   git merge --no-edit FETCH_HEAD
   ```

   If it says **CONFLICT**, stop and see section 5. Nothing has been published yet.

5. **Check your names.** `wrangler.jsonc` tells Cloudflare which database and storage belong to your
   Klappe:

   ```sh
   git diff FETCH_HEAD -- wrangler.jsonc
   ```

   Lines with `-` are the project's values, lines with `+` are yours. You must see a `+` line with **your
   own `database_id`**, which is not `00000000-0000-…`. If you chose your own names when you set up Klappe, you
   also see them with a `+`: `name`, `database_name` or `bucket_name`. If your `database_id` is missing,
   **do not continue**: see section 5. (Press `q` if the output does not end by itself.)

6. Publish it:

   ```sh
   git push
   ```

   Cloudflare notices the push, builds the new version, updates the database and then switches over. Follow
   it under **Workers & Pages → klappe → Deployments**; it takes 2 to 5 minutes.

7. Do the checks below. Then delete the codespace at
   [github.com/codespaces](https://github.com/codespaces), so that it does not use up your allowance.

If you prefer your own computer, clone your copy with Git and run the same commands there.

### Check the result

1. Reload the dashboard and log in if asked. **Settings** shows the version, and your folders are all there.
2. Open a folder and download a file.
3. If the changelog names new migrations (changes to the database), you can check that they arrived:
   **Storage & databases → D1 → klappe-db → Console**, then run the line below. The highest number
   should match the last file in the
   [migrations folder](https://github.com/noice-tech/klappe/tree/main/migrations).

   ```sql
   SELECT name, applied_at FROM d1_migrations ORDER BY id;
   ```

If a folder page was open during the update, reload it.

## 4. Update a deployment from your own computer

For a clone of `noice-tech/klappe` that you deploy with Wrangler. Prepare as in section 2. If you haven't
committed your changes to `wrangler.jsonc` yet, commit them first. Then:

```sh
git pull --no-rebase https://github.com/noice-tech/klappe main
git diff FETCH_HEAD -- wrangler.jsonc             # your database_id and names must still be there (+)
pnpm install
pnpm exec wrangler d1 migrations list DB --remote # what will change in the database
pnpm build
pnpm run deploy
pnpm exec wrangler d1 migrations list DB --remote # now says there is nothing to apply
```

`pnpm run deploy` checks that the build is there, applies the migrations and then deploys the Worker. Write `run`: `pnpm deploy`
alone can be taken for pnpm's own command of that name. Then
[check the result](#check-the-result).

## 5. If something goes wrong

Your files are in R2 storage and no step here touches them. Don't delete the Worker, the database or the
bucket to "start over": that is the only way to lose files for good.

### Before `git push`

Nothing has changed on your site yet.

- **CONFLICT only in `wrangler.jsonc`:** this happens when the file in your copy was rewritten, for example without
  its comments. The block below takes the project's version of the file and puts your own four names back in.
  Anything else you changed in it yourself you have to add again. Then go on with step 5, which shows whether
  your names are there.

  ```sh
  mine=$(git show HEAD:wrangler.jsonc)
  git checkout --theirs wrangler.jsonc
  for key in name database_name database_id bucket_name; do
    value=$(echo "$mine" | grep -o "\"$key\": *\"[^\"]*\"" | head -n 1 | cut -d '"' -f 4)
    [ -z "$value" ] || perl -0pi -e "s/\"$key\": *\"[^\"]*\"/\"$key\": \"$value\"/" wrangler.jsonc
  done
  git add wrangler.jsonc
  git commit --no-edit
  ```

- **CONFLICT in other files:** you and the project changed the same lines. Go back with `git merge --abort` and
  open an issue as described below, unless you know how to resolve it.
- **A long list of files in step 3, or your `database_id` is missing in step 5:** delete the codespace.
  Everything in it that was not pushed is gone, and your copy on GitHub is as before.

### The build fails

Your old version keeps running. Open the failed build under **Workers & Pages → klappe → Deployments**
and look at the end of its log.

- **It stopped before or during "migrations":** click **Retry build** once. A migration that fails is undone,
  but the ones before it stay.
- **The log mentions a daily limit of the database:** on the free plan it resets at 00:00 UTC. Click **Retry build**
  after that. If Klappe shows errors and you can't wait, restore the database as below (step 2 only).
- **Klappe shows errors although the build failed:** the database is already on the new version but the app is
  not. If retrying does not help, restore the database as below (step 2 only).

### The new version does not work: go back

The app and the database go back separately. **Rolling back the Worker does not roll back the database.** An
older version cannot work with a database in which a newer one has removed or renamed something. So if the
update contained migrations, do both steps. If it contained none, step 1 is enough.

Restoring the database undoes everything since the time you choose: folders created and settings changed since
then are gone, files uploaded since then no longer appear and must be uploaded again, and files deleted since
then appear again but cannot be downloaded. So decide quickly, and don't restore if people have already been
working with the new version for a while; ask for help instead.

1. **The app:** **Workers & Pages → klappe → Deployments**, click **⋯** next to the version from before the
   update, then **Rollback**.
2. **The database:** in a codespace as in section 3 (or in your clone), log in to Cloudflare. It shows a
   link and a code to confirm in your browser:

   ```sh
   npx wrangler@4 login --device
   ```

   Then restore the time you wrote down, in this form, with your time zone at the end (`+01:00` is German
   winter time, `+02:00` summer time):

   ```sh
   npx wrangler@4 d1 time-travel restore DB --timestamp="2027-01-15T14:30:00+01:00"
   ```

   Answer `y`. Save the **bookmark** it prints at the end: with it you can undo the restore
   (`npx wrangler@4 d1 time-travel restore DB --bookmark=…`).

Open the dashboard and check your folders. Your copy on GitHub still contains the new version, so **don't
push anything and don't retry a build** until there is a fix; otherwise the new version is deployed again.
Once there is one, start again at section 1.

### Ask for help

Open an [issue](https://github.com/noice-tech/klappe/issues) with your old version, the step and the last
20 lines of the output. Leave out passwords, folder links and your `database_id`.

## 6. What each release needs

Only releases that need something from you, or that behave differently while updating, are listed here.
Newest first. If you skip several versions, do all of them, oldest first.

### After 0.1.0: accounts, guests and a team

Klappe now has accounts instead of only a password: for you, for guests you share a folder with, and for a team.
**Before** you update, add a new secret, or **nobody can sign in afterwards** (folder links, uploads and downloads
would keep working).

**Before the update**

1. Open **Workers & Pages → klappe → Settings → Variables and Secrets** and add **BETTER_AUTH_SECRET** with the type
   **Secret**. The value is at least 32 random characters: let your password manager generate them, or run
   `openssl rand -base64 32`. Save and deploy; the version you run now ignores it.
2. Optional: add **OWNER_EMAIL** with your email address. You can also do this later.
3. Leave **OWNER_PASSWORD** as it is. It stays your way to sign in.
4. Make sure that nobody is uploading (section 2). For a moment during the update the database is already new and
   the app is not, and Klappe shows errors. Unfinished uploads are kept and continue when the same files are selected
   again.

**What the update brings along by itself**

- In `wrangler.jsonc`: a binding for sending email (`EMAIL`), a second timer (cron) that runs every 2 minutes for
  emails about new files, the setting `nodejs_compat`, and `keep_vars`, which keeps the variables you add in the
  dashboard. You don't create anything for them, and the timer has nothing to do as long as email is not set up. Cloudflare can
  take up to 15 minutes to start the new timer.
- In the database: the migrations `0005` to `0010`. They keep your folders, files and links. `0005` also removes
  columns, so **going back needs the database restore too** (section 5).
- The Free plan allows 5 timers per account; Klappe now uses 2. If the deploy fails because of that, remove one from
  another project.
- On the Free plan with more than about **25,000 files**, update right after 00:00 UTC or switch to Workers Paid first:
  the migrations write up to 3 database rows per file, and the Free plan allows 100,000 a day.

**After the update**

Every browser is signed out once. Sign in with your owner password; if an email form comes first, click **Recover with
the owner password**. Your folders, files and links are unchanged, and the files you uploaded while signed in belong
to your account. If the page says "Sign-in is not set up", **BETTER_AUTH_SECRET** is missing or too short: add it and
deploy.

**What is different**

- **For people with a link: nothing to do.** Every folder you already have stays open for **anyone with the link**, and
  unfinished uploads continue. The dashboard marks these folders; click **Share** to invite people and switch the open
  link off. People with the link now also see other uploads in progress and the comments on videos, with your team only
  under your display name.
- **New folders are closed** until you invite people or open the link.
- **Signing in:** you stay signed in as long as you come back once a year. Changing **OWNER_PASSWORD** no longer signs
  out other browsers; use **Sign out everywhere** on the **Account** page for that.
- **If several of you share the owner password,** you all use the same account. Invite the others under **Settings →
  Team** so that each has their own, then change **OWNER_PASSWORD**. See [Your team](SETUP.md#your-team).
- **Email is optional.** Until you set it up, Klappe sends none and shows you invite links to send yourself. To set it
  up, add **EMAIL_FROM**: see [Sign-in links by email](SETUP.md#sign-in-links-by-email). From then on, owners and guests
  also get **emails about new files**; team members only if they switch them on. If you don't want that, switch it off
  under **Settings → Notifications** right after setting up email.

### 0.1.0

Nothing to set up. If your copy is from before **16 December 2026**, the update cancels all unfinished
uploads, so make sure there are none. Going back from here to such an older copy needs the database restore.
