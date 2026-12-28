
# Bechedaw Backend API Reference

Base URL: `{API_ORIGIN}/api` (e.g. `http://localhost:5000/api`).

General response shape:

```json
{
  "success": true,
  "message": "Description",
  "data": {},
  "pagination": {},
  "checkoutUrl": "https://...",
  "transactionId": "..."
}
```

Fields are returned only when relevant to the endpoint.

Errors generally use:

```json
{ "success": false, "message": "Error description" }
```

Typical HTTP status codes: 400 validation, 401 unauthenticated, 403 forbidden, 404 not found, 409 conflict, 413 too large, 429 rate limited, 502 upstream failure, 503 service not configured.

**Authentication:** Protected routes accept a Better Auth session cookie or `Authorization: Bearer <JWT>`. JWTs are issued by `GET /api/auth/token` and verified against `GET /api/auth/jwks`.

Roles in use: `admin`, `user`, `seller` (+ `sellerStatus`).

Canonical paths are listed first. Aliases are marked *(alias)*.

---

## Authentication (Better Auth, mounted at `/api/auth/*`)

Managed by Better Auth. Do not reimplement these endpoints.

| Method & path | Auth | Notes |
|---|---|---|
| `POST /auth/sign-up/email` | Public | Body: `{name, email, password, image?, registrationType?: "buyer"|"seller"}`. Password hook: at least 6 characters, one uppercase and one lowercase letter. Duplicate email returns an error. Server assigns the role. |
| `POST /auth/sign-in/email` | Public | Body: `{email, password}`. Creates a session cookie. |
| `POST /auth/sign-out` | Session | Signs out and clears the session. |
| `GET /auth/get-session` | Cookie | Returns the current Better Auth session and user. |
| `GET /auth/token` | Session | Issues a signed JWT. |
| `GET /auth/jwks` | Public | Public JWKS used to verify issued JWTs. |
| `POST /auth/sign-in/social` | Public | Body: `{provider:"google", callbackURL}`. Starts Google sign-in when Google OAuth is configured. |
| `GET /auth/callback/google` | Google callback | Backend callback URL: `{BETTER_AUTH_URL}/api/auth/callback/google`. After successful authentication, Better Auth redirects to the frontend `callbackURL` supplied during sign-in. |

Example registration:

```http
POST /api/auth/sign-up/email
Content-Type: application/json

{
  "name": "Rahim Uddin",
  "email": "rahim@example.com",
  "password": "Secret1",
  "registrationType": "seller"
}
```

The backend assigns the role. Seller registrations start with pending seller status. Google sign-ups become buyers.

---

## Health

| Method & path | Auth | Notes |
|---|---|---|
| `GET /` | Public | Service banner JSON. |
| `GET /health` | Public | Checks MongoDB connectivity; response includes database status. |

---

## Users & profile

| Method & path | Auth / roles | Body / params | Notes |
|---|---|---|---|
| `GET /users/me` | Authenticated | — | Own profile. Does not expose password material. |
| `PATCH /users/me` | Authenticated | `{name?, phone?, address?, image?, businessName?, businessDescription?}` | Updates profile fields. Role and seller status are not user-editable. |
| `GET /users` | Admin | `?search=&role=&sellerStatus=&page=&limit=` | Paginated user list. |
| `GET /users/:id` | Admin | — | User detail. |
| `PATCH /users/:id` | Admin | `{isBanned?, role?, sellerStatus?}` | Admin user management. Approving seller status also updates the seller role. Admin cannot ban their own account. |

---

## Wishlist

Canonical path: `/users/me/wishlist`. Alias: `/wishlist`.

| Method & path | Auth | Notes |
|---|---|---|
| `GET /users/me/wishlist` *(alias `GET /wishlist`)* | Authenticated | Returns saved listings that are currently available, in saved order. |
| `POST /users/me/wishlist/:listingId` *(alias `POST /wishlist/:listingId`)* | Authenticated | Adds a listing to the wishlist. Invalid ID returns 400; missing or unavailable listing returns 404. |
| `DELETE /users/me/wishlist/:listingId` *(alias `DELETE /wishlist/:listingId`)* | Authenticated | Removes a listing from the wishlist. |

