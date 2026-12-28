
# Bechedaw.com — Community Buy & Sell Marketplace

Bechedaw.com is a community buy-and-sell marketplace for Bangladesh, developed for Programming Hero Mission SCIC Assignment 10.

The platform allows buyers to browse marketplace listings, purchase products, manage orders, save favorites, and review sellers. Sellers can publish listings after admin approval. Administrators manage users, listings, seller applications, categories, orders, and transactions.

The project also includes **Bechedaw Assistant**, an AI shopping assistant powered by Google Gemini that recommends real listings from MongoDB.

The application has three roles: **admin**, **seller**, and **user (buyer)**.

## Live deployment and repositories

| Item | Link |
|---|---|
| Live website | https://bechedaw-com-three.vercel.app/ |
| Backend API | https://bechedaw-server-mu.vercel.app/ |
| Frontend repository | https://github.com/AtaulHoqueShahi/Bechedaw.com |
| Backend repository | https://github.com/AtaulHoqueShahi/Bechedaw-server |

The project consists of two separately maintained packages and repositories:

- `web/` — Next.js frontend.
- `app/` — Express.js backend.

## Project background

This project was converted from the previous Study Circle scaffold. The existing Better Auth authentication foundation, MongoDB connection, CORS configuration, and error-handling infrastructure were extended into a full marketplace application.

## Features

### Public marketplace

- Homepage with dynamic featured listings and categories.
- Browse marketplace listings with server-side search, filtering, sorting, and pagination.
- Filters for category, condition, location, and price range.
- Listing detail pages with image gallery, seller information, reviews, wishlist, and Buy Now functionality.
- About, Contact, Terms, 404, and 403 pages.
- Responsive navigation bar and footer.

### Authentication and roles

- Better Auth email/password authentication.
- Session-cookie authentication and JWT verification through JWKS.
- Google OAuth on Login and Register pages.
- Buyer registration with immediate buyer access.
- Seller registration with pending approval status.
- Server-side role assignment and backend role-based access control.
- Existing buyers can apply to become sellers.
- Admin approval or rejection of seller applications.
- Password validation requiring at least six characters, including an uppercase and lowercase letter.

Google sign-ups are assigned the buyer role. Clients cannot directly assign themselves administrative or seller roles.

### Marketplace operations

**Sellers**
- Create, edit, and delete listings.
- Submit new listings for admin approval.
- Manage sales and orders.
- Update permitted order statuses.
- View seller dashboard and analytics.
- Manage their profile.

**Buyers**
- Browse and purchase approved listings.
- Manage orders and view order details.
- Retry eligible unpaid checkout attempts.
- Download order receipts.
- Maintain a wishlist.
- Review sellers after successful delivery.

**Administrators**
- Manage users and account status.
- Approve or reject seller applications.
- Approve, reject, feature, and remove listings.
- Manage categories.
- View and manage orders.
- View payment transactions.
- Moderate reviews.
- Access administrative analytics.

### Analytics and notifications

- MongoDB aggregation analytics for admin, seller, and buyer dashboards.
- Monthly trends, popular categories, order statistics, and revenue summaries.
- In-app notifications for seller-application decisions, listing moderation, new orders, payment verification, and order-status changes.

### Bechedaw Assistant

The AI assistant provides conversational marketplace search and recommendations.

- Searches actual approved listings by keywords, budget, and location.
- Provides product recommendations based on MongoDB records.
- Answers marketplace FAQs about selling, payments, reviews, delivery, and refunds.
- Uses Gemini when configured.
- Provides a rule-based fallback when a live Gemini response is unavailable.
- Keeps the Gemini API key on the backend.

Recommendations are grounded in available listing records rather than invented products or prices.

### Image uploads

- ImgBB integration through the authenticated backend upload endpoint.
- Multiple listing images with preview, progress, and removal controls.
- Profile image uploads.
- MIME type and file-signature validation.
- Maximum upload size enforced by the backend.
- ImgBB API credentials remain server-side.

