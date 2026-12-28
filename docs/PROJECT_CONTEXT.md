
# Bechedaw.com — Project Context

This document explains what Bechedaw is, how it is built, and the rules the implementation follows. For setup instructions see [README.md](../README.md); for endpoints see [BACKEND_API_REFERENCE.md](BACKEND_API_REFERENCE.md); for frontend details see [FRONTEND_REFERENCE.md](../../web/docs/FRONTEND_REFERENCE.md).

## 1. Purpose

Bechedaw.com is a community buy & sell marketplace for Bangladesh, built for Programming Hero Mission SCIC Assignment 10.

It is a two-package project (no monorepo tooling and no root git repository):

| Folder | Repository | Contents |
|---|---|---|
| `app/` | Backend git repo | Express 5 API server |
| `web/` | Frontend git repo | Next.js 16 storefront and dashboards |

The folders are named `app/` and `web/`, not `Bechedaw-server/` or `Bechedaw-client/`.

## 2. Assignment requirements (summary)

- Three roles: **admin**, **seller**, and **user (buyer)**. Sellers require admin approval before publishing listings; a seller can also buy.
- Better Auth with MongoDB adapter, JWT plugin and JWKS verification, email/password authentication and Google OAuth.
- Marketplace listings, moderation, categories, server-side search/filter/sort/pagination, wishlist, reviews and notifications.
- Marketplace orders with SSLCOMMERZ hosted checkout and server-side transaction validation. Order prices are always taken from MongoDB.
- Bechedaw Assistant (Gemini) that recommends real listings from the database.
- MongoDB aggregation analytics and ImgBB image uploads.
- Dashboards for buyer (`/dashboard/user`), seller (`/dashboard/seller`) and admin (`/dashboard/admin`).

## 3. Backend architecture (`app/`)

Express 5 and the native MongoDB driver are used; there is no ORM.

Entry flow: `src/server.js` → `connectDB()` → `ensureIndexes()` → `app.listen`.

`src/app.js` configures CORS using `FRONTEND_URL`, mounts the Better Auth handler, configures JSON and URL-encoded request parsing, mounts feature routers, and registers the 404 and centralized error handlers.

```text
app/src/
  config/      db.js (Mongo client singleton), auth.js (Better Auth), indexes.js
  middleware/  auth.js (authenticate/optionalAuth/RBAC), errorHandler.js, rateLimit.js
  modules/     users, categories, listings, orders, payments,
               reviews, sellerApplications, notifications,
               dashboard, aiAssistant, uploads
  utils/       apiError.js (ApiError/ok/asyncHandler), helpers.js
  scripts/     seed.js
  app.js
  server.js
```

Conventions:

- Handlers are thin HTTP adapters over MongoDB queries.
- Successful responses use `{ success, message, data?, pagination? }` and relevant endpoint-specific fields.
- Errors are passed through `ApiError` and the centralized `errorHandler`.
- Server errors use generic public messages.
- IDs are validated with `ObjectId.isValid` before database queries.
- User-supplied search text is regex-escaped.

### MongoDB collections

| Collection | Purpose | Notable indexes |
|---|---|---|
| `users` | Better Auth users and application role fields | Better Auth managed |
| `sessions`, `accounts`, `verifications` | Better Auth internals | Better Auth managed |
| `jwks` | JWT signing keys | Better Auth managed |
| `categories` | Listing categories | Unique category name |
| `listings` | Marketplace listings | Status/date, seller/status, category/status, featured/status |
| `orders` | Buyer/seller orders with listing snapshots | Buyer/date, seller/date, payment status |
| `payments` | SSLCOMMERZ payment records | Unique `orderId`; unique partial `transactionId` index for non-null values |
| `reviews` | Post-delivery reviews | Unique `orderId` |
| `sellerApplications` | Seller applications | User/status |
| `notifications` | In-app notifications | User/date |

## 4. Better Auth setup (`app/src/config/auth.js`)

