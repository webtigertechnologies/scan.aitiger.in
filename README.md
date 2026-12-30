# Cardloop

Cardloop is a web app for people who meet a lot of people. Send a business card photo on WhatsApp or upload it, check what was read, add what you talked about, and get reminded to follow up. A team shares the contacts, the follow-ups and one WhatsApp inbox.

WhatsApp works through Meta's own API. Each customer connects their own WhatsApp Business account inside the app. No other messaging provider is involved.

**Nothing external is connected in this repository.** The app runs without any outside account and says clearly what is not connected. See [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## Run it on your computer

You need Node.js 22.12 or newer (24 LTS recommended), PostgreSQL 16 or newer, and Redis 7 or newer. If you have Docker, this starts the two databases with the password that `npm run setup` creates:

```bash
npm ci
npm run setup                 # writes .env with new random secrets
docker run -d --name cardloop-pg -p 5432:5432 -e POSTGRES_USER=cardloop -e POSTGRES_DB=cardloop \
  -e POSTGRES_PASSWORD="$(grep ^POSTGRES_PASSWORD= .env | cut -d= -f2)" postgres:17-alpine
docker run -d --name cardloop-redis -p 6379:6379 redis:8-alpine
npm run db:migrate            # creates the tables
npm run db:seed               # optional: fictional demo data, prints the sign-in
```

Then start the app and the worker, each in its own terminal:

```bash
npm run dev
npm run dev:worker
```

Open http://localhost:3000. The worker reads cards, sends reminders and does all other background work, so without it scans stay on "Queued".

To try the whole production setup on your computer instead, use Docker Compose. It serves https://localhost with a certificate your browser will warn about:

```bash
./scripts/setup-vps.sh localhost     # only if you have no .env yet
docker compose up -d --build --wait
```

For a real server, follow [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Changes are shown locally, approved and then released: [how](docs/DEPLOYMENT.md#show-approve-release).

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev`, `npm run dev:worker` | Development web app and worker |
| `npm run build` | Production build of both |
| `npm start`, `npm run start:worker` | Run the production build |
| `npm run typecheck`, `npm run lint`, `npm test` | Type check, lint, unit tests |
| `npm run test:integration` | Runs the production build against a local stand-in for Meta and Google. Needs `npm run build` first and an empty database named `cardloop_test` (change it with `TEST_DATABASE_URL`). **Its tables are cleared.** |
| `npm run db:migrate` | Apply migrations |
| `npm run db:migrate:dev` | Create a migration after changing `prisma/schema.prisma` |
| `npm run db:seed` | Demo workspace with fictional people |
| `npm run admin:grant -- person@example.com` | Make someone a server administrator, with the super admin panel at `/admin` |

## How it is put together

```
Browser ─┐                     ┌─ PostgreSQL (all records)
Meta ────┼─ Caddy ─ Next.js ───┤
Google ──┘         web app     └─ Redis (queues, rate limits) ─ Worker ─ Meta, Google, SMTP, AI
```

- `src/app` holds the pages. `src/app/api/v1/[...path]` hands every request to `src/server/api/router.ts`, which checks sign-in, role, origin, rate limit and input in one place.
- `src/server/services` holds the rules. Every query is limited to the signed-in workspace.
- `src/server/adapters` is the only code that talks to outside services: `meta`, `google`, `email`, `ai`, `storage`, `maps` and `billing`.
- `src/worker` runs the queues. Work is saved in PostgreSQL first and queued second, and a sweep every minute picks up anything that was missed.
- `src/lib` holds plain functions such as card parsing, dates and templates.

Main versions: Next.js 16.5, React 19.3, TypeScript 6.0, Prisma 7.10, BullMQ 6.9, Zod 4.6. Styles are plain CSS. TypeScript 6 and ESLint 9 were chosen because the current Next.js lint rules support them.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| "Invalid environment" at start | The message names each wrong setting. Compare `.env` with `.env.example`. |
| "This request came from another site" | Open the app at exactly the address in `APP_URL`. |
| Signed out at once | With an `https://` `APP_URL` the cookie needs HTTPS. Use `http://localhost:3000` in development. |
| Cards stay on "Queued" | The worker is not running, or uses another `REDIS_URL`. |
| WhatsApp is not connected | Expected until the Meta settings exist. See [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md). |

## More

[Product](docs/PRODUCT_SPEC.md) · [Integrations](docs/INTEGRATIONS.md) · [Deployment](docs/DEPLOYMENT.md) · [Security and privacy](docs/SECURITY_AND_PRIVACY.md) · [Admin guide](docs/ADMIN_GUIDE.md)