Private seller identity references are not uploaded through the public image-upload endpoint.

## Payments — SSLCOMMERZ hosted checkout

Bechedaw uses **SSLCOMMERZ** for marketplace order payments. The checkout is hosted by the payment gateway; payment credentials and verification logic remain on the backend.

### Payment flow

1. A buyer submits an order with shipping information.
2. The backend loads the listing and calculates the price from MongoDB.
3. The backend creates or reuses an eligible pending order and payment record.
4. The backend requests an SSLCOMMERZ hosted checkout session.
5. The frontend redirects the buyer to the returned checkout URL.
6. SSLCOMMERZ returns the buyer through the configured success, failure, or cancellation callback.
7. The backend validates successful transactions using the SSLCOMMERZ validation API.
8. The backend checks transaction identity, gateway status, currency, amount, and order association.
9. Only after successful backend verification can the order be marked paid and confirmed.
10. The frontend checks the order's current payment state using the backend status endpoint.

The backend also exposes an SSLCOMMERZ IPN endpoint for gateway notifications. IPN data must be validated with the gateway before being treated as a successful payment.

A browser redirect or frontend success message alone is never proof of payment.

### Payment endpoints

- `POST /api/orders` — creates or reuses an order and starts checkout.
- `POST /api/orders/:id/checkout` — retries eligible checkout attempts.
- `POST /api/payments/checkout` — payment checkout alias.
- `POST /api/payments/verify` — authenticated order payment verification.
- `GET /api/payments/status/:orderId` — returns order payment status.
- `GET /api/payments/success` and `POST /api/payments/success` — successful gateway callback.
- `GET /api/payments/fail` and `POST /api/payments/fail` — failed payment callback.
- `GET /api/payments/cancel` and `POST /api/payments/cancel` — cancellation callback.
- `POST /api/payments/ipn` — SSLCOMMERZ Instant Payment Notification.
- `GET /api/payments` — admin transaction listing.

### Payment configuration

Backend-only environment variables:

- `SSLCOMMERZ_STORE_ID`
- `SSLCOMMERZ_STORE_PASSWORD`
- `SSLCOMMERZ_IS_SANDBOX`
- `BACKEND_PUBLIC_URL`

The frontend return origin is configured through `FRONTEND_URL`.

Use sandbox mode and sandbox credentials for development testing. A complete successful sandbox checkout, callback, and backend validation cycle must pass before the payment integration can be considered end-to-end verified.

Actual SSLCOMMERZ refunds are not automatically processed by the application's refund-status operation.

## Tech stack

| Layer | Technologies |
|---|---|
| Frontend | Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4 |
| UI and interactions | Framer Motion, Lucide React, Sonner |
| Authentication | Better Auth client |
| Backend | Express 5, Node.js |
| Database | MongoDB native driver |
| Authentication server | Better Auth, MongoDB adapter, JWT plugin |
| JWT verification | jose |
| Payment gateway | SSLCOMMERZ hosted checkout and server-side transaction validation |
| AI | Google Gemini REST API |
| Image hosting | ImgBB through backend upload endpoint |
| File uploads | Multer memory storage |

## Folder structure

```text
project-root/
├── app/                         # Express.js backend
│   ├── src/
│   │   ├── config/              # MongoDB, Better Auth, indexes
│   │   ├── modules/             # Feature modules
│   │   │   ├── users/
│   │   │   ├── categories/
│   │   │   ├── listings/
│   │   │   ├── orders/
│   │   │   ├── payments/
│   │   │   ├── reviews/
│   │   │   ├── sellerApplications/
│   │   │   ├── notifications/
│   │   │   ├── dashboard/
│   │   │   ├── aiAssistant/
│   │   │   └── uploads/
│   │   ├── middleware/          # Authentication, RBAC, error handling
│   │   ├── utils/               # API errors and helper functions
│   │   ├── scripts/             # Database seed script
│   │   ├── app.js
│   │   └── server.js
│   ├── docs/
│   ├── package.json
│   └── .env.example
│
├── web/                         # Next.js frontend
│   ├── app/                     # Public pages and dashboards
│   ├── components/              # Shared UI components
│   ├── context/                 # Application contexts
│   ├── lib/                     # API, auth, types, utilities
│   ├── docs/
│   ├── package.json
│   └── .env.example
│
└── .gitignore
```