---

## Categories

| Method & path | Auth / roles | Body / params | Validation |
|---|---|---|---|
| `GET /categories` | Public | `?includeInactive=true` | Public users see active categories. Admin can include inactive categories. Response includes listing counts. |
| `POST /categories` | Admin | `{name, description?, image?, isActive?}` | Name required; duplicate names are rejected. |
| `PATCH /categories/:id` | Admin | Partial fields | Rejects empty names and duplicate names. |
| `DELETE /categories/:id` | Admin | — | A category referenced by listings cannot be deleted; deactivate it instead. |

---

## Listings

| Method & path | Auth / roles | Body / params | Notes |
|---|---|---|---|
| `GET /listings` | Public | `search, category, condition, location, minPrice, maxPrice, sort, page, limit, featured` | Server-side filtering, sorting and pagination. Only approved/active listings are publicly shown. |
| `GET /listings/featured` | Public | — | Returns featured approved listings, up to the configured limit. |
| `GET /listings/:id` | Public / owner / admin | — | Public listing views are counted. Pending or rejected listings are not publicly accessible. |
| `POST /listings` | Approved seller | `{title, description, categoryId, condition, price, location, images[]}` | Validates required fields, category, condition and positive price. New listings start pending approval. |
| `GET /listings/mine` | Approved seller | `?status=&page=&limit=` | Returns the seller's own listings. |
| `PATCH /listings/:id` | Owner or admin | Partial listing fields | Sold listings cannot be edited. Admin can also change moderation and featured fields. |
| `DELETE /listings/:id` | Owner or admin | — | Soft-deletes a listing; order history is preserved. |
| `GET /listings/admin/all` | Admin | Listing filters + `status` | Returns listings for moderation. |
| `PATCH /listings/:id/moderate` | Admin | `{action: "approve"|"reject"|"feature"|"unfeature"|"remove"}` | Moderates a listing and notifies the seller where applicable. |

Listing conditions: `new`, `like-new`, `used`, `refurbished`.

Listing statuses include: `pending`, `approved`, `rejected`, `sold`, `active`, `deleted`.

Publicly purchasable listings must be approved and active.

Example:

```http
POST /api/listings
Authorization: Bearer <approved-seller-jwt>
Content-Type: application/json

{
  "title": "iPhone 12 (128GB)",
  "description": "Battery 89%, with box",
  "categoryId": "<categoryId>",
  "condition": "used",
  "price": 28500,
  "location": "Dhaka",
  "images": ["https://i.ibb.co/example.jpg"]
}
```

A newly submitted listing starts with pending approval.

---

## Seller applications

| Method & path | Auth / roles | Body | Notes |
|---|---|---|---|
| `POST /seller-applications` | Authenticated non-admin user who is not already an approved seller | `{businessName, businessDescription, nidOrDocument}` | Creates a seller application. Only one pending application per user is allowed. |
| `GET /seller-applications/mine` | Authenticated | — | Returns the user's own applications. |
| `GET /seller-applications` | Admin | `?status=&page=&limit=` | Returns applications for admin review. |
| `PATCH /seller-applications/:id` | Admin | `{status: "approved"|"rejected"}` | Approving updates the user's seller role and seller status. The applicant is notified. |

Sensitive identity information is admin-visible only and must not be uploaded to the public image-upload service.

---

## Orders

Order creation uses the listing and seller information stored in MongoDB. The backend determines the purchase price; clients must not supply a trusted price.

