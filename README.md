# Bechedaw API

Express 5 + MongoDB backend for **Bechedaw.com**, a community buy-and-sell marketplace.

The backend provides Better Auth authentication (email/password and Google OAuth), JWT/JWKS authorization, marketplace listings and orders, SSLCOMMERZ hosted checkout, Gemini-powered shopping assistance, ImgBB image uploads, notifications, and MongoDB analytics.

## Live Project

- **Live Website:** https://bechedaw-com-three.vercel.app/
- **Backend API:** https://bechedaw-server-mu.vercel.app/
- **API Health:** https://bechedaw-server-mu.vercel.app/api/health
- **Client Repository:** https://github.com/AtaulHoqueShahi/Bechedaw.com
- **Server Repository:** https://github.com/AtaulHoqueShahi/Bechedaw-server

See [docs/BACKEND_API_REFERENCE.md](docs/BACKEND_API_REFERENCE.md) for API endpoint details.

## Requirements

- Node.js 20 or newer.
- MongoDB database reachable by the backend.
- SSLCOMMERZ sandbox credentials for hosted checkout testing.

## Installation

Clone the repository:

```bash
git clone https://github.com/AtaulHoqueShahi/Bechedaw-server.git
cd Bechedaw-server
npm install
```

Create your environment file:

```bash
cp .env.example .env
```

On Windows PowerShell:

```powershell
Copy-Item .env.example .env
```

Configure the required environment variables, then run:

```bash
npm run dev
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
| `npm run seed` | Create local demo data |
| `npm run lint` | Run ESLint |

**Seed Script Security:** The seed script is intended for local development and testing only. Never run it against the production database. Configure a strong, private `SEED_PASSWORD` for local testing. Do not publish demo passwords or production credentials.

## Environment Variables

Copy `.env.example` to `.env` and configure the following variables.

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | No (default `5000`) | Backend listening port |
| `NODE_ENV` | No | Runtime environment |
| `MONGODB_URI` | Yes | MongoDB connection string |
| `DB_NAME` | No (default `bechedaw`) | MongoDB database name |
| `BETTER_AUTH_SECRET` | Yes | Better Auth session and token signing secret |
| `BETTER_AUTH_URL` | Recommended | Public backend base URL |
| `FRONTEND_URL` | Yes | Frontend origins for CORS and payment redirects |
| `TRUSTED_ORIGINS` | Recommended | Better Auth trusted frontend origins |
| `GOOGLE_CLIENT_ID` | Optional | Google OAuth client ID |
| `GOOGLE_CLIENT_SECRET` | Optional | Google OAuth client secret |
| `SSLCOMMERZ_STORE_ID` | Required for checkout | SSLCOMMERZ store ID |
| `SSLCOMMERZ_STORE_PASSWORD` | Required for checkout | SSLCOMMERZ store password |
| `SSLCOMMERZ_IS_SANDBOX` | No | Enables sandbox gateway mode |
| `BACKEND_PUBLIC_URL` | Recommended | Public backend URL for payment callbacks |
| `GEMINI_API_KEY` | Optional | Enables Gemini-powered AI responses |
| `GEMINI_MODEL` | Optional | Gemini model selection |
| `IMGBB_API_KEY` | Optional | Enables image uploads |
| `IMGBB_API_URL` | Optional | ImgBB API endpoint override |
| `SEED_PASSWORD` | Seed only | Local demo account password |

### Backend-only secrets

Never expose these values in frontend code or public repositories:

- `MONGODB_URI`
- `BETTER_AUTH_SECRET`
- `GOOGLE_CLIENT_SECRET`
- `SSLCOMMERZ_STORE_PASSWORD`
- `GEMINI_API_KEY`
- `IMGBB_API_KEY`

Do not commit the real `.env` file or any private credentials.

## MongoDB Setup

1. Create a MongoDB database and database user.
2. Configure network access so the backend host can connect.
3. Put the connection string in `MONGODB_URI`.
4. Start the backend.

The application creates its indexes during startup.

Application features use collections including:

- `categories`
- `listings`
- `orders`
- `payments`
- `reviews`
- `sellerApplications`
- `notifications`

Better Auth manages its authentication collections, including users, sessions, accounts, and verification records.

## Authentication

The backend uses Better Auth for authentication and session management.

Protected routes accept either:

- A valid Better Auth session cookie.
- A JWT in the `Authorization: Bearer <token>` header.

JWT tokens are issued through `GET /api/auth/token` and verified using the backend JWKS endpoint with `jose`.

Roles are assigned and verified by the backend:

- **Admin:** Marketplace administration and moderation.
- **Seller:** Listing management and sales management after approval.
- **Buyer/User:** Browse listings, purchase items, manage wishlist and reviews.

Clients cannot assign themselves the Admin role.

### Google OAuth

Configure the Google OAuth redirect URI in Google Cloud Console:

```text
{BETTER_AUTH_URL}/api/auth/callback/google
```

Google OAuth is enabled only when both `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are configured.