## Setup

### 1. Backend (`app/`)

```bash
cd app
npm install
cp .env.example .env
```

Configure the backend environment variables, then run:

```bash
npm run seed
npm run dev
```

The development backend normally runs at:

```text
http://localhost:5000
```

The seed command is optional and creates demo accounts, categories, and sample listings.

### 2. Frontend (`web/`)

```bash
cd web
npm install
cp .env.example .env.local
npm run dev
```

The development frontend normally runs at:

```text
http://localhost:3000
```

For production:

```bash
npm run build
npm start
```

Run the production commands separately in the frontend and backend packages.

## Environment variables

### Backend — `app/.env`

| Variable | Purpose |
|---|---|
| `PORT` | Backend port (default 5000) |
| `NODE_ENV` | Runtime environment |
| `MONGODB_URI` | MongoDB connection string |
| `DB_NAME` | MongoDB database name |
| `BETTER_AUTH_URL` | Public backend base URL |
| `BETTER_AUTH_SECRET` | Better Auth signing secret |
| `FRONTEND_URL` | Comma-separated frontend origins for CORS and payment return redirects |
| `TRUSTED_ORIGINS` | Better Auth trusted frontend origins |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret |
| `SSLCOMMERZ_STORE_ID` | SSLCOMMERZ store ID |
| `SSLCOMMERZ_STORE_PASSWORD` | SSLCOMMERZ store password |
| `SSLCOMMERZ_IS_SANDBOX` | Selects sandbox mode when set to `true` |
| `BACKEND_PUBLIC_URL` | Public backend origin used for payment callbacks |
| `IMGBB_API_KEY` | ImgBB API key |
| `IMGBB_API_URL` | ImgBB upload endpoint override |
| `GEMINI_API_KEY` | Google Gemini API key |
| `GEMINI_MODEL` | Gemini model selection |
| `SEED_PASSWORD` | Password for seeded demo accounts |