- Uses the MongoDB adapter over the shared client.
- Authentication models include `users`, `sessions`, `accounts` and `verifications`.
- `appName` is `Bechedaw`.
- Email/password authentication is enabled with a minimum password length of 6.
- A `createAuthMiddleware` hook additionally requires at least one uppercase and one lowercase letter during sign-up.
- JWT plugin enabled: tokens are issued through `GET /api/auth/token`; keys are published at `GET /api/auth/jwks`.
- Additional user fields:
  - `role` (`admin|user|seller`, input disabled).
  - `registrationType` (`buyer|seller`, input enabled).
  - `sellerStatus` (`pending|approved|rejected`, input disabled).
  - `isBanned`, `phone`, `address`, `businessName`, `businessDescription`.

### Server-side role assignment

Registration role assignment happens on the server in `databaseHooks.user.create.before`.

- `registrationType === "seller"` creates a seller with `sellerStatus: pending`.
- Otherwise, the account is created as a normal buyer (`role: user`).
- Clients cannot directly assign their own `role`.
- Google sign-ups have no registration type and are created as normal buyers.

The Google provider is registered only when both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are configured.

## 5. Authentication & JWT verification (`app/src/middleware/auth.js`)

`authenticate` accepts either credential:

1. **Bearer JWT:** `Authorization: Bearer <jwt>`. It is verified with `jose` against the JWKS published by this server at `{BETTER_AUTH_URL}/api/auth/jwks`. Unverified token payloads are never trusted.
2. **Better Auth session cookie:** resolved server-side through `auth.api.getSession({ headers })`.

The user record is loaded from MongoDB so roles and bans are checked against the database. Banned users are rejected even if they have a valid session.

`optionalAuth` populates `req.user` when credentials are available without rejecting anonymous requests.

Role guards include `requireAdmin` and `requireApprovedSeller`. The approved seller guard requires both `role: seller` and `sellerStatus: approved`.

## 6. Google OAuth

- The Google-to-backend callback is:

  `http://localhost:5000/api/auth/callback/google`

  In deployment, use `{BETTER_AUTH_URL}/api/auth/callback/google`. This is the Authorized Redirect URI to configure in Google Cloud Console.
- Frontend Login and Register buttons call `signIn.social({ provider: "google", callbackURL: <absolute frontend URL> })`.
- The frontend callback URL is different from the backend Google Authorized Redirect URI.
- `NEXT_PUBLIC_FRONTEND_URL` supplies the frontend origin, defaulting to `http://localhost:3000`.
- `TRUSTED_ORIGINS` and `FRONTEND_URL` must include the frontend origin. `BETTER_AUTH_URL` remains the backend API origin.

**Testing limitation:** Google sign-in initiation and callback wiring have been checked, but a complete sign-in using a real Google account has not been confirmed in this environment.

## 7. API communication

The frontend uses one fetch client in `web/lib/api.ts`.

- Base URL comes from `NEXT_PUBLIC_API_URL`.
- `/api` is appended when necessary.
- Requests include `credentials: "include"` and a Better Auth JWT bearer when available through `authClient.token()`.
- API failures do not automatically clear the user's session. A failed request, SSLCOMMERZ redirect, or payment cancellation cannot log a user out.
- API errors surface through the application's API error handling.

## 8. SSLCOMMERZ payment flow

Bechedaw uses SSLCOMMERZ hosted checkout for marketplace orders.

### Order creation and checkout

1. The buyer submits shipping details through `POST /api/orders`.
2. The backend loads the listing from MongoDB, checks that it is approved and available, and prevents a buyer from purchasing their own listing.
3. The backend calculates the purchase amount using the database listing price. It creates a pending order and payment record, or reuses an eligible unpaid/failed order instead of creating a duplicate.
4. The backend creates an SSLCOMMERZ hosted checkout session using the server-side store credentials.
5. The backend returns the checkout URL and transaction information to the frontend. The frontend redirects the buyer to the SSLCOMMERZ hosted payment page.

