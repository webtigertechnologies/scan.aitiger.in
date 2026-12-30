# Deployment on a VPS

These steps use only the files in this repository. A server with 2 processor cores, 4 GB of memory and 40 GB of disk is a sensible start. At rest the whole set uses about 400 MB of memory, but building the image needs around 3 GB. The commands are for Ubuntu 24.04. Replace `crm.example.com` with your domain.

## 1. DNS

Create an `A` record from `crm.example.com` to the server's address, and an `AAAA` record only if the server has IPv6. Wait until `dig +short crm.example.com` shows the address. The HTTPS certificate cannot be issued before that.

## 2. Server and firewall

```bash
sudo apt update && sudo apt upgrade -y
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443
sudo ufw enable
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"    # then sign out and in again
```

Only Caddy publishes ports. PostgreSQL, Redis and the app can be reached only inside Docker's own network. Docker opens published ports past `ufw`, so never add `ports:` to the database services.

## 3. Get the code and create the settings

```bash
git clone https://github.com/webtigertechnologies/scan.aitiger.in.git cardloop
cd cardloop
./scripts/setup-vps.sh crm.example.com
```

This writes `.env` with new random secrets, readable only by you. **Copy `ENCRYPTION_KEY` to a password manager now.** Add Meta, Google and email settings later as described in [INTEGRATIONS.md](INTEGRATIONS.md).

## 4. Start

```bash
docker compose build
docker compose up -d --wait
```

`up` runs the database migrations first, then the web app and the worker, then Caddy, which gets the HTTPS certificate by itself. To run the migrations on their own:

```bash
docker compose run --rm migrate
```

## 5. Check

```bash
docker compose ps
curl https://crm.example.com/api/v1/health/ready
```

The answer should be `{"status":"ok","checks":{"app":true,"database":true,"queue":true}}`. Sign-in needs the company's WhatsApp number, so make the first account on the server:

```bash
docker compose exec web node dist/sign-in-link.js 9876543210 "Your Name"
docker compose exec web node dist/admin-grant.js 9876543210
```

Open the link within 15 minutes, then connect the number as described under **Sign-in codes** in [INTEGRATIONS.md](INTEGRATIONS.md). After that anyone can sign in with their mobile number. To stop strangers from signing up, set `SIGNUP_ENABLED=false` in `.env` and run `docker compose up -d`. Invitations keep working.

| Address | Use |
| --- | --- |
| `/api/v1/health` | The web app answers |
| `/api/v1/health/ready` | The app, database and queue all work. Point your uptime monitor here. |
| Worker, port 3001, inside Docker only | Used by the container health check |

## People's own card domains

A person can connect a domain to their digital card. Caddy answers for every domain that leads to this server, but asks the app first and gets a certificate only for a domain whose owner proved control. Keep ports 80 and 443 open. With another reverse proxy you have to set up those certificates yourself. It must pass on the original `Host` header.

## Show, approve, release

Every change goes through the same three steps. Nothing is released by a merge alone, and GitHub has no access to the server.

1. **Show it locally.** On the Mac, in the local copy: `./scripts/preview.sh <branch>`. It saves the local data, builds the branch and starts it at https://localhost. The branch must contain the newest `main`, so that what is approved is exactly what goes live.
2. **Wait for approval.** If it is rejected, `./scripts/preview.sh main` goes back. If the change altered the database in a way `main` does not know, the data from before the preview is put back. What was entered during the preview stays in `backups/preview`.
3. **Release it.** Merge the branch into `main` on GitHub, then run `./scripts/release.sh <commit>` with the commit that the preview printed. Afterwards, `./scripts/preview.sh main` puts the local copy on `main` too and keeps its data.

`release.sh` stops before touching the server if the commit was never shown locally, is not merged, or if `main` holds anything else besides it. On the server, `deploy.sh` then:

- builds the new version while the old one keeps running,
- saves a backup, with the app paused first if the database changes,
- starts the new version and checks the app, the database, the queue and the worker,
- goes back to the old version by itself if any of this fails, with the backup restored if the database changed.

