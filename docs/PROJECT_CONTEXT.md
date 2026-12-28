# Bechedaw.com — Project Context

This document explains what Bechedaw is, how it is built, and the rules the
implementation follows. For setup instructions see [README.md](../README.md);
for endpoints see [BACKEND_API_REFERENCE.md](BACKEND_API_REFERENCE.md); for
the frontend see [FRONTEND_REFERENCE.md](../../web/docs/FRONTEND_REFERENCE.md).

## 1. Purpose

Bechedaw.com is a community buy & sell (second-hand) marketplace for
Bangladesh, built for Programming Hero Mission SCIC **Assignment 10**. It is
a two-package project (no monorepo tooling, no root git repository):

| Folder | Repository | Contents |
|---|---|---|
| `app/` | Backend git repo | Express 5 API server |
| `web/` | Frontend git repo | Next.js 16 storefront + dashboards |

The folders are named **`app/` and `web/`** (not `Bechedaw-server` /
`Bechedaw-client`). An empty `Bechedaw-server/` husk directory may remain at
the root from the earlier rename (0 files, locked by a running process);
it contains no code.

## 2. Assignment requirements (summary)

- Three roles: **admin**, **seller**, **user (buyer)**; sellers are approved
  by an admin before they can list; a seller may also buy.
- Better Auth with MongoDB adapter, JWT plugin + JWKS verification,
  email/password **and** Google OAuth.
- Marketplace: moderated listings, categories, server-side search/filter/
  sort/pagination, wishlist, reviews, notifications.
- Orders paid via **Stripe Checkout with server-side verification and no
  webhooks**; prices always taken from MongoDB.
- **Bechedaw Assistant** (Gemini) that recommends only real listings.
- MongoDB aggregation analytics; ImgBB image uploads.
- Dashboards for buyer (`/dashboard/user`), seller (`/dashboard/seller`),
  and admin (`/dashboard/admin`).

## 3. Backend architecture (`app/`)

Express 5, native MongoDB driver (no ORM). Entry: `src/server.js` →
`connectDB()` → `ensureIndexes()` → `app.listen`. `src/app.js` wires CORS
(allow-list from `FRONTEND_URL`, credentials on), mounts the Better Auth
handler **before** `express.json()`, then the feature routers, a 404 JSON
handler, and the centralized error handler.

```
app/src/
  config/      db.js (Mongo client singleton), auth.js (Better Auth), indexes.js
  middleware/  auth.js (authenticate/optionalAuth/RBAC), errorHandler.js, rateLimit.js
  modules/     users, categories, listings, orders, payments,
               reviews, sellerApplications, notifications,
               dashboard, aiAssistant, uploads  (one folder per feature)
  utils/       apiError.js (ApiError/ok/asyncHandler), helpers.js (ids, pagination, notify)
  scripts/     seed.js
  app.js  server.js
```

Conventions: handlers are thin HTTP adapters over collection queries;
responses are `{ success, message, data?, pagination? }`; errors go through
`ApiError` → `errorHandler` (5xx messages are generic). IDs are validated
with `ObjectId.isValid` before queries; user-supplied search text is
regex-escaped.

### MongoDB collections

| Collection | Purpose | Notable indexes |
|---|---|---|
| `users` | Better Auth users + role fields | (Better Auth managed) |
| `sessions`, `accounts`, `verifications` | Better Auth internals | (Better Auth managed) |
| `jwks` | JWT signing keys (JWT plugin) | (Better Auth managed) |
| `categories` | Listing categories | unique `name` |
| `listings` | Marketplace listings | status+date, seller+status, category+status, featured+status |
| `orders` | Buyer/seller orders (with title/price snapshot) | buyer+date, seller+date, paymentStatus+status |
| `payments` | Stripe payment records | unique `orderId`; unique **partial** `transactionId` (non-null only) |
| `reviews` | Post-delivery reviews | **unique `orderId`** (one review per order) |
| `sellerApplications` | Seller applications | user+status |
| `notifications` | In-app notifications | user+date |

## 4. Better Auth setup (`app/src/config/auth.js`)

- MongoDB adapter over the shared client; models renamed to
  `users/sessions/accounts/verifications`; `appName: "Bechedaw"`.