### Successful payment verification

6. SSLCOMMERZ sends the buyer back through the backend success callback. The callback is available through `GET` and `POST /api/payments/success`.
7. The backend validates the transaction with the SSLCOMMERZ validation API.
8. Validation checks include the transaction ID, validation ID, gateway transaction status, BDT currency, payment amount and the expected order association when supplied by the gateway.
9. A transaction is not accepted as paid merely because the browser reached a success URL. The backend must validate the gateway response.
10. After successful validation, the backend updates the relevant payment and order records, marks the order paid/confirmed and sends the applicable notifications.
11. The frontend success page uses the order ID and polls `GET /api/payments/status/:orderId` to display the current payment result.

### Failed, cancelled and retried payments

- SSLCOMMERZ failure callbacks are handled through `GET` and `POST /api/payments/fail`.
- Cancellation callbacks are handled through `GET` and `POST /api/payments/cancel`.
- Failed or cancelled attempts do not become paid.
- A buyer can retry an eligible pending order through `POST /api/orders/:id/checkout` without creating a duplicate order.
- A stale callback for an older transaction must not overwrite a newer checkout attempt.

### IPN notifications

The backend exposes `POST /api/payments/ipn` for SSLCOMMERZ Instant Payment Notifications.

The backend validates the transaction with the gateway instead of trusting an IPN payload by itself.

This integration uses SSLCOMMERZ callbacks and IPN. It does not use Stripe Checkout or Stripe webhooks.

### Order verification endpoint

The authenticated buyer verification endpoint is:

`POST /api/payments/verify`

It accepts the relevant `orderId`; it does not use a Stripe Checkout `sessionId`.

The status endpoint is:

`GET /api/payments/status/:orderId`

Both are handled on the backend with the buyer/order ownership checks.

### Payment environment configuration

Backend configuration uses:

```env
SSLCOMMERZ_STORE_ID=
SSLCOMMERZ_STORE_PASSWORD=
SSLCOMMERZ_IS_SANDBOX=true
BACKEND_PUBLIC_URL=
FRONTEND_URL=
```

- `SSLCOMMERZ_STORE_ID` and `SSLCOMMERZ_STORE_PASSWORD` are backend-only secrets.
- `SSLCOMMERZ_IS_SANDBOX=true` selects sandbox mode.
- `BACKEND_PUBLIC_URL` must be the publicly reachable backend origin so SSLCOMMERZ can call the callback endpoints.
- `FRONTEND_URL` is used for frontend return redirects and CORS configuration.

### Payment safety and limitations

- The frontend cannot mark an order paid.
- A successful browser redirect alone is not proof of payment.
- Gateway transaction status, currency and amount must match the expected order before payment is accepted.
- A transaction flagged for additional risk review is not treated as an ordinary completed payment.
- The application does not currently perform an actual SSLCOMMERZ gateway refund automatically when an order is assigned a refunded status.
- A complete successful SSLCOMMERZ sandbox checkout, callback and validation cycle must be tested before payment can be considered end-to-end verified.
- Live gateway activation and merchant-account requirements must be handled by an authorized account holder.

### Order and payment states

The application enforces order transitions server-side with actor checks and conditional updates.

Order and payment state changes must follow the rules implemented in the backend. A payment failure or cancellation must not be represented as a successful payment.

## 9. Gemini AI architecture

`POST /api/ai-assistant/chat` is rate-limited.

The backend first searches MongoDB for approved listings matching:

- Keywords from the user's message.
- An extracted budget, such as "under 30000" or "below 30k".
- Recognized cities and locations.

The assistant then either:

- Asks Gemini (using a server-side key and the configured `GEMINI_MODEL`) to answer using only the matching database listings; or
- Uses a deterministic fallback response built from the same results.

The model is instructed not to invent products or prices. Listing recommendations returned to the client are real MongoDB records.

