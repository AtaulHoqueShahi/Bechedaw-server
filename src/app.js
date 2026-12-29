
import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";

import { auth } from "./config/auth.js";
import { connectDB, getDB } from "./config/db.js";

import {
  errorHandler,
  notFound,
} from "./middleware/errorHandler.js";

import categoriesRouter from "./modules/categories/categories.routes.js";
import listingsRouter from "./modules/listings/listings.routes.js";

import usersRouter, {
  wishlistRouter,
} from "./modules/users/users.routes.js";

import ordersRouter, {
  sellerOrdersHandler,
} from "./modules/orders/orders.routes.js";

import {
  authenticate,
  requireApprovedSeller,
} from "./middleware/auth.js";

import paymentsRouter from "./modules/payments/payments.routes.js";
import reviewsRouter from "./modules/reviews/reviews.routes.js";

import sellerApplicationsRouter from "./modules/sellerApplications/sellerApplications.routes.js";
import notificationsRouter from "./modules/notifications/notifications.routes.js";
import dashboardRouter from "./modules/dashboard/dashboard.routes.js";

import aiAssistantRouter from "./modules/aiAssistant/aiAssistant.routes.js";
import uploadsRouter from "./modules/uploads/uploads.routes.js";

const app = express();

const allowedOrigins = (
  process.env.FRONTEND_URL || "http://localhost:3000"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable("x-powered-by");

// Regular frontend API requests must pass the CORS allow-list.
const corsMiddleware = cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error("Origin not allowed by CORS"));
  },
  credentials: true,
});

// SSLCOMMERZ gateway callbacks are browser form redirects
// or server-to-server notifications. They do not need frontend CORS.
// Keep the bypass limited to these exact payment callback paths.
const sslCommerzCallbackPath =
  /^\/api\/payments\/(success|fail|cancel|ipn)\/?$/;

app.use((req, res, next) => {
  if (
    ["GET", "POST"].includes(req.method) &&
    sslCommerzCallbackPath.test(req.path)
  ) {
    return next();
  }

  return corsMiddleware(req, res, next);
});

// MongoDB connection for serverless requests.
app.use(async (_req, _res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    next(error);
  }
});

// Better Auth must run before Express body parsers.
app.all(/^\/api\/auth\/.*/, toNodeHandler(auth));

// JSON request body parser.
app.use(express.json({ limit: "1mb" }));

// SSLCOMMERZ callbacks and IPN use URL-encoded form data.
app.use(
  express.urlencoded({
    extended: false,
    limit: "20kb",
    parameterLimit: 50,
  })
);

app.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Welcome to Bechedaw API",
  });
});

app.get("/api/health", async (_req, res, next) => {
  try {
    await getDB().command({ ping: 1 });

    res.status(200).json({
      success: true,
      message: "Bechedaw API is healthy",
      database: "connected",
      authentication: "configured",
    });
  } catch (error) {
    next(error);
  }
});

app.use("/api/categories", categoriesRouter);
app.use("/api/listings", listingsRouter);
app.use("/api/users", usersRouter);

app.use("/api/orders", ordersRouter);
app.use("/api/admin/orders", ordersRouter);

app.get(
  "/api/seller/orders",
  authenticate,
  requireApprovedSeller,
  sellerOrdersHandler
);

app.use("/api/payments", paymentsRouter);

app.use("/api/wishlist", wishlistRouter);
app.use("/api/reviews", reviewsRouter);
app.use("/api/admin/reviews", reviewsRouter);

app.use("/api/seller-applications", sellerApplicationsRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/dashboard", dashboardRouter);

app.use("/api/ai-assistant", aiAssistantRouter);
app.use("/api/ai", aiAssistantRouter);

app.use("/api/uploads", uploadsRouter);

app.use(notFound);
app.use(errorHandler);

export default app;
