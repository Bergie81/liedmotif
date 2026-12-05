---
title: Update Liedmotif
description: Move to a new version without losing your library, what an update does, and how to get back if one fails.
checkedOn: 2026-12-05
---

An update keeps your music, your playlists, your members and your provider keys. Liedmotif updates itself only when you turn on [**Install automatically**](#install-automatically), so by default you choose the moment. Pick one when nobody is listening, because the music stops for about a minute.

On an install from the installer, press [**Update Now**](#update-now) in **Settings › Updates**. The other way, and the only one on a laptop or source install, is the [installer command](#update-an-install-from-the-installer) on the server.

## See if an Update Is Out

Open **Settings › Updates**. It shows the version your instance runs and, after a check, the newest Liedmotif release with a link to its release notes and the time of the check.

Once a day your instance asks GitHub for the newest release by itself, so the page is fresh without a press. Only finished releases count, never a test version. The check asks GitHub's public releases page and sends nothing about your instance. Press **Check Now** to ask right away, for example just after a release.

When the newest release is newer than yours, the page says **Update available**. While the [update helper](#the-update-helper) reports, it offers **Update Now**. Otherwise it shows the commands from this guide, for an installer install and for a laptop or source install. When GitHub can't be reached, the page says **Could not check** and keeps the last answer it had. A failed daily check stays quiet: no message pops up. Press **Check Now** again later.

### The Update Notice and the Dot

When a newer release is out, **Home** shows the admin one notice: "Liedmotif 0.3.0 is available", with a link to **Settings › Updates**. It stays until you close it with **×**. Closing it closes it for that version on all your devices. It comes back only when an even newer release is out.

A small dot stays on your avatar and on **Settings** in its menu, and the **Updates** row in **Settings** says **Update available**. Closing the notice doesn't remove them. They go away by themselves once your instance runs the newest release.

Only the admin sees the Updates page, the notice and the dot.

### Turn Update Checks Off or On

**Update Checks** on the same page has these choices:

- **Notify me**, the default: the daily check runs.
- **Off**: your instance never contacts GitHub by itself. **Check Now** still works when you press it.
- **Install automatically**: the daily check runs, and your instance installs a new release by itself at night. It shows only while the [update helper](#the-update-helper) reports. [Install Automatically](#install-automatically) explains it.

The choice saves as soon as you pick it.

## Update Now

**Update Now** installs the newest release from the app, and does exactly what the [installer command](#update-an-install-from-the-installer) does, with a backup in front. It shows on **Settings › Updates** when a newer release is out and the update helper reports.

1. Press **Update Now**. A dialog says that the music stops for about a minute for everybody listening, and that a backup is made first.
2. Press **Update Now** in the dialog. A message says **Update requested**, and the page says an update is running.
3. Within a minute the helper makes a backup, which shows in **Settings › Backups**. It installs the new release only when that backup succeeds.
4. The app goes offline for about a minute while the new version starts. Leave the page open: it keeps asking, and comes back by itself on the new version.

While an update runs, the button is gone and a second press is refused, so two updates never overlap.

Afterwards the page shows how the last update ended, with its time, whether you pressed **Update Now** or it ran [automatically](#install-automatically):

- **Updated to 0.3.0**: done. The page runs the new version.
- **The backup failed**: the update didn't start, and nothing changed. Look in [Settings › Backups](/docs/backups) for why, fix it, and press **Update Now** again.
- **Did not go through**: the old version still runs. Look on the server, as [Troubleshooting](/docs/troubleshooting#update-now-did-not-go-through) explains.
- **Found nothing newer to install**: your instance already ran the newest release.

A failed update stops showing once your instance runs a newer version than it did then, for example after you updated with the installer command.

The helper only ever installs the newest finished release, and only when it's newer than yours. Nothing in the app can pick a version, a flag or a command.

When the database update fails, the app stays stopped, as with the [installer command](#if-an-update-fails). The page then has nothing to answer it and keeps waiting. Read what happened on the server, in the helper's log:

```bash
sudo journalctl -u liedmotif-update-helper --since "1 hour ago"
```

## Install Automatically

With **Install automatically** on, your instance updates itself at night, the same way **Update Now** does: a backup first, then the newest release, and only when the backup succeeds. In the morning, **Settings › Updates** shows how it ended.

An automatic update starts only when all of this is true:

- a newer release is out, and the update helper reports;
- it's between 04:00 and 06:00 in the **Instance timezone**, set in **Settings › Cost Limits**. The hours are fixed;
- nobody played a track in the last 15 minutes, and no music is being made. Otherwise it waits and tries again a few minutes later, until 06:00. A night that stays busy just moves it to the next one.

Each release is tried only once automatically, whatever the result, and not at all once **Update Now** tried it. A release that fails can't stop your instance night after night. **Update Now** still works for it, and the next release is tried as usual. The notice on **Home** and the dot show as before, so you still see what's coming.

It's off by default, for these reasons:

- the music stops for about a minute;
- database updates only go forward;
- a failed database update leaves your instance stopped until you look at the server, as [If an Update Fails](#if-an-update-fails) explains. With an update by hand, you're there when that happens;
- an automatic update runs the new release's installer on the server with nobody watching. That's the same trust as running the installer command yourself, given in advance.

To turn it on, pick **Install automatically** under **Update Checks**. It shows only while the update helper reports.

## The Update Helper

An install from the installer gets a small **update helper** on the server: a script in the install folder that runs once a minute and checks in with your instance. **Settings › Updates** shows it under **Update Helper**:

- **Reporting**: it checked in within the last few minutes, and **Update Now** and **Install automatically** work.
- **Not reporting**: it checked in before, but has stopped. Updates run with the installer command until it's back.
- **Not installed**: it never checked in. Updates run with the installer command.

Every run of the installer sets the helper up again, so an existing install gets it by running the [installer command](#update-an-install-from-the-installer) once more. From then on, **Update Now** works. A laptop or source install, and a machine without systemd, don't get one: the installer skips it with one line saying so.

When it says **Not reporting**, look on the server:

```bash
sudo systemctl status liedmotif-update-helper.timer
sudo journalctl -u liedmotif-update-helper --since "1 hour ago"
```

The helper reaches Liedmotif only through its database, inside Liedmotif's own containers. It opens no port and needs no password of its own.

## Before Any Update

**Update Now** makes this backup for you. Before an update with a command, open **Settings › Backups**, press **Back Up Now** and wait for the new backup to appear in the list. Updates only go forward, so this backup is your way back. [Backups and restore](/docs/backups) has the details.

## Update an Install from the Installer

This is the other way to update, and the one to use while **Update Now** isn't there. Run the same command you installed with. The first install printed it at the end.

```bash
curl -fsSL https://github.com/bergie81/liedmotif/releases/latest/download/install.sh | bash
```

If you used flags, use them again. A server with its own domain, for example:

```bash
curl -fsSL https://github.com/bergie81/liedmotif/releases/latest/download/install.sh | bash -s -- --domain music.example.com
```

Repeat `--domain` and `--dir` exactly as you installed. [Installer options](/docs/install/home-server#installer-options) lists every flag.

To install a named version instead of the latest one:

```bash
curl -fsSL https://github.com/bergie81/liedmotif/releases/latest/download/install.sh | bash -s -- --version v1.5.0
```

Add `--domain` and `--dir` to that line if your install has them.

On a slow machine the app can take longer than five minutes to answer. Give it more time with `LIEDMOTIF_HEALTH_TIMEOUT`, in seconds:

```bash
curl -fsSL https://github.com/bergie81/liedmotif/releases/latest/download/install.sh | LIEDMOTIF_HEALTH_TIMEOUT=900 bash
```

### What the Update Changes in `.env`

Almost nothing. `.env` holds your secrets, so it's never regenerated. The update changes only the `LIEDMOTIF_VERSION` line. The other files in the install folder, the `Caddyfile` among them, come fresh from the new release, so put your own settings in `.env`. The Caddy settings for a tunnel or a proxy, `CADDY_TLS` and `CADDY_TRUSTED_PROXIES`, live there.

The update also keeps the mode you installed with, Tailscale or `--domain`. Passing a different `--domain` doesn't move your instance. To change the domain, edit `APP_DOMAIN` and `APP_PUBLIC_URL` in `.env`. Coming from `--domain localhost`, also add `CADDY_HTTP_PORT=80` and `CADDY_HTTPS_PORT=443`, or the new domain answers only on the machine itself.

In Tailscale mode it first checks that the machine is still signed in, and runs `tailscale up` if it isn't. It also checks that the machine still has the name and address `.env` serves. If you removed the machine from your tailnet and added it again, those can change. The update then halts with the music still playing and names the three lines to edit: `APP_DOMAIN`, `APP_PUBLIC_URL` and `TAILSCALE_IP`.

### What Happens, in Order

1. It downloads the new release into the install folder.
2. It pulls the new images. The music keeps playing during this step. If the pull fails, nothing has changed and the old version keeps running.
3. It stops the app. The background worker finishes its running jobs first, which can take up to 3 minutes.
4. It updates the database, and waits until that's finished.
5. It starts Liedmotif again and waits for the app to answer.
6. It prints the new version and your address.

### How Long Liedmotif Is Down

About a minute, or up to a few minutes when the worker was in the middle of a job.

A run that stopped halfway, after a network drop for example, is safe to run again. It repeats the same steps and finishes the job.

> **Always update with the installer on these installs.** A plain `docker compose up -d` updates the database while the old app is still running, and some updates must not run that way. The installer stops the app first, so no release needs its own upgrade steps.

## Update a Laptop or Source Install

Back up first, as above. Then run these from your `liedmotif` folder:

```bash
docker compose down
git pull
docker compose up -d --build
```

`docker compose down` removes the running containers, not your music or your database. It can take up to 3 minutes while the worker finishes its jobs. Never add `-v` to it: that deletes your library and the backups next to it.

## There's No Rollback

Database updates only go forward. An older Liedmotif can break on a database that a newer one has changed, so never point an older `--version` at an updated database.

The way back is the backup you made before the update: restore it, and then install the version that made it. The next section has the exact commands.

## If an Update Fails

When the database update fails, the installer stops with this message, whether you ran it or **Update Now** did, and leaves the app stopped, so nothing runs on a half-updated database. Postgres and your data are still there.

```text
the database update failed. Liedmotif stays stopped, so nothing runs on a half-updated database.
```

**1. Read the reason.** Run this in the install folder. If your user isn't in the `docker` group, write `sudo docker` for `docker` here and in every command below.

```bash
cd /opt/liedmotif
docker compose logs migrate
```

**2. Fix it if you can.** A full disk is the usual kind of cause. Fix that and run the same install command again.

**3. If you can't, go back.** Restore the backup from before the update, then install the version you had. The installer names that version in its error. Replace the backup name and the version with yours, and add your `--domain` and `--dir` to the last line if you installed with them.

```bash
cd /opt/liedmotif
docker compose exec backup ls /backups   # pick the newest one from before the update
docker compose run --rm --no-deps -v liedmotif-data:/restore/data -e MEDIA_DIR=/restore/data \
  backup restore liedmotif-backup-20261101T020000Z --yes
curl -fsSL https://github.com/bergie81/liedmotif/releases/latest/download/install.sh | bash -s -- --version v1.4.0
```

The order matters. The older version must start on the database its backup holds, never on the half-updated one. `--no-deps` keeps the restore from running the failing database update first. The backup names carry their time in UTC, so `20261101T020000Z` is 1 November 2026 at 02:00 UTC.

On a laptop or source install, run the restore from your `liedmotif` folder. Then use `git log` to find the commit you had, and go back to it:

```bash
docker compose run --rm --no-deps -v liedmotif-data:/restore/data -e MEDIA_DIR=/restore/data \
  backup restore liedmotif-backup-20261101T020000Z --yes
git checkout <the commit you had>
docker compose up -d --build
```

### Other Places an Update Can Stop

Each of these names what to try, and each is safe to run again once it's fixed.

| The installer says | What it means | What to do |
| --- | --- | --- |
| `Liedmotif is already installed on this machine, in <folder>. Nothing was changed.` | The command was run without the `--dir` the install uses. | Run the same command with `--dir <folder>`. If the message says the folder cannot be found, `sudo docker compose ls -a` shows it. |
| `could not pull the Liedmotif images for <version>. Nothing was stopped or started.` | The machine can't download the release. The old version keeps playing. | Check that the machine can reach `ghcr.io`, then run the command again. |
| `this machine is <name> (<address>) on the tailnet now, but <file> serves ...` | The machine's Tailscale name or address changed. Nothing was stopped. | Set `APP_DOMAIN`, `APP_PUBLIC_URL` and `TAILSCALE_IP` as the message says, then run the command again. |
| `could not stop the running app.` | Docker didn't stop the containers. | Look at `docker compose ps` in the install folder, then run the command again. |
| `the stack did not start.` | Docker couldn't start the new version. | Look at `docker compose logs` in the install folder, then run the command again. |
| `Liedmotif did not answer within <n> seconds` | The new version isn't answering yet. | Look at `docker compose ps` and `docker compose logs caddy web`. On a slow machine, raise `LIEDMOTIF_HEALTH_TIMEOUT`. |

## Docker and System Updates

Some parts of the machine update by themselves. Some wait for you.

| What | Who updates it | How |
| --- | --- | --- |
| Liedmotif | You, or the instance with **Install automatically** on | **Update Now**, the commands on this page, or [automatic updates](#install-automatically). |
| System security updates | The machine | On Debian, Ubuntu and Raspberry Pi OS, the installer turns on `unattended-upgrades` if nothing has set them up yet. A setting that's already there, on or off, stays as it is. |
| Tailscale | Tailscale itself | Tailscale mode turns on its automatic updates on every installer run, because Tailscale is the machine's only way in. If that fails, the installer warns and carries on. |
| Docker | You | See below. |
| HTTPS certificates | Caddy or Tailscale | They renew by themselves. An update doesn't touch them. |
| Postgres, Caddy and Node images | Liedmotif releases | Each one is pinned to an exact image, so it only changes when a new Liedmotif version changes it. |

Docker never updates on its own, on purpose. A Docker upgrade restarts every container, which would stop the music at a random time. Do it now and then, when nobody is listening:

```bash
sudo apt update && sudo apt upgrade
```

The installer leaves a Docker you already have alone, and it never changes your SSH settings. On a laptop, Docker Desktop and your system update the way they always do.

## What Healthy Looks Like

After any update, give it a minute and run this in the install folder:

```bash
docker compose ps -a
```

`postgres`, `web`, `worker` and `backup` should say `healthy`, and `migrate` should say `Exited (0)`. On a server, `caddy` should be running too. Then ask the app itself, from the same machine:

```bash
curl -s http://localhost:2206/api/health
```

If you changed `WEB_PORT`, use your port instead of 2206.

A good answer has `"status":"ok"` and `"database":true`. **Settings › Updates** and **Settings › Diagnostics & Worker** show the version you're now on. If something looks wrong, [Troubleshooting](/docs/troubleshooting) explains how to read each piece.
