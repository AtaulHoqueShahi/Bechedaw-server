# Bechedaw API (`app/`)

Express 5 + MongoDB (native driver) backend for Bechedaw.com: Better Auth
(email/password, Google OAuth, JWT/JWKS), marketplace orders with Stripe
Checkout verified server-side (no webhooks), Gemini assistant, ImgBB
uploads, and MongoDB-aggregation analytics. Full endpoint details:
[`../BACKEND_API_REFERENCE.md`](../BACKEND_API_REFERENCE.md).

## Requirements

- **Node.js ≥ 20** (uses global `fetch`, `FormData`, `AbortSignal.timeout`)
- MongoDB (Atlas free tier works) reachable from the server

## Installation

```bash
cd app
npm install
cp .env.example .env   # fill in values — see below
npm run seed           # optional: demo admin/buyer/seller + categories + sample listings
npm run dev            # nodemon on http://localhost:5000
# or: npm start        # plain node (production)
```

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Start with nodemon (auto-restart) |
| `npm start` | Start `src/server.js` directly |
| `npm run seed` | Create demo accounts (`admin@bechedaw.test`, `buyer@bechedaw.test`, `seller@bechedaw.test`, password from `SEED_PASSWORD`, default `Bechedaw@123`), 6 categories, 4 approved listings. Idempotent |
| `npm run lint` | ESLint (0 errors expected) |

## Environment variables

Copy `.env.example` to `.env`. Names only (never commit real values):

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | no (default 5000) | Listen port |
| `NODE_ENV` | no | Runtime label (e.g. `development`/`production`) |
| `MONGODB_URI` | **yes** | MongoDB connection string (Atlas) |
| `DB_NAME` | no (default `bechedaw`) | Database name |
| `BETTER_AUTH_SECRET` | **yes** (≥32 chars) | Session/JWT signing secret; generate with `openssl rand -base64 32` |
| `BETTER_AUTH_URL` | recommended | Public base URL of this API, e.g. `http://localhost:5000`. Google callback becomes `{BETTER_AUTH_URL}/api/auth/callback/google` |
| `FRONTEND_URL` | **yes** | Comma-separated web origins: CORS allow-list + Stripe success/cancel URLs |
| `TRUSTED_ORIGINS` | recommended | Better Auth trusted origins; falls back to `FRONTEND_URL` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | optional | Enables Google OAuth when **both** are set; otherwise the provider is not registered and email/password still works |
| `STRIPE_SECRET_KEY` | optional | Enables Stripe Checkout. Without it, orders are created but checkout returns a 503-style error and payments stay pending |
| `STRIPE_CURRENCY` | no (default `bdt`) | Checkout currency |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | optional | Enables live Gemini answers in the assistant; without a key the assistant falls back to deterministic answers over real listings |
| `IMGBB_API_KEY` / `IMGBB_API_URL` | optional | Enables `POST /api/uploads/image`; without a key the endpoint returns 503 |
| `SEED_PASSWORD` | seed only | Password for seeded demo accounts |

Backend-only secrets (never expose to the frontend):
`BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_SECRET`, `STRIPE_SECRET_KEY`,
`GEMINI_API_KEY`, `IMGBB_API_KEY`, `MONGODB_URI`.

## MongoDB Atlas setup

1. Create a cluster, a database user, and allow your server's IP/network
   access.
2. Copy the SRV connection string into `MONGODB_URI`.
3. Start the server — indexes are created at boot (`ensureIndexes`):
   unique category names, listing/order query indexes, unique
   `reviews.orderId`, unique `payments.orderId`, and a **partial** unique
   `payments.transactionId` index (non-null values only, so any number of
   pending payments can coexist).
4. Collections are created lazily by Better Auth and the feature routes.

Better Auth tables used: `users`, `sessions`, `accounts`,
`verifications`, `jwks`, plus app collections `categories`, `listings`,
`orders`, `payments`, `reviews`, `sellerApplications`, `notifications`.

## Authentication notes

- Routes accept the Better Auth session cookie **or** a JWT
  (`Authorization: Bearer …`, issued by `GET /api/auth/token`, verified
  against `GET /api/auth/jwks` with `jose`). Roles (`admin|user|seller`)
  are assigned server-side at registration
  (`registrationType: buyer|seller`); clients cannot set `role`.
  Google sign-ups always become buyers. See
  [`../BACKEND_API_REFERENCE.md`](../BACKEND_API_REFERENCE.md) for RBAC
  per endpoint.
- **Google OAuth:** authorize redirect URI
  `{BETTER_AUTH_URL}/api/auth/callback/google` in Google Cloud Console.
  The post-login return to the frontend (`callbackURL` at sign-in
  initiation) is a separate, absolute frontend URL.

## Testing

- `npm run lint` — static checks.
- Smoke: `curl http://localhost:5000/api/health` → `database:"connected"`.
- Auth smoke: register/login via `/api/auth/*`, then `GET /api/users/me`
  with the cookie or a JWT from `/api/auth/token`.
- Payments: use Stripe **test-mode** keys/cards
  (`4242 4242 4242 4242`); success requires server-side verification via
  `POST /api/payments/verify` — never mark paid from the browser alone.

## Deployment requirements

- Set `BETTER_AUTH_URL` to the public API URL, `FRONTEND_URL`/
  `TRUSTED_ORIGINS` to the deployed web origin(s), and update the Google
  OAuth redirect URI + Stripe webhook-free return URLs accordingly
  (success/cancel URLs derive from `FRONTEND_URL`).
- Run with `npm start` behind any Node host/process manager; ensure the
  MongoDB network allow-list includes the host.
- Verify `GET /api/health` after deploy.