| Method & path | Auth / roles | Body / params | Notes |
|---|---|---|---|
| `POST /orders` | Authenticated buyer | `{listingId, shippingAddress}` | Creates or reuses an eligible pending order and starts SSLCOMMERZ checkout. Returns checkout information, including a checkout URL when session creation succeeds. |
| `GET /orders/mine` *(alias `GET /orders/my`)* | Buyer | Pagination params | Returns the buyer's orders. |
| `GET /orders/seller` *(alias `GET /seller/orders`)* | Approved seller | Pagination params | Returns orders received by the seller. |
| `GET /orders/:id` | Buyer, seller or admin with access | — | Returns order details and its payment record. |
| `PATCH /orders/:id/status` | Authorized actor for the transition | `{status}` | Changes order status after server-side permission and transition checks. |
| `PATCH /orders/:id/ship` / `deliver` / `cancel` / `refund` | Authorized actor | — | Convenience routes that use the same status-transition validation. |
| `POST /orders/:id/checkout` | Buyer who owns the order | — | Retries checkout for an eligible unpaid order without creating a duplicate order. |
| `GET /orders/admin/all` *(aliases `GET /orders/admin`, `GET /orders/`, `GET /api/admin/orders` where mounted)* | Admin | `?status=&paymentStatus=&search=&page=&limit=` | Admin order list. |

Order operations enforce ownership and permitted state transitions. A seller cannot ship an unpaid order. Buyers cannot access another buyer's order.

A refund status update is an application order/payment-state operation. It does not mean that an actual SSLCOMMERZ gateway refund has automatically been processed.

Typical validation errors include:

- Self-purchase is not allowed.
- Sold or unavailable listings cannot be purchased.
- Required shipping details must be provided.
- Users cannot access orders belonging to other users.

---

## Payments (SSLCOMMERZ)

Bechedaw uses SSLCOMMERZ hosted checkout. Payment success is determined by backend-side transaction validation, not by a frontend redirect alone.

| Method & path | Auth / roles | Notes |
|---|---|---|
| `POST /payments/checkout` | Authenticated buyer | Checkout alias for the order-payment flow. Creates or reuses an eligible pending order and starts hosted checkout. |
| `POST /payments/verify` | Authenticated buyer who owns the order | Body: `{orderId}`. Checks payment status for the specified order through the backend payment-verification flow. |
| `GET /payments/status/:orderId` | Buyer who owns the order or admin | Returns the current order/payment status. Suitable for frontend polling after returning from the gateway. |
| `GET /payments/success` and `POST /payments/success` | Gateway callback | Handles the successful return and validates the transaction with SSLCOMMERZ before updating payment state. |
| `GET /payments/fail` and `POST /payments/fail` | Gateway callback | Handles a failed payment return. |
| `GET /payments/cancel` and `POST /payments/cancel` | Gateway callback | Handles a cancelled payment return. |
| `POST /payments/ipn` | SSLCOMMERZ server notification | Receives an Instant Payment Notification and validates the transaction with the gateway. |
| `GET /payments` | Admin | Returns payment/transaction records for administration. |

### Payment lifecycle

1. The authenticated buyer submits an order.
2. The backend loads the listing and calculates the amount from the database.
3. The backend creates or reuses an eligible pending order.
4. The backend creates an SSLCOMMERZ hosted checkout session.
5. The frontend redirects the buyer to the returned `checkoutUrl`.
6. SSLCOMMERZ redirects the buyer to the configured success, fail or cancel callback.
7. The backend validates successful transactions with the SSLCOMMERZ validation API.
8. The backend checks the transaction ID, transaction status, currency and amount against the order before marking it paid.
9. The frontend can poll `GET /payments/status/:orderId` to obtain the updated order/payment status.

The IPN endpoint also validates notifications with the gateway. A browser redirect or frontend success message alone must never mark an order as paid.

### Transaction validation

The backend uses the SSLCOMMERZ validation API and checks relevant gateway details, including:

- Transaction ID and validation ID.
- A valid gateway transaction status.
- BDT currency.
- The transaction amount against the expected order amount.
- The transaction's association with the expected order, when the gateway provides that information.

