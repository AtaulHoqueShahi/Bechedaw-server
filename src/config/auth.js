import "dotenv/config";

import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import {
  APIError,
  createAuthMiddleware,
} from "better-auth/api";

import { getDB, getMongoClient } from "./db.js";

const BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET;

if (!BETTER_AUTH_SECRET || BETTER_AUTH_SECRET.length < 32) {
  throw new Error(
    "BETTER_AUTH_SECRET must contain at least 32 characters"
  );
}

const trustedOrigins = (
  process.env.TRUSTED_ORIGINS ||
  process.env.FRONTEND_URL ||
  "http://localhost:3000"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

export const auth = betterAuth({
  appName: "Bechedaw",

  baseURL:
    process.env.BETTER_AUTH_URL || "http://localhost:5000",

  secret: BETTER_AUTH_SECRET,

  trustedOrigins,

  database: mongodbAdapter(getDB(), {
    client: getMongoClient(),
  }),

  // Email and password authentication
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
  },

  // Google OAuth (callback: {BETTER_AUTH_URL}/api/auth/callback/google).
  // Only registered when both credentials are configured, so a missing
  // env var never prevents the server (or email/password auth) starting.
  // New Google users are created as normal buyers via the user.create
  // hook below (registrationType unset -> role "user", never admin/seller).
  socialProviders: {
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? {
          google: {
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
          },
        }
      : {}),
  },

  // User configuration
  user: {
    modelName: "users",

    additionalFields: {
      role: {
        type: ["admin", "user", "seller"],
        required: false,
        defaultValue: "user",
        input: false,
      },

      registrationType: {
        type: ["buyer", "seller"],
        required: false,
        defaultValue: "buyer",
        input: true,
      },

      sellerStatus: {
        type: ["pending", "approved", "rejected"],
        required: false,
        input: false,
      },

      isBanned: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },

      phone: {
        type: "string",
        required: false,
      },

      address: {
        type: "string",
        required: false,
      },

      businessName: {
        type: "string",
        required: false,
        input: false,
      },

      businessDescription: {
        type: "string",
        required: false,
        input: false,
      },
    },
  },

  session: {
    modelName: "sessions",
  },

  account: {
    modelName: "accounts",
  },

  verification: {
    modelName: "verifications",
  },

  // Server-side registration role assignment
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const role =
            user.registrationType === "seller"
              ? "seller"
              : "user";

          return {
            data: {
              ...user,
              role,
              ...(role === "seller"
                ? { sellerStatus: "pending" }
                : {}),
              isBanned: false,
            },
          };
        },
      },
    },
  },

  // Password validation
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/sign-up/email") {
        const password = ctx.body?.password;

        const validPassword =
          typeof password === "string" &&
          password.length >= 6 &&
          /[A-Z]/.test(password) &&
          /[a-z]/.test(password);

        if (!validPassword) {
          throw new APIError("BAD_REQUEST", {
            message:
              "Password must contain at least 6 characters, one uppercase letter and one lowercase letter.",
          });
        }
      }
    }),
  },

  // JWT and JWKS
  plugins: [
    jwt(),
  ],
});