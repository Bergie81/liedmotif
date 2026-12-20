---
title: Install Liedmotif on a Cloud Provider
description: Rent a small server, point your own domain at it and invite your friends, even if you have never touched a server, DNS or SSH.
checkedOn: 2026-12-05
howTo: true
---

A rented server is always on, and anyone you invite can listen from anywhere in a normal browser, with nothing to install. This guide takes you from never having rented a server to friends listening on your own Liedmotif. Plan about an hour, plus some waiting while your domain starts working.

It stays your own instance on your own provider keys. There's no Liedmotif-run service: you pay the server provider and the music provider directly.

> **Let an AI do the typing.** Some AI assistants can run commands on your computer, such as Claude Code or Codex. One of those can create your SSH key, connect to your server and run the installer. You order the server and the domain, approve its commands and type any password yourself. Give it the message below.
>
> An AI chat in the browser works too, with the same message, but you copy every command back and forth yourself. If the assistant can't open the link, open [this page as plain text](/docs/install/cloud.md), copy it all and paste it in.
>
> ```text
> I want to set up Liedmotif, a self-hosted AI music app, on a rented server. I have never used a server, DNS or SSH. Read this guide first and follow its order:
> https://www.liedmotif.com/docs/install/cloud.md
>
> If you can run commands on this computer, run them yourself, and use SSH for the ones on my server. Before each one, tell me in one sentence what it does and wait for my OK. Use my existing SSH key or create one, and never overwrite a key. If a command asks for a password or passphrase, let me run it in my own terminal. If you cannot run commands, give them to me one at a time and ask me what I see.
>
> Tell me when I have to do something in a browser, one step at a time and in plain words. Compare each result with the guide's "You should now see" check. If it does not match, use the "Common problems" section first. If the guide does not cover something, say so before you suggest anything of your own. If you cannot open the guide, tell me and I will paste it in.
>
> Never ask me for a password, my music provider key or my .env file, and never print what is in .env. When the installer shows the setup link, tell me to open it right away and create my admin account. Before you turn off password login, test that my key works and ask me first
> ```

**Prefer to do it by hand?** Follow the steps below. They're the same ones the AI works through.

**Keep secrets out of chats.** Never paste a password, your provider key or the contents of `.env` into an AI chat, a forum or a screenshot. An AI that runs the installer sees the setup link, so create your admin account right away. After that, the link no longer works.

## Before You Start

You need:

- **A server,** from about €5 a month, and a domain, usually a few euros a year.
- **A payment card** for the server provider, and about $5 of credit for the music provider.
- **A computer** with macOS, Windows 10 or 11, or Linux. Setting up your account and inviting friends work on a phone too.

**Words on this page:**

- **VPS:** a small rented computer in a datacenter. It's always on.
- **Domain:** a name like `example.com` that you rent by the year.
- **DNS record:** an entry that tells the internet which server a name belongs to.
- **SSH:** a safe way to type commands on your server from your own computer.
- **Terminal:** the app on your computer where you type those commands.

**In every example,** `203.0.113.10` stands for your server's IP address, `ubuntu` for its username and `music.example.com` for your domain. Replace them with your own each time.

## Pick a Provider and a Size

We don't recommend a provider. Prices and terms change, and the best choice depends on where you live, so compare a few yourself. Look for:

- **Size:** 2 vCPU, 4 GB of RAM and a disk of 40 GB or more. That's enough for you and about ten friends.
- **System:** 64-bit Ubuntu or Debian.
- **Network:** a public IPv4 address, ports 80 and 443 open, and traffic included in the price.
- **SSH key:** a field for your own key when you order. It saves you the password steps later.
- **Browser console:** a way into the server from the provider's website, in case you lock yourself out.
- **Real price:** what it costs after any promotion, with tax, setup fees and the minimum term.
- **Payment rules:** when you have to add a payment method, and what happens if you don't. Some providers block your account until you do, so add it before you start.

### Why This Size

Your disk decides how long the plan lasts, not your memory or processor:

- **Memory.** Liedmotif idles at about 315 MB, with an estimated busy peak of about 1.5 GB. The images are ready-made, so the server never has to build anything.
- **Disk.** A track takes about 5 MB, and music is never removed by itself. A 40 GB plan leaves about 25 GB for music once the system and the app are in place. That's about 5,000 tracks.
- **Traffic.** Listening uses about 81 MB an hour, so ten people at 1.5 hours a day use about 37 GB a month. Choose a plan with traffic included, and this never matters.
- **Location.** One server is right for everyone. Pick the region closest to most of your listeners. Music buffers well over long distances, but delays of 250 to 300 ms are noticeable in page loads, controls and seeking.

### What Doesn't Fit

- **Clouds that charge for traffic by the gigabyte** bill you for every hour of music you stream.
- **Website hosts** have no lasting disk for your music, and nowhere to run the worker that makes it.
- **GPU clouds** rent out graphics cards. Liedmotif runs no AI models itself, because your providers do that work.
- **Free tiers** can take back a server they find idle, which makes them fine for an experiment but not for your library.
- **App platforms** can work, but they don't run the one-line install. Their disks usually attach to one service, but Liedmotif's web app and worker share one, so you'd have to use [S3-compatible storage](/docs/email-and-storage) and rebuild the setup in their own configuration.
- **Server panels such as Coolify and Dokploy** can make a server nicer to manage, but you still run the server, and they use up memory on a 4 GB plan.

### Why a Domain

Phones need a real HTTPS address to install Liedmotif as an app, keep music offline, and show the lock-screen controls. [On your phone](/docs/install/phone-access) explains why. An address on your own domain also stays yours when you change servers, and every member's browser trusts its certificate without any extra steps.

Don't use the hostname your VPS provider gives you. It's tied to that one server, so moving means a new address for everyone, and a name shared with the provider's other customers can run into certificate limits.

## 1. Create Your SSH Key

An SSH key is a pair of files on your computer that logs you in to your server instead of a password. Liedmotif works without one, but your server is open to the internet, where passwords get guessed and keys don't. Create it before you order, because many providers let you add it to the order.

First open a terminal on your own computer:

- **macOS:** press Cmd+Space, type `Terminal` and press Enter.
- **Windows 10 or 11:** open Start, type `PowerShell` and open **Windows PowerShell**.
- **Linux:** open the **Terminal** app, often with Ctrl+Alt+T.

To paste into it, use Cmd+V on macOS, Ctrl+V or a right-click on Windows, and Ctrl+Shift+V on Linux. Then run:

```bash
ssh-keygen -t ed25519
```

1. Press Enter to keep the suggested file. If it asks `Overwrite (y/n)?`, you already have a key. Type `n` and use that one.
2. It asks for a passphrase. Type one, which protects the key if your computer is stolen, or press Enter twice for none.

Now show the public half of the key. On macOS or Linux:

```bash
cat ~/.ssh/id_ed25519.pub
```

On Windows, in PowerShell:

```powershell
type $env:USERPROFILE\.ssh\id_ed25519.pub
```

**You should now see** one line that starts with `ssh-ed25519`. That's your public key, and it's safe to share. The file of the same name without `.pub` is the private half, which never leaves your computer.

## 2. Rent the Server

1. Create an account with the provider you picked, and add a payment method.
2. Choose a plan with at least 2 vCPU, 4 GB of RAM and 40 GB of disk.
3. Pick the location closest to most of your friends.
4. For the operating system, often called the image, pick **Ubuntu**, the newest LTS version offered, such as Ubuntu 24.04. Debian 12 or 13 works too. Don't pick Windows.
5. If the order has a field for an SSH key, paste your public key from step 1.
6. You need no extra options. Finish the order.

It can take from a minute to an hour until the server is ready. Carry on with step 3 while you wait.

**You should now see,** in an email or in your provider's control panel:

- your server's **IPv4 address**, four numbers with dots, like `203.0.113.10`;
- the **username**, often `ubuntu`, `debian` or `root`;
- a **password**, or a link to one, if you couldn't add your SSH key.

## 3. Buy a Domain

Buy any domain you like, from any domain seller. Many server providers sell them too. You need only the domain, so skip offers for web hosting or a website builder.

Liedmotif will live at a subdomain such as `music.yourdomain.com`, so the domain itself stays free for anything else.