FAQ topics include selling, payments, reviews, delivery and refunds.

Live Gemini responses depend on `GEMINI_API_KEY` being valid for the configured model.

## 10. ImgBB integration

`POST /api/uploads/image` is authenticated and rate-limited.

- Uses multer memory storage.
- Enforces a 5 MB size cap.
- Uses a MIME whitelist and magic-byte validation.
- Sends the image server-side to `IMGBB_API_URL` using `IMGBB_API_KEY`.
- Never exposes the ImgBB key to the frontend.
- Returns the hosted image URL.
- Upstream failures are reported as errors instead of fake success responses.

The listing form supports multiple images and the profile form uses the upload feature.

Seller NID documents are not uploaded to ImgBB. They remain a text reference reviewed by admins only.

## 11. Frontend architecture (`web/`)

The frontend uses:

- Next.js 16 App Router.
- React 19.
- TypeScript.
- Tailwind CSS v4 (`@import "tailwindcss"` with `@tailwindcss/postcss` in PostCSS; there is no Tailwind v3 configuration).

`app/layout.tsx` wraps the application with the authentication provider and shared UI such as the Navbar, Footer, floating AssistantChat and Sonner notifications.

The authentication provider uses the Better Auth session and the backend `/users/me` profile.

Route protection uses client-side route guards and loading states. Actual authorization is enforced by the backend for protected operations.

See [FRONTEND_REFERENCE.md](../../web/docs/FRONTEND_REFERENCE.md) for the complete frontend route map and component details.

## 12. Important business rules

- Listings start with `pending` status. Only approved/active listings are publicly visible and purchasable.
- Featured listings must also be approved and available.
- Sold listings cannot be edited or purchased.
- Listing deletion is soft (`status: "deleted"`) so historical order snapshots remain available.
- A user can have only one pending seller application at a time.
- Seller application approval sets `role=seller` and `sellerStatus=approved`.
- Seller application rejection leaves the user as a buyer; the user may reapply.
- Pending or rejected sellers cannot create public listings.
- Banned users are rejected by `authenticate` even when they have a valid session.
- Reviews are restricted to the buyer of the order after delivery; one review per order, rating 1–5.
- Wishlist data lives on the user document and uses set-style add/remove operations. Only approved/active listings are returned.
- Categories referenced by non-deleted listings cannot be deleted (409).
- Duplicate category names are rejected case-insensitively on creation and update.
- The backend, not the browser, determines listing prices and validates payment status.

## 13. Local development commands

Backend (`app/`):

```bash
npm install
cp .env.example .env
npm run seed       # optional demo data
npm run dev        # development server, normally port 5000
npm run lint
npm start
```

Frontend (`web/`):

```bash
npm install
cp .env.example .env.local
npm run dev        # development server, normally port 3000
npm run lint
npx tsc --noEmit
npm run build
npm start
```

## 14. Current deployment and limitations

### Deployment URLs

- Frontend: https://bechedaw-com-three.vercel.app/
- Backend: https://bechedaw-server-mu.vercel.app/

Deployment URLs being available does not by itself confirm that every production feature has passed end-to-end testing.

### Current limitations

- A **complete SSLCOMMERZ sandbox payment** (checkout → gateway payment → backend validation → paid order) has not yet been confirmed end-to-end. Do not treat the integration as fully verified until the complete sandbox flow succeeds.
- **Google sign-in completion** with a real Google account has not been performed; initiation and callback wiring have been checked.
- **Live Gemini answers** depend on the configured key and model being valid. The assistant should continue to ground recommendations in MongoDB and use its fallback when needed.
- Production environment variables, CORS origins, Better Auth URLs and payment callback reachability must remain consistent between the deployed frontend and backend.
- Rate limiting is in-memory per process. This is suitable for a single-instance setup but is not shared across multiple backend instances.
- Actual SSLCOMMERZ gateway refunds are not automatically processed by the current application refund status operation.
