# Deploying Hetal Homemade's ERP on AWS

> ## WARNING: back up `AES_DB_KEY` before the catalogue is loaded
>
> Mobile numbers, addresses, the catalogue, orders, amounts and other private fields are encrypted in the database with `AES_DB_KEY`.
> **If this key is lost, they can never be read again.** A database backup does not help, and there is no reset.
>
> - Save it in a password manager, and keep a second copy somewhere else (for example printed, in a locked place).
> - A GitHub secret cannot be read back, and the EC2 instance can be lost. Neither one is a backup.
> - Never change it once there is data. A restored database only opens with the key it was written with.

> **The GitHub workflows are removed for now.** Nothing deploys or builds on a push. Where this guide mentions GitHub Actions
> (sections 4, 5, 7 and 8), it applies once they are restored: `git revert ":/Remove the GitHub workflows"`.

## What runs where

```
Browser, Windows app ---- HTTPS ----> EC2: nginx ---> 127.0.0.1:3003  PM2 "hetal-erp"  (/var/www/hetal-erp)
Interakt webhook -------------------^                 one Node process: Next pages + API, Socket.IO, scheduled jobs
                                                        |-> RDS PostgreSQL (TLS)
                                                        |-> S3 bucket: gift box photos (private), item photos (read through CloudFront)

push to main -> GitHub Actions: build, type check, rsync, write .env, yarn install, migrate, PM2 restart, health check
```

| Item | Value |
|---|---|
| Folder | `/var/www/hetal-erp` |
| PM2 app | `hetal-erp`, **exactly one instance** |
| Port | 3003, reached only through nginx (Kataria may use 3002 on the same machine) |
| Settings file | `/var/www/hetal-erp/apps/web/.env`, rewritten by every deploy |
| Health check | `GET /api/health` (answers 200; it does not test the database) |

Why one instance: the sign-in rate limit and the live connections are held in the process's memory, and each copy would run every scheduled job again. Do not use `pm2 scale` or raise `instances`.

## 1. AWS resources

Use one region for everything (for India, `ap-south-1`, Mumbai).

### EC2

- Ubuntu 24.04. `t4g.small` (2 GB, ARM) is enough for this app alone; take `t4g.medium` if it shares the machine with Kataria.
- Give it an Elastic IP and point a DNS name at it (the examples use `erp.example.com`).
- Security group, inbound: **80** and **443** from anywhere, **22** for SSH. GitHub-hosted runners have changing addresses, so 22 must be reachable by them: allow key login only and install `fail2ban`.
- **Never open 3003.** In production the app listens on `127.0.0.1` only, so nginx is the only way in; keep the port closed as a second line of defence. `BIND_ADDRESS` changes this and should stay unset.

### PostgreSQL

Any PostgreSQL 17 or newer works, including one you host yourself on EC2. Use `DATABASE_SSL=true` whenever the app
reaches it over a network you do not control. For Amazon RDS:

### RDS PostgreSQL

- PostgreSQL 17 (development uses 17). Create a database, for example `hetal_erp`, and a user for the app.
- **Public access: No.** Its security group allows 5432 only from the EC2 instance's security group.
- Turn on automated backups (7 days or more) and deletion protection.

### S3

- One bucket with **Block all public access** on. Three kinds of file live in it:
  - **Gift box photos** (`<prefix>/photos/`) are private: the server uploads them and reads them through short-lived signed links.
  - **Item photos** (`<prefix>/products/`) are sent by the browser or desktop app straight to S3 with a one-minute presigned POST
    (at most 8 MB; JPG, PNG or WebP), and are read and downloaded through CloudFront.
  - **Order files** (`<prefix>/files/`: photos, PDF, Word, Excel, CSV, text; at most 15 MB) are private. They are sent straight
    to S3 with a five-minute presigned POST and read through signed links that last an hour.
- A CORS rule on the bucket allowing `POST` from the web address, `app://hetal` and, for development, `http://localhost:3000`
  and `http://localhost:5173`.
