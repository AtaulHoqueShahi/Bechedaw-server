# Bechedaw.com — Community Buy & Sell Marketplace

A complete second-hand marketplace for Bangladesh: buyers browse moderated listings from verified sellers, pay securely with **Stripe Checkout**, and review sellers after delivery. There are three roles — **admin**, **seller**, and **user (buyer)** — plus an AI shopping assistant (**Bechedaw Assistant**, Google Gemini) that recommends *real* listings from MongoDB.

This project was converted from the previous Study Circle scaffold: the existing Better Auth (MongoDB adapter + JWT plugin), MongoDB connection, CORS and error-handling foundations were preserved and extended into the full marketplace below.

## Features

**Public**
- Homepage with dynamic featured listings & categories, How It Works, Why Bechedaw, seller CTA
- Browse listings with **server-side search, filters (category/condition/location/price), sorting and pagination** synced to the URL
- Listing details (gallery, seller card, reviews, wishlist, Buy Now)
- Categories, About, Contact, Terms, 404, 403 pages; responsive navbar + footer

**Auth & roles**
- Better Auth email/password (cookie session **and** verified JWT via JWKS for API calls)
- Google OAuth on Login and Register (existing Better Auth client; absolute frontend return URL, separate from Google's backend callback URI). Google sign-up always creates a normal buyer account
- Registration as **Buyer** (active immediately) or **Seller** (`sellerStatus: pending` — cannot list until approved)
- Password rules: ≥6 chars, one uppercase, one lowercase (frontend + backend hook)
- Existing buyers can apply to become sellers (business name/description + NID) → admin approves/rejects → role updated
- Backend RBAC middleware: authenticated, admin-only, approved-seller-only; ownership checks on every resource

**Marketplace**
- Sellers: create/edit/delete listings (start `pending`, public after approval), sales with ship action, purchases, profile, analytics
- Buyers: orders with valid status transitions (pending→confirmed→shipped→delivered), mark delivered, receipt download, wishlist, reviews (delivered orders only, one per order)
- Admin: users (ban/unban/promote), seller applications & accounts, listings moderation (approve/reject/feature/remove), category CRUD, orders, transactions, reviews
- MongoDB **aggregation** analytics for admin/seller/user dashboards (monthly trends, popular categories, revenue…)
- Notifications (seller approval, listing moderation, payments, order status changes)
- Bechedaw Assistant: conversational, searches real approved listings by keywords/budget/location, explains conditions, answers FAQs. Gemini key stays server-side; graceful fallback to rule-based answers over real DB results.
- ImgBB image uploads (`POST /api/uploads/image`, authenticated + rate-limited, MIME + magic-byte validation, 5 MB cap) wired into the listing form (multiple images with preview/progress/remove) and profile form; the ImgBB key never reaches the browser

**Payments (Stripe, no webhooks)**
1. Buyer submits shipping details → backend fetches the listing from MongoDB (price from DB, never the client), creates a pending order + payment, and a Stripe Checkout Session with metadata (`orderId, listingId, buyerId, sellerId, amount, currency…`) and `client_reference_id`.
2. Stripe redirects to `/payment/success?session_id=…` → frontend calls `POST /api/payments/verify`.
3. Backend retrieves the session from Stripe with the secret key and checks: session exists, `payment_status === paid`, amount & currency match the DB order, buyer matches, not already processed (atomic claim + unique indexes = idempotent).
4. Only then: payment → `paid`, order `paymentStatus: paid`, `status: confirmed`, seller + buyer notified.
5. Cancellation keeps the order pending and the session intact — retry reuses the same order. Pending payments can be re-synced anytime via `GET /api/payments/status/:orderId` (also lazily on order views). **No webhook route exists.**

## Tech stack

| Layer | Tech |
|---|---|
| Frontend (`web/`) | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Framer Motion, Lucide, Sonner, Better Auth client |
| Backend (`app/`) | Express 5, MongoDB (native driver), Better Auth + Mongo adapter + JWT plugin, Stripe SDK, jose (JWKS verification) |
| AI | Google Gemini REST API (server-side only) |
| Payments | Stripe Checkout (card), server-side verification, **no webhooks** |
| Images | ImgBB via backend upload endpoint (multer, memory storage) |

## Folder structure

```
project-root/
├── app/                  # Express.js backend
│   ├── src/
│   │   ├── config/       # db.js (Mongo), auth.js (Better Auth), indexes.js
│   │   ├── modules/      # auth-adjacent: users, categories, listings, orders,
│   │   │                 # payments, reviews, sellerApplications, notifications,
│   │   │                 # dashboard, aiAssistant, uploads (routes + services)
│   │   ├── middleware/   # auth (verify JWT/session, RBAC), errorHandler, rateLimit
│   │   ├── utils/        # ApiError, helpers (ids, pagination, notify)
│   │   ├── scripts/      # seed.js
│   │   ├── app.js        # wiring, CORS, health check
│   │   └── server.js     # entry point
│   ├── package.json
│   └── .env.example
├── web/                  # Next.js frontend
│   ├── app/              # public pages + dashboards (user/seller/admin)
│   ├── components/       # Navbar, Footer, ListingCard, AssistantChat, guards…
│   ├── lib/              # api client, auth-client, types, format
│   └── .env.example
├── README.md
└── .gitignore
```

## Setup

### 1. Backend (`app/`)

```bash
cd app
npm install
cp .env.example .env   # fill in values (see below)
npm run seed           # optional: demo accounts + categories + sample listings
npm run dev            # http://localhost:5000
```

### 2. Frontend (`web/`)

```bash
cd web
npm install
cp .env.example .env.local
npm run dev            # http://localhost:3000
```

Production: `npm run build && npm start` in each folder.

### Environment variables

Backend `app/.env`:

| Variable | Purpose |
|---|---|
| `PORT` | API port (default 5000) |
| `MONGODB_URI`, `DB_NAME` | MongoDB connection string / database name |
| `FRONTEND_URL` | Comma-separated allowed CORS origins (deployed web URL in production) |
| `BETTER_AUTH_URL` | Public base URL of this API |
| `BETTER_AUTH_SECRET` | ≥32 chars secret — generate with `openssl rand -base64 32` |
| `TRUSTED_ORIGINS` | Better Auth trusted origins (must include the frontend origin) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional; enables Google OAuth when both are set (callback: `{BETTER_AUTH_URL}/api/auth/callback/google`) |
| `IMGBB_API_KEY`, `IMGBB_API_URL` | Optional; enables image uploads (URL defaults to `https://api.imgbb.com/1/upload`) |
| `STRIPE_SECRET_KEY` | Stripe secret key (test or live) — server only |
| `STRIPE_CURRENCY` | 3-letter currency, e.g. `bdt` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Gemini API key and model (e.g. `gemini-2.0-flash`) |
| `SEED_PASSWORD` | Password for seeded demo accounts (dev only) |

Frontend `web/.env.local`:

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_API_URL` | API origin, e.g. `http://localhost:5000` |
| `NEXT_PUBLIC_AUTH_URL` | Same origin (Better Auth base URL) |
| `NEXT_PUBLIC_FRONTEND_URL` | Optional; absolute frontend origin for the post-Google-OAuth return (defaults to `http://localhost:3000`, must be in backend `TRUSTED_ORIGINS`) |

> In production set `FRONTEND_URL`/`TRUSTED_ORIGINS` to your deployed web domain and the `NEXT_PUBLIC_*` URLs to your deployed API domain. Success/cancel URLs are derived from `FRONTEND_URL` automatically.

## Test accounts (created by `npm run seed`)

| Role | Email | Password |
|---|---|---|
| Admin | admin@bechedaw.test | `Bechedaw@123` (or your `SEED_PASSWORD`) |
| Buyer | buyer@bechedaw.test | same |
| Approved Seller | seller@bechedaw.test | same |

The seed also creates 6 categories and 4 approved sample listings. Re-running it is safe (idempotent).

## API overview

Base: `{API}/api` · Auth endpoints (`/api/auth/*`) are served by Better Auth. All other protected routes accept the session cookie and/or a Better Auth JWT (`Authorization: Bearer …`, verified against JWKS). Responses: `{ success, message, data?, pagination? }`.

| Area | Endpoints |
|---|---|
| Health | `GET /api/health` |
| Users | `GET/PATCH /users/me`, `GET/POST/DELETE /users/me/wishlist[/:id]`, admin `GET /users`, `GET/PATCH /users/:id` |
| Categories | `GET /categories`, admin `POST/PATCH/DELETE /categories[/:id]` |
| Listings | `GET /listings` (search/filter/sort/paginate), `GET /listings/featured`, `GET /listings/:id`, seller `POST /listings`, `GET /listings/mine`, `PATCH/DELETE /listings/:id`, admin `GET /listings/admin/all`, `PATCH /listings/:id/moderate` |
| Seller applications | `POST /seller-applications`, `GET /seller-applications/mine`, admin `GET /seller-applications`, `PATCH /seller-applications/:id` |
| Orders | `POST /orders` (creates order + Stripe checkout), `GET /orders/mine` (alias `/my`), `GET /orders/seller` (alias `GET /seller/orders`), `GET /orders/:id`, `PATCH /orders/:id/status` (aliases `/ship`, `/deliver`, `/cancel`, `/refund`), `POST /orders/:id/checkout` (retry), admin `GET /orders/admin/all` (aliases under `/admin/orders`) |
| Payments | `POST /payments/checkout`, `POST /payments/verify {sessionId}`, `GET /payments/status/:orderId`, admin `GET /payments` |
| Wishlist | Canonical `GET/POST/DELETE /users/me/wishlist[/:listingId]`; aliases under `/wishlist` |
| Reviews | `POST /reviews`, `GET /reviews` (?listingId/sellerId), `GET /reviews/seller/:sellerId`, `GET /reviews/mine` (alias `/my`), `DELETE /reviews/:id`; admin via `/admin/reviews` |
| Notifications | `GET /notifications/mine`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` |
| Dashboards | `GET /dashboard/admin`, `GET /dashboard/seller`, `GET /dashboard/user` (MongoDB aggregations) |
| AI Assistant | `POST /ai-assistant/chat {message}` → `{reply, listings}` |
| Image uploads | `POST /uploads/image` (authenticated, multipart, ImgBB; see [BACKEND_API_REFERENCE.md](BACKEND_API_REFERENCE.md)) |

Full endpoint-by-endpoint details (auth, roles, bodies, validation, errors): [BACKEND_API_REFERENCE.md](BACKEND_API_REFERENCE.md). Architecture and business rules: [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md). Frontend routes/components: [FRONTEND_REFERENCE.md](../../web/docs/FRONTEND_REFERENCE.md).

## Screenshots

_Screenshots coming soon — homepage, browse/search, listing detail with checkout, seller dashboard, and admin dashboard will be added here after visual capture._

## Deployment

1. Deploy `app/` (any Node host): set all env vars, `npm install`, `npm run start`. Point `BETTER_AUTH_URL` at the public API URL.
2. Deploy `web/` (Vercel or any Node host): set `NEXT_PUBLIC_API_URL`/`NEXT_PUBLIC_AUTH_URL` to the API URL and `NEXT_PUBLIC_FRONTEND_URL` to the deployed web origin, `npm run build`, `npm run start`. Also authorize the production Google redirect URI (`{BETTER_AUTH_URL}/api/auth/callback/google`) in Google Cloud Console.
3. Set `FRONTEND_URL` on the API to the deployed web URL so CORS, Better Auth trusted origins and Stripe return URLs are correct.
4. Verify `GET /api/health` returns database connected.

- **Live URL:** _to be added after deployment_
- **Client repo:** _https://github.com/your-username/bechedaw-client_
- **Server repo:** _https://github.com/your-username/bechedaw-server_

## Key npm packages

Backend: `express`, `mongodb`, `better-auth`, `@better-auth/mongo-adapter`, `jose`, `stripe`, `multer`, `cors`, `dotenv`.
Frontend: `next`, `react`, `better-auth`, `framer-motion`, `lucide-react`, `sonner`, `tailwindcss`.

## Notes

- Database transactions are not assumed: payment/order transitions use conditional updates (`findOneAndUpdate` with status guards) plus unique indexes (`reviews.orderId`, `payments.orderId`, and a **partial** unique `payments.transactionId` over non-null values — a sparse index would still collide on explicit `null`s from pending payments) for safe, idempotent behavior on any MongoDB deployment.
- Status honestly stated: Google sign-in initiation/callback wiring and Stripe checkout creation/verification-rejection are live-tested, but a complete Google-account login and a complete test-card payment have not been executed in this environment. See [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) §14.
- Listing deletion is a soft delete (`status: "deleted"`) so order history/snapshots are preserved.
- Sessions are never cleared by frontend API errors — a failed request, Stripe redirect, or cancellation cannot log a user out.