Transactions flagged for additional risk review are not treated as ordinary completed payments.

A stale callback for an older transaction must not overwrite the state of a newer checkout attempt.

### Environment configuration

Configure these variables on the backend:

```env
SSLCOMMERZ_STORE_ID=
SSLCOMMERZ_STORE_PASSWORD=
SSLCOMMERZ_IS_SANDBOX=true
BACKEND_PUBLIC_URL=
FRONTEND_URL=
```

`SSLCOMMERZ_IS_SANDBOX=true` selects sandbox mode. Store credentials must remain backend-only.

The backend callback URLs must be publicly reachable by SSLCOMMERZ. `BACKEND_PUBLIC_URL` should point to the deployed API origin.

Use sandbox credentials for development and verify the entire flow before treating payments as tested. Live merchant-account activation must be completed by an authorized account holder.

---

## Reviews

| Method & path | Auth / roles | Notes |
|---|---|---|
| `POST /reviews` | Buyer of the order | Body: `{orderId, rating, comment?}`. Rating must be an integer from 1 to 5. The order must be delivered. One review per order. |
| `GET /reviews/mine` *(alias `GET /reviews/my`)* | Authenticated | Returns the user's reviews. |
| `GET /reviews` | Public | Supports `?listingId=&sellerId=` filters. |
| `GET /reviews/seller/:sellerId` | Public | Returns reviews for a seller. |
| `GET /reviews/admin` *(alias mount `/api/admin/reviews`)* | Admin | Admin review moderation list. |
| `DELETE /reviews/:id` *(alias `DELETE /api/admin/reviews/:id`)* | Review owner or admin | Deletes a review. Other users cannot delete it. |

---

## Notifications

| Method & path | Auth | Notes |
|---|---|---|
| `GET /notifications/mine` | Authenticated | Returns recent notifications, newest first. |
| `PATCH /notifications/:id/read` | Authenticated owner | Marks the user's notification as read. |
| `PATCH /notifications/read-all` | Authenticated | Marks all of the user's notifications as read. |

Notifications can be generated for seller-application decisions, listing moderation, new orders, verified payments and order-status changes.

---

## Analytics

All analytics are calculated from MongoDB aggregation queries.

| Method & path | Auth / roles | Returns |
|---|---|---|
| `GET /dashboard/admin` | Admin | User and seller counts, listing statistics, order totals, paid revenue, monthly activity, popular categories and application counts. |
| `GET /dashboard/seller` | Approved seller | Seller listing counts, paid orders/revenue, pending shipments, monthly sales and recent orders. |
| `GET /dashboard/user` | Authenticated | Order totals, paid spending, wishlist count, recent orders and recent reviews. |

---

## AI Assistant

| Method & path | Auth | Body | Notes |
|---|---|---|---|
| `POST /ai-assistant/chat` | Public, rate-limited | `{message}` | Searches MongoDB for approved listings and uses Gemini when configured. Without a Gemini key, a rule-based fallback can answer using available listing data. |

The assistant's listing recommendations are based on records returned by the application rather than invented product availability or prices.

---

## Image uploads (ImgBB)

| Method & path | Auth / roles | Body | Notes |
|---|---|---|---|
| `POST /uploads/image` | Authenticated, rate-limited | `multipart/form-data`, field `image` | Accepts supported image formats within the configured size limit and forwards the image to ImgBB using a backend-only API key. |

The endpoint returns the uploaded image URL information. An unsupported image is rejected; upstream or network failures return an error. If ImgBB is not configured, the endpoint is unavailable.

Do not upload private identity documents through the public image-upload endpoint.

---

## Admin operations

Admin-only operations include:

- User list, details and account management.
- Category creation, editing and deletion.
- Listing moderation and featured-listing management.
- Seller-application review and decisions.
- Admin order listing and order management.
- Payment transaction listing.
- Review moderation.
- Admin analytics dashboard.

Buyers and sellers must receive a forbidden response when attempting admin-only operations.