**You should now see** the domain in your account at the seller. A new domain can take a few minutes to show up.

## 4. Point the Domain at Your Server

Do this before you install, because the installer checks it first. You add exactly one record, an **A record**, which says "`music.example.com` lives at `203.0.113.10`":

| Type | Name (subdomain) | Value (target) |
| --- | --- | --- |
| `A` | `music`, or any name you like | `203.0.113.10`, your server's IPv4 address |

1. Where you bought the domain, open its DNS settings, often called **DNS**, **DNS zone** or **DNS records**.
2. Add a record of type **A**. The name can be called Host, Name or Subdomain, and the value Target, Points to, Value or IPv4 address.
3. Enter the name and your server's IPv4 address, and save.
4. If the list already has another `A` or `AAAA` line for the same name, delete it. A leftover record makes the certificate fail. Leave lines for other names, such as `@` and `www`, as they are.

To use the bare domain (`example.com`) instead of a subdomain, the name is `@`, or empty at some sellers. Replace the `A` line that's already there for it, and delete any `AAAA` line.

The record usually works within minutes, but it can take up to 24 hours. Carry on while you wait, because step 7 checks it for you.

**You should now see** your new line in the DNS settings: type `A`, your name, and your server's IP address.

## 5. Check That Ports 80 and 443 Are Open

Caddy, the HTTPS proxy that comes with Liedmotif, needs both ports open to the internet to get your certificate. Many providers leave them open. If yours has a firewall in its control panel, allow TCP ports 80 and 443 there, and keep port 22 open for SSH.

## 6. Log In to Your Server

In the terminal on your own computer, type this with your server's username and IP address:

```bash
ssh ubuntu@203.0.113.10
```

The first time, it asks `Are you sure you want to continue connecting (yes/no/[fingerprint])?`. Type `yes` and press Enter. It may also ask for your key's passphrase, if you set one.

**You should now see** a line that names your server and ends in `$` or `#`, like `ubuntu@my-server:~$`. You're now typing on your server. Type `exit` and press Enter to get back to your own computer.

### If It Asks for a Server Password

Then your key isn't on the server yet. Log in with the password once, and add the key:

1. Paste the password your provider gave you and press Enter. **Nothing appears while you type or paste a password.** That's normal.
2. Some providers make you choose your own password now and then close the connection. Save the new one in your password manager.
3. Get back to your own computer with `exit`, if you're still on the server.
4. Copy your key to the server. It asks for the server password one last time, because that's how the server knows it may store your key.

On macOS or Linux:

```bash
ssh-copy-id ubuntu@203.0.113.10
```

On Windows, in PowerShell:

```powershell
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh ubuntu@203.0.113.10 "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
```

