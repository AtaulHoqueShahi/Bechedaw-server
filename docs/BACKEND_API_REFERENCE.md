# Bechedaw Backend API Reference

Base URL: `{API_ORIGIN}/api` (e.g. `http://localhost:5000/api`).
All responses: `{ success: boolean, message: string, data?, pagination?, checkoutUrl?, stripeError? }`.
Errors: `{ success: false, message }` with proper HTTP status (400 validation, 401 unauthenticated, 403 forbidden, 404 not found, 409 conflict, 413 too large, 429 rate limited, 502 upstream failure, 503 not configured).

**Authentication:** protected routes accept a Better Auth session cookie
**or** `Authorization: Bearer <JWT>` (JWTs are issued by
`GET /api/auth/token` and verified against `GET /api/auth/jwks`).
Roles in use: `admin`, `user`, `seller` (+ `sellerStatus`).

Canonical paths are listed first; **aliases** (same handlers, kept for
compatibility with the assignment wording) are marked *(alias)*.

---

## Authentication (Better Auth, mounted at `/api/auth/*`)

Managed by Better Auth — do not reimplement. Key endpoints:

| Method & path | Auth | Notes |
|---|---|---|
| `POST /auth/sign-up/email` | public | Body: `{name, email, password, image?, registrationType?: "buyer"\|"seller"}`. Password hook: ≥6 chars, ≥1 upper, ≥1 lower. Duplicate email → 422. Server assigns role (seller→pending seller, else buyer) |
| `POST /auth/sign-in/email` | public | Body: `{email, password}` → sets session cookie |
| `POST /auth/sign-out` | session | Clears session |
| `GET /auth/get-session` | cookie | Current Better Auth session/user |
| `GET /auth/token` | session | Issues a signed JWT (JWT plugin) |
| `GET /auth/jwks` | public | Public JWKS for verifying those JWTs |
| `POST /auth/sign-in/social` | public | Body: `{provider:"google", callbackURL}` → `{url, redirect:true}`; browser is sent to Google. Only registered when `GOOGLE_CLIENT_ID`+`GOOGLE_CLIENT_SECRET` are set |
| `GET /auth/callback/google` | — | **Google → backend callback** (`{BETTER_AUTH_URL}/api/auth/callback/google`). This is the Authorized Redirect URI for Google Cloud Console. After success Better Auth redirects the browser to the `callbackURL` supplied at initiation (an **absolute frontend URL**, e.g. `http://localhost:3000/`) — the two URLs are different by design |

Example (registration):

```http
POST /api/auth/sign-up/email
Content-Type: application/json

{ "name": "Rahim Uddin", "email": "rahim@example.com", "password": "Secret1", "registrationType": "seller" }
→ 200 { token, user: { id, email, name, role: "seller", sellerStatus: "pending", … } }
```

## Health

| Method & path | Auth | Notes |
|---|---|---|
| `GET /` | public | Service banner JSON |
| `GET /health` | public | Pings MongoDB; `{database:"connected"}` |

## Users & profile

| Method & path | Auth / roles | Body / params | Notes |
|---|---|---|---|
| `GET /users/me` | authenticated | — | Own profile (never includes password material) |
| `PATCH /users/me` | authenticated | `{name?, phone?, address?, image?, businessName?, businessDescription?}` | Role/sellerStatus are **not** updatable here (ignored) |
| `GET /users` | admin | `?search=&role=&sellerStatus=&page=&limit=` | Paginated user list |
| `GET /users/:id` | admin | — | User detail |
| `PATCH /users/:id` | admin | `{isBanned?, role?, sellerStatus?}` | Ban/unban, promote; approving sellerStatus also sets role=seller. Admin cannot ban self (400) |

## Wishlist

Canonical: `/users/me/wishlist`. Alias: `/wishlist`.

| Method & path | Auth | Notes |
|---|---|---|
| `GET /users/me/wishlist` · *(alias `GET /wishlist`)* | authenticated | Saved listings that are currently approved/active, in saved order |
| `POST /users/me/wishlist/:listingId` · *(alias `POST /wishlist/:listingId`)* | authenticated | Invalid id → 400; missing/unavailable listing → 404; duplicates impossible (`$addToSet`) |
| `DELETE /users/me/wishlist/:listingId` · *(alias `DELETE /wishlist/:listingId`)* | authenticated | Invalid id → 400; idempotent removal |

## Categories

| Method & path | Auth / roles | Body / params | Validation |
|---|---|---|---|
| `GET /categories` | public (admin cookie sees inactive with `?includeInactive=true`) | — | Returns `listingCount` per category |
| `POST /categories` | admin | `{name, description?, image?, isActive?}` | Name required (400), unique case-insensitive (409) |
| `PATCH /categories/:id` | admin | Partial fields | Empty name → 400; duplicate rename → 409 |
| `DELETE /categories/:id` | admin | — | 409 while any non-deleted listing references it (deactivate instead) |