It touches only this app's containers. If other sites share the server, list them in `LIVE_WATCH`, and the release reports any that answer differently afterwards.

```bash
./scripts/release.sh --check    # compare main with the live version, change nothing
./scripts/release.sh --undo     # go back to the version before the last release
```

If the last release changed the database, `--undo` asks for `--lose-new-data`, because everything saved since that release is lost.

A new setting in `.env.example` has to be added to `.env` on the server before the release. A migration that is on `main` is never edited; add a new one.

### Set up releases once

The server needs the repository cloned on `main`, and a login by SSH key for a user who may run `docker` directly or with `sudo` without a password. On the Mac, create `.env.release` in the local copy. Git ignores it.

```bash
LIVE_URL=https://crm.example.com
LIVE_SSH=user@203.0.113.10
LIVE_KEY=$HOME/.ssh/your_key
LIVE_DIR=/opt/cardloop
LIVE_WATCH="https://another-site.example.com https://third-site.example.com"
```

### If a release needs a person

The log is `.git/cardloop-deploy.log` in the app's folder on the server. If it ends with `NEEDS A PERSON NOW`, going back failed too. The backup's name is in the log, and [Restore](#restore) brings the data back.

## Back up

```bash
./scripts/backup.sh
```

This saves the database (`.dump`) and the private files (`.files.tgz`), checks that both can be read, and deletes backups older than 14 days (`KEEP_DAYS=30` changes that, `0` keeps all). Run it every night:

```bash
(crontab -l 2>/dev/null; echo "15 2 * * * cd $HOME/cardloop && ./scripts/backup.sh >> $HOME/cardloop-backup.log 2>&1") | crontab -
```

Backups contain personal data, and a backup on the same server does not survive losing the server. Copy them, encrypted, to another place, for example with `rclone` or `restic`. Keep `ENCRYPTION_KEY` separately. If you use S3 storage, the files are in the bucket and need its own versioning or backup.

## Restore

```bash
./scripts/restore.sh backups/cardloop-20270101-021500
```

It asks before replacing anything. On a new server, do steps 1 to 3, put the old `ENCRYPTION_KEY` and `SESSION_SECRET` in `.env`, build, and then restore. Waiting jobs are cleared and the worker queues unfinished work again. Practise this once before you need it.

## Logs

```bash
docker compose logs -f web worker
docker compose logs --since 1h worker | grep '"level":50'
```

Logs are one JSON object per line. Level 30 is information, 40 a warning, 50 an error. They leave out tokens, passwords, message text and contact details. An error page shows a reference that matches `requestId`. Each container keeps at most 100 MB.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| No certificate | `docker compose logs caddy`. Usually DNS does not point here yet, or port 80 is blocked by the hosting company's own firewall. |
| `Set POSTGRES_PASSWORD in .env` | Run the setup script, or start Compose from the project folder. |
| `password authentication failed` | `POSTGRES_PASSWORD` was changed after the first start. The database keeps its first password. Set the old one again, or change it with `ALTER USER`. |
| `migrate` exits with an error | `docker compose logs migrate`. The app does not start on a half-migrated database. |
| Build stops with exit code 137 | Out of memory. Add 2 GB of swap, or build on another machine and move the image with `docker save` and `docker load`. |
| Everything is slow or unhealthy | `docker stats` and `df -h`. A full disk stops PostgreSQL. |
| Work waits and never finishes | `docker compose ps worker`, then **Background jobs** in the app. |

## Managed hosting instead

Compose on a VPS is the supported setup. The same image also runs on a container platform if you provide PostgreSQL, Redis with persistence and the `noeviction` policy, S3 storage, and two services: the default command for the web app and `node dist/worker.js` for the worker. Run `node node_modules/prisma/build/index.js migrate deploy` before each release and set `TRUST_PROXY=true`. Serverless hosting alone is not enough, because the worker must run all the time.