### Frontend — `web/.env.local`

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_API_URL` | Backend API origin |
| `NEXT_PUBLIC_AUTH_URL` | Better Auth backend origin |
| `NEXT_PUBLIC_FRONTEND_URL` | Absolute frontend origin for Google OAuth return URL |

> Keep all backend credentials and secrets on the backend. Do not add MongoDB, Better Auth, Google client secret, SSLCOMMERZ, Gemini, or ImgBB secrets to frontend environment variables.

For deployment, configure the public frontend and backend URLs consistently. The backend must allow the frontend origin through CORS and Better Auth trusted origins.

## API overview

Base URL: `{API_ORIGIN}/api`

Protected endpoints accept a Better Auth session cookie or a JWT bearer token verified against the backend JWKS.

| Area | Main endpoints |
|---|---|
| Health | `GET /api/health` |
| Authentication | `/api/auth/*` |
| Users | `GET/PATCH /users/me`, admin `GET /users`, `GET/PATCH /users/:id` |
| Wishlist | `GET/POST/DELETE /users/me/wishlist` and listing-specific routes |
| Categories | `GET /categories`, admin `POST/PATCH/DELETE /categories` |
| Listings | `GET /listings`, `GET /listings/featured`, `GET /listings/:id`, seller listing operations, admin moderation |
| Seller applications | `POST /seller-applications`, `GET /seller-applications/mine`, admin review endpoints |
| Orders | `POST /orders`, buyer/seller order queries, order details and status updates |
| Payments | SSLCOMMERZ checkout, verification, callbacks, IPN, status and admin transaction endpoints |
| Reviews | `POST /reviews`, public review queries, admin moderation |
| Notifications | `GET /notifications/mine`, mark read, mark all read |
| Dashboards | `GET /dashboard/admin`, `/dashboard/seller`, `/dashboard/user` |
| AI Assistant | `POST /ai-assistant/chat` |
| Image uploads | `POST /uploads/image` |

For complete endpoint documentation, authentication rules, request bodies, validation, and error behavior, see [BACKEND_API_REFERENCE.md](BACKEND_API_REFERENCE.md).

For application architecture and business rules, see [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md).

For frontend routes, components, and client-side architecture, see [FRONTEND_REFERENCE.md](../../web/docs/FRONTEND_REFERENCE.md).

## Important business rules

- New listings start as pending and require admin approval.
- Only approved and available listings are publicly purchasable.
- Sellers must be approved before creating public listings.
- Buyers cannot purchase their own listings.
- Listing prices are calculated by the backend from MongoDB records.
- Sold listings cannot be purchased again.
- Listing deletion is soft so historical order information remains available.
- Reviews are limited to buyers after order delivery.
- Only one review is allowed per order.
- Users cannot assign themselves administrative or seller roles.
- Banned users cannot use protected functionality.
- A browser redirect cannot independently mark an order paid.
- The backend validates gateway transactions before accepting payment.

## Testing and verification

### Backend

```bash
npm run lint
curl http://localhost:5000/api/health
```

### Frontend

```bash
npx tsc --noEmit
npm run lint
npm run build
```

### Payment testing

Use SSLCOMMERZ sandbox mode and test the complete checkout process:

1. Create an eligible buyer order.
2. Confirm that the backend returns a checkout URL.
3. Complete a sandbox payment.
4. Confirm that the gateway callback reaches the backend.
5. Confirm that backend transaction validation succeeds.
6. Confirm that the order and payment statuses update correctly.
7. Test failure, cancellation, and retry behavior.

A successful checkout URL alone is not proof that the full payment flow works.

## Deployment

The application is deployed as two separate projects.

**Frontend**

```text
https://bechedaw-com-three.vercel.app/
```

**Backend**

```text
https://bechedaw-server-mu.vercel.app/
```

Deployment checklist:

1. Configure the backend MongoDB connection and database name.
2. Configure `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`.
3. Set `FRONTEND_URL` and `TRUSTED_ORIGINS` to the deployed frontend origin.
4. Configure the Google OAuth backend callback URI if Google sign-in is enabled.
5. Configure `BACKEND_PUBLIC_URL` so the payment gateway can reach callback endpoints.
6. Add SSLCOMMERZ sandbox credentials for sandbox testing.
7. Add the frontend public API and authentication URLs.
8. Confirm that the backend health endpoint reports a successful database connection.
9. Verify authentication, marketplace operations, and the complete sandbox payment flow.

## Key npm packages

**Backend**

`express`, `mongodb`, `better-auth`, `@better-auth/mongo-adapter`, `jose`, `multer`, `cors`, `dotenv`, `nodemailer`.

**Frontend**

`next`, `react`, `better-auth`, `framer-motion`, `lucide-react`, `sonner`, `tailwindcss`.

## Project notes and current limitations

- The frontend and backend use separate Git repositories.
- MongoDB indexes enforce important uniqueness rules for reviews and payments.
- The payment transaction ID index is partial so pending payment records without transaction IDs can coexist.
- Payment and order transitions use backend-side validation and conditional updates.
- The complete SSLCOMMERZ sandbox payment flow still requires end-to-end verification.
- A complete Google sign-in using a real Google account has not been confirmed.
- Live Gemini responses depend on valid server-side credentials and model configuration.
- Actual gateway refunds are not automatically processed by the application's refund-status operation.
- Rate limiting is in-memory per backend process.
- Frontend API failures do not automatically clear the user's authentication session.