- `emailAndPassword` enabled, min length 6; a `createAuthMiddleware` hook
  additionally requires one uppercase and one lowercase letter at sign-up.
- JWT plugin enabled → tokens via `GET /api/auth/token`, keys published at
  `GET /api/auth/jwks`.
- Additional user fields: `role` (`admin|user|seller`, **input: false**),
  `registrationType` (`buyer|seller`, input: true), `sellerStatus`
  (`pending|approved|rejected`, input: false), `isBanned`, `phone`,
  `address`, `businessName`, `businessDescription`.
- **Registration role assignment is server-side** in
  `databaseHooks.user.create.before`: `registrationType === "seller"` →
  `role: seller, sellerStatus: pending`; otherwise `role: user`. Clients
  can never set `role` directly. Google sign-ups have no
  `registrationType`, so they are always created as normal buyers.
- Google provider is registered only when both `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET` are set (see §7).

## 5. Authentication & JWT verification (`app/src/middleware/auth.js`)

`authenticate` accepts either credential, in this order:

1. `Authorization: Bearer <jwt>` — verified with `jose` against the JWKS
   published by this same server (`{BETTER_AUTH_URL}/api/auth/jwks`).
   Unverified payloads are never trusted; tampered tokens → 401.
2. Better Auth session cookie — resolved server-side via
   `auth.api.getSession({ headers })`.

The user record is then loaded from MongoDB (DB-backed roles/bans on every
request; banned users → 403). `optionalAuth` populates `req.user` when
present without rejecting anonymous traffic. Role guards:
`requireAdmin`, `requireApprovedSeller` (role seller **and**
`sellerStatus: approved`).

## 6. Google OAuth

- Provider callback (Google→backend):  
  `http://localhost:5000/api/auth/callback/google`  
  i.e. `{BETTER_AUTH_URL}/api/auth/callback/google`. This is the URI to
  authorize in Google Cloud Console. Do not confuse it with the post-login
  frontend redirect.
- Frontend buttons (Login **and** Register) call
  `signIn.social({ provider: "google", callbackURL: <frontend origin>/ })`
  with an **absolute** frontend URL. A relative `"/"` would resolve against
  the API origin (:5000) — that was a real bug, now fixed via
  `NEXT_PUBLIC_FRONTEND_URL` (default `http://localhost:3000`).
- `TRUSTED_ORIGINS`/`FRONTEND_URL` must include the frontend origin;
  `BETTER_AUTH_URL` stays the API origin.
- Status: initiation + callback wiring verified live (200 redirect to
  `accounts.google.com` with the exact `redirect_uri` above; callback
  without code → Better Auth state error). A complete sign-in with a real
  Google account has not been performed in this environment.

## 7. API communication

The frontend uses one fetch client (`web/lib/api.ts`): base URL from
`NEXT_PUBLIC_API_URL` (origin; `/api` appended if missing), `credentials:
"include"` plus a Better Auth JWT bearer when available (fetched via
`authClient.token()`). **On any API failure the client never clears the
session** — a failed request, Stripe redirect, or cancellation cannot log
a user out. Errors surface as `ApiError` with the server's message.

## 8. Stripe payment flow (no webhooks)

1. Buyer submits shipping details → `POST /api/orders`. The backend loads
   the listing from MongoDB, checks it is approved/available and not the
   buyer's own, and creates a **pending order at the database price** plus
   a **pending payment** (an existing unpaid order for the same
   buyer+listing is reused instead of duplicating).
2. A Stripe Checkout Session is created server-side with metadata
   (`orderId, listingId, buyerId, sellerId, buyerEmail, productTitle,
   amount, currency`) and `client_reference_id = orderId`; the session id
   is stored on the order/payment. The buyer is redirected to Stripe.
3. Stripe returns to `{FRONTEND_URL}/payment/success?session_id=…`. The
   page calls `POST /api/payments/verify`; the backend **retrieves the
   session from Stripe** and checks payment_status, amount, currency,
   order/buyer consistency, and prior processing (atomic claim +
   unique indexes make it idempotent). Only then: payment `paid`, order
   `paymentStatus: paid`, `status: confirmed`, notifications sent.
4. Cancellation returns to `/payment/cancelled`; the order stays pending
   and payment can be retried (`POST /api/orders/:id/checkout`) without a
   duplicate order or a lost session. Pending payments can be re-synced
   via `GET /api/payments/status/:orderId` (also lazily on order reads).