## Listings

| Method & path | Auth / roles | Body / params | Notes |
|---|---|---|---|
| `GET /listings` | public | `search, category, condition, location, minPrice, maxPrice, sort(price-asc\|price-desc\|newest\|popular\|oldest), page, limit, featured` | **Server-side** MongoDB filtering/sorting/pagination; only `approved/active`. Response includes `pagination{page,limit,total,totalPages}` |
| `GET /listings/featured` | public | — | Featured + approved, max 8 |
| `GET /listings/:id` | public / owner / admin | — | Increments `views` for public listings; pending/rejected → 404 unless owner/admin |
| `POST /listings` | **approved seller** | `{title, description, categoryId, condition, price, location, images[]}` | Validations: title/description/location required, valid category, condition ∈ new/like-new/used/refurbished, price > 0. Status starts `pending` |
| `GET /listings/mine` | approved seller | `?status=&page=&limit=` | Own listings (any non-deleted status) |
| `PATCH /listings/:id` | owner or admin | Partial fields | Sold listings cannot be edited (400). Admin may also set `isFeatured`/`status` |
| `DELETE /listings/:id` | owner or admin | — | Soft delete (`status:"deleted"`); order history preserved |
| `GET /listings/admin/all` | admin | Same filters as `GET /listings` + `status` | All listings for moderation |
| `PATCH /listings/:id/moderate` | admin | `{action: approve\|reject\|feature\|unfeature\|remove}` | Approve/reject notify the seller |

Listing conditions: `new | like-new | used | refurbished`.
Listing statuses: `pending | approved | rejected | sold | active | deleted` (public/purchaseable = approved/active).

Example (create):

```http
POST /api/listings   (Bearer JWT of an approved seller)
{ "title": "iPhone 12 (128GB)", "description": "Battery 89%, with box", "categoryId": "<categoryId>",
  "condition": "used", "price": 28500, "location": "Dhaka", "images": ["https://i.ibb.co/…"] }
→ 201 { success:true, message:"Listing submitted for admin approval", data:{ …, "status":"pending" } }
```

## Seller applications

| Method & path | Auth / roles | Body | Notes |
|---|---|---|---|
| `POST /seller-applications` | authenticated (not admin; not already approved seller) | `{businessName, businessDescription, nidOrDocument}` (all required) | One pending application per user (409). NID text is admin-visible only — never sent to ImgBB |
| `GET /seller-applications/mine` | authenticated | — | Own applications, newest first |
| `GET /seller-applications` | admin | `?status=&page=&limit=` | Includes applicant summary |
| `PATCH /seller-applications/:id` | admin | `{status: "approved"\|"rejected"}` | Approve → `role=seller, sellerStatus=approved` + business copied; reject → user stays buyer. Already-decided → 409. Applicant notified either way |

## Orders

Canonical transitions live at `PATCH /orders/:id/status` with
`{status}`; convenience aliases post the same validated logic.

| Method & path | Auth / roles | Notes |
|---|---|---|
| `POST /orders` | authenticated buyer | Body: `{listingId, shippingAddress{address/city,…}}`. Price & seller come from the DB listing. Reuses an existing unpaid pending order for the same buyer+listing. Response includes `checkoutUrl` + `stripeError` (null on success) |
| `GET /orders/mine` · *(alias `GET /orders/my`)* | buyer | Paginated; pending payments lazily re-synced with Stripe |
| `GET /orders/seller` · *(alias `GET /seller/orders`)* | approved seller | Orders received |
| `GET /orders/:id` · *(alias `GET /admin/orders/:id` via admin mount)* | buyer, seller, or admin owner | Includes `payment` record |
| `PATCH /orders/:id/status` | per transition (below) | Body `{status}` |
| `PATCH /orders/:id/ship` · `/deliver` · `/cancel` · `/refund` | per transition | Aliases injecting the target status into the same handler |
| `POST /orders/:id/checkout` | buyer (owner) | Retry payment for a pending order — new Checkout Session, **no duplicate order** (409 if already paid) |
| `GET /orders/admin/all` · *(aliases `GET /orders/admin`, `GET /orders/`, `GET /api/admin/orders`)* | admin | `?status=&paymentStatus=&search=&page=&limit=` |

Order transitions (enforced server-side, conditional updates):
`pending → cancelled (buyer/seller/admin)` · `confirmed → shipped
(seller/admin, requires paid)` · `shipped → delivered (buyer/admin;
marks listing sold)` · `delivered → refunded (admin; payment refunded)`.
Anything else → 400; wrong actor → 403. Orders are never marked paid
without Stripe verification (below).

Errors: self-purchase → 400; sold/unavailable listing → 400; missing
shipping address → 400; other users' orders → 403.

## Payments (Stripe, no webhooks)

