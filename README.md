
# Bechedaw API (`app/`)

Express 5 + MongoDB backend for Bechedaw.com. It provides Better Auth authentication (email/password and Google OAuth), JWT/JWKS authorization, marketplace listings and orders, SSLCOMMERZ hosted checkout, Gemini-powered shopping assistance, ImgBB image uploads, and MongoDB analytics.

See [`docs/BACKEND_API_REFERENCE.md`](docs/BACKEND_API_REFERENCE.md) for API endpoint details.

## Requirements

- Node.js 20 or newer.
- MongoDB database reachable by the backend.
- SSLCOMMERZ sandbox credentials to test hosted checkout.

## Installation

```bash
cd app
npm install
cp .env.example .env
```

Fill in the required environment variables, then run:

```bash
npm run seed   # Optional: create demo data
npm run dev    # Start development server
```

For production:

```bash
npm start
```

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | Start the server with nodemon |
| `npm start` | Start `src/server.js` |
| `npm run seed` | Create demo accounts, categories, and sample listings |
| `npm run lint` | Run ESLint |

The seed script creates demo accounts such as `admin@bechedaw.test`, `buyer@bechedaw.test`, and `seller@bechedaw.test`. Their password is controlled by `SEED_PASSWORD` (default: `Bechedaw@123`). The script is designed to be idempotent.

## Environment variables

Copy `.env.example` to `.env`. Configure the following variables as needed.

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | No (default `5000`) | Backend listening port |
| `NODE_ENV` | No | Runtime environment |
| `MONGODB_URI` | Yes | MongoDB connection string |
| `DB_NAME` | No (default `bechedaw`) | MongoDB database name |
| `BETTER_AUTH_SECRET` | Yes | Better Auth session and token signing secret; use a strong secret |
| `BETTER_AUTH_URL` | Recommended | Public backend base URL used by Better Auth |
| `FRONTEND_URL` | Yes | Comma-separated frontend origins for CORS and payment return redirects |
| `TRUSTED_ORIGINS` | Recommended | Better Auth trusted frontend origins; falls back to `FRONTEND_URL` |
| `GOOGLE_CLIENT_ID` | Optional | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Optional | Google OAuth client secret |
| `SSLCOMMERZ_STORE_ID` | Required for checkout | SSLCOMMERZ store ID |
| `SSLCOMMERZ_STORE_PASSWORD` | Required for checkout | SSLCOMMERZ store password |
| `SSLCOMMERZ_IS_SANDBOX` | No (sandbox by default) | Enables sandbox gateway mode when set to `true` |
| `BACKEND_PUBLIC_URL` | Recommended for deployment | Public backend URL used to construct gateway callback URLs |
| `GEMINI_API_KEY` | Optional | Enables live Gemini responses in the AI assistant |
| `GEMINI_MODEL` | Optional | Gemini model selection |
| `IMGBB_API_KEY` | Optional | Enables image uploads |
| `IMGBB_API_URL` | Optional | ImgBB API endpoint override |
| `SEED_PASSWORD` | Seed only | Password for demo accounts |

### Backend-only secrets

Never expose these values in frontend code or public repositories:

- `MONGODB_URI`
- `BETTER_AUTH_SECRET`
- `GOOGLE_CLIENT_SECRET`
- `SSLCOMMERZ_STORE_PASSWORD`
- `SSLCOMMERZ_STORE_ID`
- `GEMINI_API_KEY`
- `IMGBB_API_KEY`

Do not commit the real `.env` file.

## MongoDB setup

1. Create a MongoDB database and database user.
2. Configure the database network access so the backend host can connect.
3. Put the connection string in `MONGODB_URI`.
4. Start the backend.

The application creates its indexes during startup. These include indexes for categories, listings, orders, reviews, and payment records. Payment transaction IDs use a partial unique index so pending records without a transaction ID can coexist.