**You should now see** that `ssh ubuntu@203.0.113.10` logs you in **without asking for the server password**. If it still asks, see [Common problems](#common-problems).

### Turn Off Password Login

This is for your server's safety, and Liedmotif works without it. Once your key works, turn off logging in with a password, so nobody can guess their way in. **Keep this terminal window open until the check below passes.** It's your way back in if something goes wrong.

Logged in to the server, paste this line:

```bash
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' | sudo tee /etc/ssh/sshd_config.d/00-no-passwords.conf
```

Then this one:

```bash
sudo sshd -t && sudo systemctl restart ssh
```

If `sudo` asks for a password, type your server password.

**You should now see,** in a **new** terminal window on your computer, that this command is refused without asking for a password:

```bash
ssh -o PubkeyAuthentication=no ubuntu@203.0.113.10
```

It answers `Permission denied (publickey).` That's the goal: passwords no longer work, and your key does. Close that window and keep working in the one that's logged in.

The Liedmotif installer never changes these SSH settings, because a wrong change there can lock you out of your own server.

## 7. Paste the Install Line

Logged in to your server, paste this with your own domain and press Enter:

```bash
curl -fsSL https://github.com/bergie81/liedmotif/releases/latest/download/install.sh | bash -s -- --domain music.example.com
```

**First it checks your domain.** It finds your server's public address through `ipv4.icanhazip.com`, then looks up your domain's records in public DNS through `cloudflare-dns.com`, the way the certificate service Let's Encrypt sees them. Nothing is installed yet at this point, and later updates skip this check. That protects you, because Let's Encrypt allows only a few failed tries an hour, and now Caddy never asks for a certificate it can't get.

| What it finds | What happens |
| --- | --- |
| No record | It stops and shows the `A` record to add, with your server's address |
| A record pointing elsewhere, such as an old server or a parking page | It stops and names both addresses |
| A lookup that fails | It warns you and carries on, so if it later stops while waiting for Liedmotif to answer, check the record by hand |
| Your server's address | It carries on |

If it stops, fix the record, wait a few minutes and paste the same line again.

**Then it installs.** It installs Docker with Docker's official script if it's missing, and turns on automatic security updates unless something has already set them. It downloads Liedmotif into `/opt/liedmotif` and writes a `.env` settings file with fresh secrets, then starts Liedmotif and gets an HTTPS certificate. It also sets `CADDY_HTTP_PORT=80` and `CADDY_HTTPS_PORT=443` in `.env`, which opens Liedmotif to the internet at your domain. Tailscale is never touched. Last, it sets up the [update helper](/docs/updates#the-update-helper), a small script that runs on the server once a minute and checks in with Liedmotif.

This takes about 5 to 15 minutes. If it shows `[sudo] password for ubuntu:`, type your server password. Each step starts with `==>`. If it stops with `Error`, it names what to try. Fix that and run the same line again, which is always safe. The flags it accepts are listed in [Installer options](/docs/install/home-server#installer-options).

**You should now see** this at the end:

```text
Liedmotif <version> is running at https://music.example.com

Open this link to create your Admin account:

  https://music.example.com/setup?token=…
```

Open the link now and go on with step 8. Treat it as a password until you've used it: anyone who has it can create the admin account before you do.

Below it are a reminder to copy `.env`, which you do in step 12, and the command to update later.

## 8. Create Your Admin Account

1. Open the setup link from step 7 in your browser, on your computer or your phone.
2. On **Create Your Admin Login**, fill in **Email**, **Password** and **Confirm password**. Your password needs at least 12 characters, with a number, an uppercase letter and a special character.
3. Press **Create Admin**, and save the password in your password manager.

[First-run safety](#first-run-safety) explains what the token in that link does.

## 9. Get Your Music Provider Key

Liedmotif makes its music with Suno through sunoapi.org, an independent service not run by Suno. **Every track costs real money** on your own sunoapi.org account, at about 4 cents a track, and tracks are made two at a time. Credit is prepaid, so you can never spend more than you've loaded. Rights to the music depend on your provider and plan.

1. Create an account at [sunoapi.org](https://sunoapi.org).
2. Buy a credit pack. $5 is a good first top-up.
3. Open **Dashboard › API Keys**, create a key and copy it.

Keep the key in your password manager or in a private note. You paste it into Liedmotif itself in step 10, which stores it encrypted on your server.

**You should now see** your new key listed under **Dashboard › API Keys** on sunoapi.org, and your credit on the dashboard.

## 10. Walk Through Guided Setup

- **Welcome. What Should We Call You?** Fill in your **First name**. The rest is optional. Press **Continue**.
- **Put People on Your Covers.** Optional. Press **Continue**.
- **Connect Your Music Model.** Paste your key from step 9 into the field that says **Paste it here**, then press **Test the Key**. It answers `Music provider reachable; … credits available.` Press **Save and Continue**.
- **Set a Track Limit.** This is your own spending limit, and it's off by default. Turn on **Limit my tracks**, set **Tracks per day** and **Tracks per month** to what you're happy to pay, and press **Save and Continue**. Neither goes below 6 tracks by default, the room a new session needs to start. The note under them names the one that runs out first.
- **Add a Text AI.** Optional. It writes better session names and prompts. Pick **OpenAI**, **Gemini** or **Ollama**, or open **More Options** for OpenRouter or another OpenAI-compatible service. The line under the picker says what it costs and whether its key can also paint covers. `.env` calls it a text LLM. **Skip for Now** is fine.
- **Choose Your Cover Art.** Optional. Turn on **Generate Tailored Cover Art** to paint covers around your session and your people, on OpenAI at about 6 cents each, Gemini at about 4, or OpenRouter at about 7. If that's your text AI's service, it uses the same key and asks for none. Without it, covers come from your music provider at no extra cost. **Limit my covers** caps every generated cover, your music provider's included. Press **Save and Continue**.
- On the last screen, press **Start Your First Session**.

**You should now see** Liedmotif's home screen. Describe the moment you're in and start a session.

**Where the spending limits are later:** **Settings** is in the account menu, under your picture in the corner.

- **Yours:** **Settings › Cost Limits**, under **Usage**. It opens **Cost Controls**, with **Limit my tracks**, **Daily limit** and **Monthly limit**.
- **Your friends':** every invite carries its own budget, and **Settings › Members › Shared Budget** caps all your friends together. Set that one to what you actually want to spend.
- **The backstop:** your prepaid sunoapi.org credit.

## 11. Invite Friends

1. Open **Settings › Members**.
2. Under **Invite Someone**, type your friend's name in **Who is this invite for?**.
3. Pick a budget and adjust the numbers. **One-Time** is one total that never renews. **Rolling** is a set of limits that reset daily and at the start of each month.
4. Press **Create Invite Link**. An **Invite link** box appears. Press **Copy**, because the link is shown once and works once. It expires after 7 days.
5. Send it to your friend in any messenger.

Your friend opens the link and sees a welcome with their name. They fill in **Your name**, **Email**, **Password** and **Confirm password**, then press **Create My Account**. That's all: they listen from any browser, anywhere, with nothing to install.

You need no email setup for this. If you'd like Liedmotif to mail invites and password resets itself, see [Email and storage](/docs/email-and-storage).

To take access away, press **Disable Account** on your friend's card under **Settings › Members**. You can remove an invite nobody has used yet with **Revoke** under **Open Invites**. [Members](/docs/members) has the rest.

**You should now see** your friend's card under **Members** once they've created their account.

## 12. Keep Copies off the Server

A server can break or be deleted, so keep two things on your own computer.

**The `.env` file, once, now.** It holds keys that can never be recovered. Without it, your saved provider keys and your backups can't be read. Run this on **your own computer**. If your terminal line still names the server, type `exit` first.

```bash
scp ubuntu@203.0.113.10:/opt/liedmotif/.env liedmotif.env
```

That saves `liedmotif.env` in the folder your terminal is in, usually your home folder. Move it to a password manager or a USB stick, never to a shared folder or an email. Copy it again whenever you change `.env`.

**A backup, now and then.** Once a month is a good start. Liedmotif backs itself up every week on its own, on Sundays at 03:00, and keeps the last 4, but those backups sit on the same server. A backup your server provider makes usually stays with that provider too, so neither counts as a copy elsewhere. Open **Settings › Backups** and press **Back Up Now**. Wait for the new entry to appear, then press **Download** next to it. The file is encrypted and opens only with the passphrase in `.env`.

**You should now see** `liedmotif.env` and a `liedmotif-backup-….tar.enc` file on your own computer. Test a restore once, so you know your backup works. [Backups](/docs/backups) covers restoring one.

## First-Run Safety

Setup creates the only admin, and whoever reaches it first gets it. On the internet, that's a real race: scanners find new hosts within minutes of a new DNS or certificate entry. So the installer puts a `SETUP_TOKEN` in your setup link before Liedmotif can be reached, and setup refuses everyone without it.

**Treat the link as a secret.** It lands in your browser history, and in the logs of any proxy you put in front of Caddy. Caddy's own log hides it. Once the admin exists, setup locks and the token grants nothing. [The setup token](/docs/privacy-and-security#the-setup-token) has the details, including how to set one on an install by hand.

## Keep Your Server Healthy

**Set your storage quota.** Liedmotif stops making new tracks when it reaches its quota, 10 GiB by default, and keeps playing everything it already has. Set it to what your disk can really hold under **Storage quota** in **Settings › Cost Limits**. That's about 20 GiB on a 40 GB plan, because the system, the app, the database and your logs need room too. Never set it to the plan's full disk size, and check the disk itself now and then with `df -h`, because the quota doesn't count the database, backups or Docker. [Alerts](/docs/alerts) can warn you as the quota fills.

**When the disk runs short,** move to a bigger plan, or move your music to [S3-compatible storage](/docs/email-and-storage). Deleted tracks free up room too.

**Add swap as insurance.** One very large image upload can push memory well past normal. If `free -h` shows no swap, this adds 2 GB, which costs far less than extra RAM you rarely use:

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

**Restart when asked.** The server installs its own security updates. When you log in and see `*** System restart required ***`, run `sudo reboot`. Liedmotif starts again by itself a minute later.

**Update Docker yourself.** Docker never updates on its own, because an upgrade restarts every container and would stop the music at a random moment. When nobody's listening, run `sudo apt update && sudo apt upgrade`.

**Update Liedmotif** by pressing **Back Up Now** in **Settings › Backups**, then running the install line from step 7 again. Liedmotif is offline for about a minute, and it ends with `Liedmotif <version> is running at https://music.example.com`. [Updates](/docs/updates) has the details.

## Running Behind a Proxy Such as Cloudflare

You don't need a proxy, because Caddy handles HTTPS on its own. Using Cloudflare for **DNS only** is fine and needs no changes. The rest of this section applies if something stands between your visitors and Caddy, such as a cloud load balancer or Cloudflare's proxy.

> **Don't send your music through Cloudflare's free CDN.** Don't proxy or cache `/api/audio`. Cloudflare may act on large-file delivery that's out of proportion to the rest of a site, unless it comes from one of its own hosting services.

**Skip the DNS check.** A proxied domain points at the proxy on purpose, and so does a domain on a floating IP, so the installer would stop. This turns the check off:

```bash
curl -fsSL https://github.com/bergie81/liedmotif/releases/latest/download/install.sh | LIEDMOTIF_SKIP_DNS_CHECK=1 bash -s -- --domain music.example.com
```

Nothing protects you from failed certificate tries now, so make sure the domain really reaches this server first.

**Tell Liedmotif how many proxies there are.** Limits on failed sign-ins and on invite, reset and setup attempts go by each visitor's address, and Liedmotif needs to know which address to believe. Set this in `.env`:

| `TRUSTED_PROXY_HOPS` | When |
| --- | --- |
| `1` | The default: Caddy alone at the edge |
| `2` | Visitor, then a load balancer or proxy, then Caddy |
| `0` | Nothing in front of the app at all. The limits still work, but everyone shares them |

**Tell Caddy too.** In `/opt/liedmotif/.env`, name your proxy's address range, or several separated by spaces. Use the range your proxy really sends from, for example:

```bash
CADDY_TRUSTED_PROXIES=10.0.0.0/8
```

Then apply both changes:

```bash
cd /opt/liedmotif
sudo docker compose up -d --force-recreate web caddy
```

The two settings have to agree:

- **Set too low,** every visitor looks like the proxy, and ten failed sign-ins by anyone lock out everybody.
- **Set too high,** a visitor can write their own address, and the limits stop working.
- **Set to something that isn't a number,** Liedmotif refuses to start, which is on purpose.

`CADDY_TRUSTED_PROXIES` doesn't change `TRUSTED_PROXY_HOPS`, so set both. Updates keep them, because they live in `.env`.

**Keep tokens out of your proxy's logs.** Invite, reset and confirm links carry a one-time token in their path, and the setup link carries one too. Exclude `/join/*`, `/reset/*`, `/confirm/*` and `/setup` from request logging on anything in front of Liedmotif. An invite that sits in a log for 7 days is an account someone can claim.

**Run one copy of the web app.** The sign-in limits live in its memory, so two copies would double every limit, and each restart resets them.

A Cloudflare Tunnel is a different setup, with its own steps in [On your phone](/docs/install/phone-access#cloudflare-tunnel).

## Common Problems

### Connecting to the Server

- **`Connection timed out` or `Connection refused`.** Check the IP address against the one your provider shows. A brand-new server can take a few more minutes to start.
- **`Permission denied (publickey,password)` on your first login.** Check the username your provider gave you, often `ubuntu`, `debian` or `root`. A password stays invisible while you type, so type it slowly, or paste it.
- **The connection closed right after the password change.** That's normal. Log in again with the new password.
- **`ssh` still asks for the server password after you set up a key.** Run the copy command again and watch for errors. On Windows, check that the key file exists: `type $env:USERPROFILE\.ssh\id_ed25519.pub` prints one line starting with `ssh-ed25519`. Don't turn off password login until key login works.
- **Your AI assistant can't connect, but you can.** Your key probably has a passphrase, which the assistant can't type. Run `ssh-add ~/.ssh/id_ed25519` in your own terminal, enter the passphrase once and let the assistant try again.
- **`WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!`** This happens after you reinstall the VPS. Run `ssh-keygen -R 203.0.113.10` and connect again.
- **Locked out, or on a new computer.** Open your server in your provider's control panel and look for a console in the browser, often called Console, KVM or VNC. It works without SSH. Log in with your server password, which you may have to set there first. To add a new computer's key, paste that computer's `id_ed25519.pub` line into `~/.ssh/authorized_keys`. To turn password login back on, run `sudo rm /etc/ssh/sshd_config.d/00-no-passwords.conf && sudo systemctl restart ssh`.

### The Domain and the Installer

- **The installer stops with `has no DNS record yet`.** The record isn't live yet, or has a typo. Check [step 4](#4-point-the-domain-at-your-server), wait a few minutes and run the same line again. The server may remember the old answer for a while.
- **The installer stops with `points at …, but this server's address is …`.** A record still points elsewhere. Set the `A` record to the address it names, and delete every other `A` and `AAAA` line for that name.
- **`Warning: could not look up this server's public IP address`.** The installer couldn't check the record and carries on. If it later stops at `Waiting for Liedmotif to answer`, check the record by hand.
- **The installer stops with `Liedmotif is already installed on this machine, in …`.** Liedmotif already runs from that folder, so nothing was changed. To update it, run the same line with `--dir` and the folder the message names.
- **`curl: command not found`.** Run `sudo apt-get update && sudo apt-get install -y curl`, then the install line again.
- **`Liedmotif did not answer within 300 seconds`.** Usually ports 80 and 443 are blocked, or the DNS record changed during the install. Check [step 5](#5-check-that-ports-80-and-443-are-open), then run the same line again. A slow server can [get more time](/docs/install/home-server#give-a-slow-machine-more-time).
- **You lost the setup link.** Run `grep '^SETUP_TOKEN=' /opt/liedmotif/.env` on the server. Your link is `https://music.example.com/setup?token=` followed by the value after the `=`.
- **Docker commands say "permission denied".** Your user isn't in the `docker` group. Put `sudo` in front of `docker compose`.

### The App

- **Pressing Create Admin answers `Setup is not available.`** The link is missing its `?token=…` part. Open the full link from step 7.
- **The setup page sends you to the sign-in page.** The admin account already exists. Sign in with it.
- **Save and Continue stays grey on the music screen.** Press **Test the Key** first. The button turns on once the test answers `Music provider reachable; … credits available.`
- **`The music provider rejected these credentials.`** The key has a typo or was deleted at sunoapi.org. Create a new one, paste it and press **Test the Key** again. After setup, change it under **Settings › AI Providers**.
- **Sign-in fails, or your saves are refused.** Check the address bar. Liedmotif accepts only the one address in `APP_PUBLIC_URL`, which here is your domain.
- **You forgot the admin password.** See [Troubleshooting](/docs/troubleshooting).

### Friends

- **The invite says `This link is no longer valid.`** It was already used, expired after 7 days, or was revoked. Create a new invite.
- **The invite says `You are already signed in`.** It was opened in a browser where you're signed in. Send it to your friend to open on their own device.

## Uninstall

> **`docker compose down -v` deletes your music, your database and every backup on this server, and it can't be undone.** Download a backup from **Settings › Backups** first if you might want your library back, and keep your copy of `.env`, because the download opens only with it.

To keep your data in Docker's volumes, leave out `-v`.

```bash
cd /opt/liedmotif
sudo docker compose down -v
sudo rm -rf /opt/liedmotif
```

Docker stays installed, and the automatic security updates stay on. If you're done with the server altogether, cancel it with your provider, and remove the DNS record from step 4.