## Payment Integration — SSLCOMMERZ

Bechedaw uses SSLCOMMERZ hosted checkout for marketplace order payments.

Payment flow:

1. An authenticated buyer creates an order.
2. The backend calculates the listing price from database records.
3. The backend creates an SSLCOMMERZ checkout session.
4. The frontend redirects the buyer to the hosted checkout URL.
5. SSLCOMMERZ sends the callback.
6. The backend validates successful transactions with the SSLCOMMERZ validation API.
7. Verified payments update the corresponding order and payment records.
8. The IPN endpoint can receive gateway notifications.

Relevant environment variables:

```env
SSLCOMMERZ_STORE_ID=
SSLCOMMERZ_STORE_PASSWORD=
SSLCOMMERZ_IS_SANDBOX=true
BACKEND_PUBLIC_URL=
FRONTEND_URL=
```

Use sandbox credentials for testing. Store credentials must remain on the backend.

A browser redirect alone is not proof of payment. The backend validates the transaction ID, status, currency, and amount before accepting payment.

### Payment Testing Status

- A successful SSLCOMMERZ Sandbox checkout has been tested.
- Payment validation succeeded.
- The corresponding order was successfully marked as paid.
- Live merchant payment activation is not claimed.
- Failed, cancelled, and IPN callback paths should be verified separately before claiming complete callback coverage.

Live merchant activation and account verification must be handled by an authorized account holder.

## AI Shopping Assistant and Image Uploads

The shopping assistant uses Gemini when `GEMINI_API_KEY` is configured.

Recommendations are based on available marketplace listings. The assistant should not invent listing prices or availability.

Image uploads use ImgBB. Configure `IMGBB_API_KEY` to enable image uploads. The API key must remain on the backend.

## Testing

Run backend lint:

```bash
npm run lint
```

Check backend health:

```bash
curl http://localhost:5000/api/health
```

The response should report successful database connectivity and configured authentication.

For authentication testing, register or log in through Better Auth and request:

```text
GET /api/users/me
```

Use a valid session cookie or bearer token.

For payment testing, use SSLCOMMERZ sandbox mode and sandbox credentials. Verify transaction validation and order status updates. Do not mark orders as paid based only on frontend state.

## Deployment

Before deploying:

1. Configure `MONGODB_URI` and `DB_NAME`.
2. Set a strong `BETTER_AUTH_SECRET`.
3. Set `BETTER_AUTH_URL` to the public backend URL.
4. Set `FRONTEND_URL` and `TRUSTED_ORIGINS` to the deployed frontend origin.
5. Configure Google OAuth callback URI.
6. Configure `BACKEND_PUBLIC_URL` for payment callbacks.
7. Add SSLCOMMERZ sandbox credentials when testing.
8. Keep all backend secrets in the hosting provider's environment variables.
9. Never run development seed scripts against the production database.

Start the production server with:

```bash
npm start
```

After deployment, verify:

```text
GET /api/health
```

Confirm database connectivity, authentication, frontend access, and the supported payment flow before considering deployment complete.