Better Auth manages its authentication collections. Application features use collections including:

- `categories`
- `listings`
- `orders`
- `payments`
- `reviews`
- `sellerApplications`
- `notifications`

## Authentication

The backend uses Better Auth for authentication and session management.

Protected routes accept either:

- A valid Better Auth session cookie.
- A JWT in the `Authorization: Bearer <token>` header.

The JWT is issued through `GET /api/auth/token` and verified using the backend JWKS endpoint with `jose`.

Roles are assigned by the backend. Registration supports buyer and seller registration types; clients cannot assign themselves the admin role.

### Google OAuth

Configure the Google OAuth redirect URI in Google Cloud Console:

```text
{BETTER_AUTH_URL}/api/auth/callback/google
```

The frontend return URL supplied during sign-in is a separate absolute frontend URL. Google OAuth is enabled only when both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are configured.

## Payment integration — SSLCOMMERZ

Bechedaw uses SSLCOMMERZ hosted checkout for marketplace order payments.

The payment flow is designed as follows:

1. An authenticated buyer creates an order.
2. The backend calculates the listing price from database records and creates or reuses an eligible pending order.
3. The backend creates an SSLCOMMERZ checkout session.
4. The frontend redirects the buyer to the returned hosted checkout URL.
5. SSLCOMMERZ sends the buyer back through the configured success, fail, or cancel callback.
6. The backend validates successful transactions with the SSLCOMMERZ validation API before marking an order as paid.
7. The IPN endpoint can also receive gateway payment notifications.

Relevant backend environment variables:

```env
SSLCOMMERZ_STORE_ID=
SSLCOMMERZ_STORE_PASSWORD=
SSLCOMMERZ_IS_SANDBOX=true
BACKEND_PUBLIC_URL=
FRONTEND_URL=
```

Use sandbox credentials and sandbox mode for development and testing. Keep the store credentials on the backend only.

A browser redirect alone is not proof of payment. The backend must verify the transaction with SSLCOMMERZ and check the transaction ID, status, currency, and amount before accepting payment.

The complete end-to-end sandbox payment flow must be tested before treating payment integration as verified. Live gateway activation and merchant-account requirements must be handled by an authorized account holder.

## AI assistant and image uploads

The shopping assistant can use Gemini when `GEMINI_API_KEY` is configured. Without a key, it can fall back to deterministic responses based on available listings.

Image uploads use ImgBB. Configure `IMGBB_API_KEY` to enable the upload endpoint. The API key must remain on the backend.

## Testing

Run the static checks:

```bash
npm run lint
```

Check backend health:

```bash
curl http://localhost:5000/api/health
```

The health response should report a successful connection to the database.

For authentication testing, register or log in through `/api/auth/`, then request `GET /api/users/me` using a valid session cookie or bearer token.

For payment testing, use SSLCOMMERZ sandbox mode and sandbox credentials. Verify the complete checkout and callback flow, including successful validation and failed or cancelled payments. Do not mark an order as paid based only on frontend state.

## Deployment

Before deploying:

1. Configure `MONGODB_URI` and `DB_NAME`.
2. Set a strong `BETTER_AUTH_SECRET`.
3. Set `BETTER_AUTH_URL` to the public backend URL.
4. Set `FRONTEND_URL` and `TRUSTED_ORIGINS` to the deployed frontend origin or origins.
5. Configure the Google OAuth callback URI if Google sign-in is enabled.
6. Configure `BACKEND_PUBLIC_URL` so SSLCOMMERZ can reach the payment callback endpoints.
7. Add SSLCOMMERZ sandbox credentials for sandbox testing.
8. Keep all backend secrets in the hosting provider's environment-variable settings.

Start the production server with:

```bash
npm start
```

After deployment, check:

```text
GET /api/health
```

Confirm database connectivity, authentication, frontend access, and the full SSLCOMMERZ sandbox payment flow before considering the deployment fully tested.