- A CloudFront distribution in front of the bucket, with origin access control, and `AWS_CLOUDFRONT_DOMAIN` set to its address.
  **Let it, and the bucket policy, read `<prefix>/products/*` only.** A distribution that serves the whole bucket hands the
  private folders to anyone who has a file's address.
- An IAM user for the app (the app needs an access key; it does not use an instance role) with only this policy. The bucket name goes in place of `YOUR-BUCKET`, and the prefix must match `AWS_S3_KEY_PREFIX`.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "HetalHomemadeFiles",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::YOUR-BUCKET/hetal-homemade/*"
    }
  ]
}
```

## 2. Server set-up (once)

SSH in as the user that will run the app (`ubuntu`).

```bash
sudo apt update && sudo apt install -y nginx rsync curl fail2ban

# Node 24 (the app needs 22.12 or newer), Yarn through corepack, PM2
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
sudo corepack enable
sudo npm install -g pm2

# the app folder, owned by the SSH user
sudo mkdir -p /var/www/hetal-erp && sudo chown -R "$USER":"$USER" /var/www/hetal-erp

# swap, recommended on 2 GB
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab

# the certificate bundle of Amazon RDS
sudo mkdir -p /etc/ssl/rds
sudo curl -fsSL -o /etc/ssl/rds/global-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
sudo chmod 644 /etc/ssl/rds/global-bundle.pem
```

### How the RDS certificate is trusted

With `DATABASE_SSL=true` the app verifies the database's certificate. RDS certificates are signed by Amazon's own authority, which Node does not trust by default, so Node is given the bundle through `NODE_EXTRA_CA_CERTS`.

- Node reads that variable only when it starts, so **it does nothing inside `.env`**.
- `ecosystem.config.cjs` sets it for the running app, and the deploy workflow sets it for the migrations, both when `/etc/ssl/rds/global-bundle.pem` exists.
- For any command you run by hand on the server, export it first: `export NODE_EXTRA_CA_CERTS=/etc/ssl/rds/global-bundle.pem`
- Do not add `?sslmode=...` to `DATABASE_URL`: it replaces the app's own TLS setting.

## 3. The production `.env`

Write it on your PC, **outside the repository**. Do not copy the development `.env`. Make each key with its own run of this command:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

```dotenv
NODE_ENV=production
APP_URL=https://erp.example.com
TRUST_PROXY=1

DATABASE_URL=postgres://USER:PASSWORD@your-db.xxxxxxxx.ap-south-1.rds.amazonaws.com:5432/hetal_erp
DATABASE_SSL=true

AES_DB_KEY=          # 32 bytes, base64. BACK IT UP (see the warning above)
AES_QUERY_KEY=       # another one
AES_TRANSPORT_KEY=   # another one
JWT_ACCESS_SECRET=   # another one (at least 32 characters)

DESKTOP_ORIGINS=app://hetal

AWS_REGION=ap-south-1
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
AWS_S3_BUCKET=YOUR-BUCKET
AWS_S3_KEY_PREFIX=hetal-homemade
AWS_CLOUDFRONT_DOMAIN=            # the address item photos are read from, without https://

INTERAKT_API_KEY=
INTERAKT_WEBHOOK_SECRET=

# Text messages (MSG91), for an administrator's codes. See below.
MSG91_AUTH_KEY=
MSG91_OTP_SENDING_TEMPLATE=
```

- **Text messages:** `MSG91_AUTH_KEY` and `MSG91_OTP_SENDING_TEMPLATE`, the same two as PrepDesk. The template is a
  DLT-approved Flow template whose first variable takes the business's name and second the code. Optional:
  `MSG91_CLIENT_NAME` (default "Hetal Homemade"), `MSG91_VAR_CLIENT` and `MSG91_VAR_OTP` (default `var1`, `var2`). The
  codes approve price changes and reset an authenticator. Without the key a production server sends nothing and says so;
  a development machine prints the code in the terminal. Each administrator needs their own mobile number under Staff.

- Developers must not have a copy of this file or its `AES_DB_KEY`: whoever has the key can read the data (see
  [architecture](architecture.md#who-can-read-the-data)).
- `APP_URL` must be the real `https://` address: sign-in cookies and the order links sent on WhatsApp depend on it.
- Leave `PORT` out (PM2 sets 3003). Optional: `ACCESS_TOKEN_TTL_MINUTES` (60), `REFRESH_DAYS` (30), `JOBS_ENABLED` (1; `0` stops the scheduled jobs).
- Put a value in quotes if it contains `#`. In `DATABASE_URL`, URL-encode special characters in the password (`@` is `%40`, `#` is `%23`).
- The full list, with the rules for each value, is `apps/web/src/server/env.ts`.

## 4. GitHub secrets

Make a key pair used only for deploys, and add the public half to the server:

```bash
ssh-keygen -t ed25519 -f hetal-deploy -C github-actions -N ""
# append hetal-deploy.pub to ~/.ssh/authorized_keys on the server
```

Encode the `.env` without printing it (Windows PowerShell; on Linux, `base64 -w0 production.env`):

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\to\production.env")) | Set-Clipboard
```

In the repository: **Settings, Secrets and variables, Actions, New repository secret**.

| Secret | Value |
|---|---|
| `HETAL_EC2_HOST` | the instance's public DNS name or IP |
| `HETAL_EC2_USER` | the SSH user, for example `ubuntu` |
| `HETAL_EC2_SSH_KEY` | the **private** key file `hetal-deploy`, all of it, including the `BEGIN` and `END` lines |
| `HETAL_BASE64_ENCODED_ENV` | the encoded `.env`, one line |

Then delete the local key files. Keep the production `.env` only in your password manager.

## 5. First deployment

1. The workflow deploys from `main`. A new local repository may be on `master`: rename it with `git branch -M main`, commit and push to GitHub.
2. Watch **Actions, Deploy web app (EC2)**. To run it again by hand: **Run workflow**.
3. On a new database, load the catalogue and create the first administrator, once, on the server:

   ```bash
   cd /var/www/hetal-erp
   export NODE_EXTRA_CA_CERTS=/etc/ssl/rds/global-bundle.pem   # RDS only
   yarn catalogue:load
   ADMIN_NAME="Full Name" ADMIN_EMAIL=you@hetalshomemade.com ADMIN_PHONE=9XXXXXXXXX ADMIN_PASSWORD='choose-one' yarn admin:create
   ```

   **Confirm the catalogue prices marked "Check price" with Hetal's before taking orders.**
4. Start PM2 at boot: run `pm2 startup`, run the `sudo` command it prints, then `pm2 save`. Rotate the logs: `pm2 install pm2-logrotate`.
5. nginx and HTTPS:

   ```bash
   sudo cp /var/www/hetal-erp/deploy/nginx.conf /etc/nginx/conf.d/hetal-erp.conf
   sudo sed -i 's/erp.example.com/YOUR-HOST/' /etc/nginx/conf.d/hetal-erp.conf
   sudo nginx -t && sudo systemctl reload nginx
   sudo snap install --classic certbot
   sudo certbot --nginx -d YOUR-HOST --redirect
   ```

6. Sign in at `https://YOUR-HOST` as that administrator, straight away: the first sign-in sets up their authenticator app. Save the recovery codes it shows.
7. Check: live updates work between two open browsers, a photo uploads, and an Excel export downloads.

## 6. Interakt webhook

1. Put `INTERAKT_API_KEY` and `INTERAKT_WEBHOOK_SECRET` in the `.env` and deploy **first**. Without the secret every call is refused, and Interakt switches a webhook off after 5 failures in 10 minutes.
2. In Interakt's developer settings, set the webhook URL to `https://<host>/api/webhooks/interakt`, use the same secret, and subscribe to incoming messages.
3. Send a WhatsApp message to the business number and check that it appears on the WhatsApp screen.

Sending a free-form reply is still to be confirmed with Interakt (see the note at the top of `apps/web/src/server/services/whatsapp.ts`).

## 7. Desktop installers (Windows and macOS)

The server address is built into the installer: nobody using the app is asked for it or can change it, so a new address means a new installer. `yarn dist:desktop` stops unless `HETAL_SERVER_URL` is set. Only `https://` addresses are accepted (plus `http://localhost:3000`, to try an installer on the PC that runs the server). `yarn dev:desktop` uses `http://localhost:3000` without being told.

### Windows

**On GitHub:** Actions, **Build desktop installer (Windows)**, **Run workflow**, type the address. Download the `HetalHomemadeERP-Setup` artifact from the finished run. (The button appears once the workflow file is on the default branch.)

**On a Windows PC:**

```powershell
yarn install
node node_modules/electron/install.js    # Electron 45 fetches its binary this way
$env:HETAL_SERVER_URL = "https://erp.example.com"
yarn dist:desktop
```

The installer is `apps/desktop/release/HetalHomemadeERP-Setup-<version>.exe`, with the version from `apps/desktop/package.json`. It is **not code signed**, so Windows SmartScreen warns on first run: **More info, Run anyway**. Buy a code signing certificate to remove the warning. There is no automatic update: install the newer file over the old one.

### macOS

A Mac installer can only be built on a Mac: there is no GitHub workflow for it yet, and electron-builder cannot make a `.dmg` on Windows or Linux. On the Mac, with Node 22.12 or newer, from a copy of the project (without `node_modules`):

```bash
corepack enable
yarn install
node node_modules/electron/install.js
HETAL_SERVER_URL="https://erp.example.com" yarn workspace @hetal/desktop dist:mac
```

It makes two files in `apps/desktop/release/`: `HetalHomemadeERP-<version>-arm64.dmg` for Apple silicon (M1 and later) and `HetalHomemadeERP-<version>-x64.dmg` for Intel Macs. Open the `.dmg` and drag the app to Applications.

The app is signed **ad hoc and not notarised**, so macOS blocks the first start of a downloaded copy. Open **System Settings, Privacy & Security** and choose **Open Anyway**, or run `xattr -dr com.apple.quarantine "/Applications/Hetal Homemade's ERP.app"`. After installing a newer version macOS may ask once to let the app use its saved sign-in in the Keychain. To remove these warnings, join the Apple Developer Program and, in `apps/desktop/electron-builder.yml`, remove `identity`, set `hardenedRuntime: true` and add `notarize: true` (electron-builder reads the Apple credentials from environment variables).

On a Mac keyboard the F keys need **fn** held down; the menus also offer Cmd+N (new order), Cmd+K (find), Cmd+R (refresh) and Cmd+, (settings).

## 8. Day to day

- **Logs and status:** `pm2 status`, `pm2 logs hetal-erp`, `pm2 restart hetal-erp`.
- **Change a setting:** edit your copy of the `.env`, update the secret, run the workflow. Edits made on the server are overwritten by the next deploy.
- **Failed deploy:** migrations run before the restart, so the old process keeps running. Its files on disk are already the new ones, though: fix the cause and deploy again soon, and do not restart or reboot in between.
- **Roll back:** open an older successful run and choose **Re-run all jobs**. Migrations are not undone: going back past one may need an RDS snapshot restored.
- **Administrator locked out** (phone and recovery codes both lost): **Reset by text message** on the code screen sends a code to the mobile on their account. If that is not possible: `yarn mfa:reset their@email` in the app folder on the server. Either way they set up again at once or at the next sign-in.
- **The server's clock** must be right (NTP, on by default on EC2): authenticator codes are refused if it is more than about a minute out.
- **Backups:** RDS automated backups, together with `AES_DB_KEY`. Either one alone is not enough.

## 9. What has been checked

Checked on the development PC: the workflow files parse as YAML and their shell scripts pass a syntax check, and the start command in `ecosystem.config.cjs` serves the existing production build.

**Not run yet:** either workflow on GitHub, rsync and `yarn install` on the server, PM2, nginx, the RDS TLS connection, S3, Interakt, and an installer built on a GitHub runner. Expect a small fix or two on the first real run; the failing step's log names what is missing.
