import express from "express";
import cors from "cors";

import { toNodeHandler } from "better-auth/node";
import { auth } from "./config/auth.js";

import { getDB } from "./config/db.js";
import { errorHandler } from "./middleware/errorHandler.js";

const app = express();

const allowedOrigins = (
  process.env.FRONTEND_URL || "http://localhost:3000"
)
  .split(",")
  .map((origin) => origin.trim());

app.disable("x-powered-by");

// CORS configuration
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

// IMPORTANT:
// Better Auth handler must run before express.json().
app.all(/^\/api\/auth\/.*/, toNodeHandler(auth));

// Normal Express body parser
app.use(express.json({ limit: "1mb" }));

// Welcome route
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

// 404
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "API route not found",
  });
});

// Error handler
app.use(errorHandler);

export default app;