5. There is **no webhook route** and no webhook secret. A browser landing
   on the success URL never marks anything paid by itself.

Status machines — order: `pending → confirmed (payment) → shipped →
delivered`, `pending/confirmed → cancelled`, `delivered → refunded`
(admin). Payment: `pending → paid → refunded`. Transitions are enforced
server-side with actor checks and conditional updates
(`findOneAndUpdate` guarded by current status).

## 9. Gemini AI architecture

`POST /api/ai-assistant/chat` (rate-limited, 20/min/IP): the backend first
searches MongoDB for approved listings matching keywords, an extracted
budget ("under 30000", "below 30k") and known cities, then either asks
Gemini (server-side key only, model from `GEMINI_MODEL`) to answer using
**only those listings**, or falls back to a deterministic reply built from
the same results. The model is instructed never to invent products or
prices; recommendations returned to the client are the DB records
themselves. FAQ topics (selling, payments, reviews, delivery, refunds)
are answered from marketplace rules. Live Gemini generation depends on
`GEMINI_API_KEY` being a valid key for the configured model.

## 10. ImgBB integration

`POST /api/uploads/image` (authenticated, rate-limited): multer memory
storage, 5 MB cap, MIME whitelist **and** magic-byte sniffing, then a
server-side `fetch` to `IMGBB_API_URL` with `IMGBB_API_KEY` (key never
exposed to the client). Returns the hosted URL; failures are 502s, never
fake successes. Used by the listing form (multi-image) and profile form.
Seller NID documents are **not** uploaded to ImgBB — they remain a text
reference reviewed by admins only.

## 11. Frontend architecture (`web/`)

Next.js 16 App Router, React 19, TypeScript, Tailwind CSS **v4**
(`@import "tailwindcss"` + `@tailwindcss/postcss` in PostCSS — there is no
v3 config). `app/layout.tsx` wraps everything in `AuthProvider`
(Better Auth session → backend `/users/me` profile), `Navbar`, `Footer`,
the floating `AssistantChat`, and Sonner toasts. Route protection is
client-side (`RouteGuard`, loader instead of wrong-dashboard flash) with
all real enforcement on the backend. See
[FRONTEND_REFERENCE.md](../../web/docs/FRONTEND_REFERENCE.md) for the route map.

## 12. Important business rules

- Listings start `pending`; only `approved/active` listings are public or
  purchasable. Featured requires approved + available. Sold listings
  cannot be edited or purchased; deletion is soft (`status: "deleted"`)
  so order snapshots survive.
- One pending seller application per user; approval sets
  `role=seller, sellerStatus=approved`; rejection keeps the user a buyer
  (they may re-apply). Pending/rejected sellers cannot create listings.
- Banned users are rejected by `authenticate` even with a valid session.
- Reviews: buyer of the order only, after `delivered`, one per order
  (DB unique index), rating 1–5.
- Wishlist lives on the user document (`$addToSet`/`$pull`); only
  approved/active listings are returned.
- Categories in use by non-deleted listings cannot be deleted (409);
  duplicate names (case-insensitive) are rejected on create **and** update.

## 13. Local development commands

Backend (`app/`): `npm install`, `cp .env.example .env`, `npm run seed`
(optional demo data), `npm run dev` (:5000), `npm run lint`, `npm start`.
Frontend (`web/`): `npm install`, `cp .env.example .env.local`,
`npm run dev` (:3000), `npm run lint`, `npx tsc --noEmit`,
`npm run build`, `npm start`.

## 14. Current limitations

- A **complete Stripe payment** (test card → verified → paid) has not been
  executed end-to-end in this environment; checkout creation and bogus-
  session rejection are verified, success verification is code-tested
  only up to Stripe's responses.
- **Google sign-in completion** with a real Google account has not been
  performed; initiation, callback URI, and error handling are verified.
- **Live Gemini answers** depend on the configured key/model actually
  being valid; the endpoint always grounds results in MongoDB and falls
  back gracefully.
- No deployment yet: production URLs are placeholders in the README until
  both packages are deployed with matching env configuration.
- Rate limiting is in-memory per process (fine for a single instance).