| Method & path | Auth / roles | Notes |
|---|---|---|
| `POST /payments/checkout` | authenticated buyer | Body like `POST /orders`; creates/reuses pending order + Checkout Session, returns `{checkoutUrl, sessionId, order}` |
| `POST /payments/verify` | authenticated buyer (rate-limited) | Body `{sessionId}` (or `?session_id=`). Backend retrieves the session from Stripe and verifies: exists, `payment_status=paid`, amount_total = DB order amount, currency, order/buyer consistency, not already processed (atomic claim). Only then: payment `paid`, order `paymentStatus=paid`, `status=confirmed`. **A browser landing on the success page alone never marks an order paid** |
| `GET /payments/status/:orderId` | buyer (owner) or admin | Safe to poll; syncs pending sessions with Stripe |
| `GET /payments` | admin | Transactions list with buyer/seller summaries |

Checkout creation sends metadata `orderId, listingId, buyerId, sellerId,
buyerEmail, productTitle, amount, currency` and
`client_reference_id=orderId`, restricted to card payments, with
success URL `{FRONTEND_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`
and cancel URL `{FRONTEND_URL}/payment/cancelled?orderId=…`.
There is **no webhook endpoint** and no webhook secret is configured.
Unpaid/incomplete sessions are left pending (never falsely paid/failed),
so verification is safe to retry.

Example (verify):

```http
POST /api/payments/verify   (buyer session cookie or JWT)
{ "sessionId": "cs_test_…" }
→ 200 { data: { order: { …, "paymentStatus":"paid", "status":"confirmed" },
                payment: { …, "status":"paid", "transactionId":"…" }, alreadyProcessed:false } }
```

## Reviews

| Method & path | Auth / roles | Notes |
|---|---|---|
| `POST /reviews` | buyer of the order | Body `{orderId, rating, comment?}`. Rating must be integer 1–5 (400). Order must be `delivered` (400). Buyer-only (403). One per order — DB unique index, duplicate → 409 |
| `GET /reviews/mine` · *(alias `GET /reviews/my`)* | authenticated | Own reviews |
| `GET /reviews` | public | `?listingId=&sellerId=` filters |
| `GET /reviews/seller/:sellerId` | public | Reviews for a seller (400 on invalid id) |
| `GET /reviews/admin` · *(alias mount `/api/admin/reviews`)* | admin for `/admin` | Moderation list |
| `DELETE /reviews/:id` · *(alias `DELETE /api/admin/reviews/:id`)* | review owner or admin | Others → 403 |

## Notifications

| Method & path | Auth | Notes |
|---|---|---|
| `GET /notifications/mine` | authenticated | Latest 50, newest first |
| `PATCH /notifications/:id/read` | authenticated owner | Scoped to the owner (others silently no-op) |
| `PATCH /notifications/read-all` | authenticated | Marks all own notifications read |

Generated for: seller-application decisions, listing approve/reject,
new order, payment verified, order status changes.

## Analytics (MongoDB aggregations)

| Method & path | Auth / roles | Returns (computed in MongoDB) |
|---|---|---|
| `GET /dashboard/admin` | admin | Total users/sellers (pending/approved), total listings, status distribution, total orders, paid revenue, monthly orders/listings/revenue (6 mo), popular categories, application-status counts |
| `GET /dashboard/seller` | approved seller | Listing counts by status, paid orders + revenue, pending shipments (confirmed+paid), monthly sales, recent orders |
| `GET /dashboard/user` | authenticated | Total orders, total spent (paid), wishlist count, recent orders, recent reviews |

## AI Assistant

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /ai-assistant/chat` | public, rate-limited (20/min/IP) | `{message}` (required, 400 if empty) | Searches MongoDB (keywords/budget/city) for approved listings, then answers with Gemini (server-side key) **grounded only in those records** or a rule-based fallback. Returns `{reply, listings[]}`; listings are real DB records with real prices. FAQ topics: selling, payments, reviews, delivery, refunds |

## Image uploads (ImgBB)

| Method & path | Auth / roles | Body | Notes |
|---|---|---|---|
| `POST /uploads/image` | authenticated, rate-limited (30/min/IP) | `multipart/form-data`, field `image` | JPEG/PNG/WebP/GIF by **MIME and magic bytes**, ≤ 5 MB (413). Forwards to ImgBB with the server-only API key; 30s timeout. → `{data:{url, displayUrl, thumbUrl, type, size}}`. Unsupported → 400, ImgBB/network failure → 502, unconfigured key → 503. No temp files are written; identity documents must never be uploaded here |

## Admin operations (summary)

Admin-gated: user list/detail/patch, category mutations, listing
`admin/all` + `moderate`, seller-application list/decide,
`GET /orders/admin/all` (+ aliases), `GET /payments`,
`GET /reviews/admin`, dashboards/admin. Buyers and sellers receive 403
on all of them (verified by tests).
