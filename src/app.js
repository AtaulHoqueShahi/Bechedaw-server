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

// Temporary Admin Bootstrap
import adminBootstrapRouter from "./modules/adminBootstrap/adminBootstrap.routes.js";

const app = express();

const allowedOrigins = (
  process.env.FRONTEND_URL || "http://localhost:3000"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

app.disable("x-powered-by");

// CORS
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error("Origin not allowed by CORS"));
    },
    credentials: true,
  })
);

// MongoDB connection for serverless requests
app.use(async (_req, _res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    next(error);
  }
});

// Better Auth must run before express.json()
app.all(/^\/api\/auth\/.*/, toNodeHandler(auth));

// JSON middleware
app.use(express.json({ limit: "1mb" }));

// Home
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Welcome to Bechedaw API",
  });
});

// Health check
app.get("/api/health", async (req, res, next) => {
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

// Categories
app.use("/api/categories", categoriesRouter);

// Listings
app.use("/api/listings", listingsRouter);

// Users
app.use("/api/users", usersRouter);

// Orders
app.use("/api/orders", ordersRouter);
app.use("/api/admin/orders", ordersRouter);

// Seller orders
app.get(
  "/api/seller/orders",
  authenticate,
  requireApprovedSeller,
  sellerOrdersHandler
);

// Payments
app.use("/api/payments", paymentsRouter);

// Wishlist
app.use("/api/wishlist", wishlistRouter);

// Reviews
app.use("/api/reviews", reviewsRouter);
app.use("/api/admin/reviews", reviewsRouter);

// Seller applications
app.use("/api/seller-applications", sellerApplicationsRouter);

// Notifications
app.use("/api/notifications", notificationsRouter);

// Dashboard
app.use("/api/dashboard", dashboardRouter);

// AI Assistant
app.use("/api/ai-assistant", aiAssistantRouter);
app.use("/api/ai", aiAssistantRouter);

// Image uploads
app.use("/api/uploads", uploadsRouter);

// Temporary Admin Bootstrap
app.use(
  "/api/internal/admin-bootstrap",
  adminBootstrapRouter
);

// 404
app.use(notFound);

// Error handler
app.use(errorHandler);

export default app;