import { createRemoteJWKSet, jwtVerify } from "jose";
import { auth } from "../config/auth.js";
import { col, isId } from "../utils/helpers.js";
import { ApiError, asyncHandler } from "../utils/apiError.js";
import { ObjectId } from "mongodb";

let jwks;
function getJwks() {
  const base = (process.env.BETTER_AUTH_URL || "http://localhost:5000").replace(/\/$/, "");
  if (!jwks) jwks = createRemoteJWKSet(new URL(`${base}/api/auth/jwks`));
  return jwks;
}
async function userById(id) {
  if (!id || !isId(String(id))) return null;
  return col("users").findOne({ _id: new ObjectId(String(id)) });
}
async function userByEmail(email) {
  return col("users").findOne({ email: String(email).toLowerCase() });
}

/**
 * Authenticates via (1) verified Bearer JWT against Better Auth JWKS, or
 * (2) Better Auth signed session cookie verified server-side.
 * Never trusts an unverified payload. Banned users are rejected.
 */
export const authenticate = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization || "";
  let user;
  if (header.startsWith("Bearer ")) {
    const token = header.slice(7);
    try {
      const { payload } = await jwtVerify(token, getJwks());
      user = (await userById(payload.sub)) || (payload.email ? await userByEmail(payload.email) : null);
    } catch {
      throw new ApiError(401, "Invalid or expired token");
    }
    if (!user) throw new ApiError(401, "User not found");
  } else {
    const session = await auth.api.getSession({ headers: req.headers });
    if (!session?.user) throw new ApiError(401, "Authentication required");
    user = session.user._id || session.user.id
      ? await userById(session.user._id || session.user.id)
      : await userByEmail(session.user.email);
    if (!user) throw new ApiError(401, "User not found");
  }
  if (user.isBanned) throw new ApiError(403, "This account has been banned");
  req.user = { ...user, _id: String(user._id), id: String(user._id) };
  next();
});

export const optionalAuth = asyncHandler(async (req, res, next) => {
  try {
    const session = await auth.api.getSession({ headers: req.headers }).catch(() => null);
    if (session?.user) {
      const u = await userByEmail(session.user.email);
      if (u && !u.isBanned) req.user = { ...u, _id: String(u._id), id: String(u._id) };
    }
  } catch { req.user = null; }
  next();
});

export const requireRoles = (...roles) => (req, res, next) => {
  if (!req.user) return next(new ApiError(401, "Authentication required"));
  if (!roles.includes(req.user.role)) return next(new ApiError(403, "You do not have permission to perform this action"));
  next();
};
export const requireAdmin = requireRoles("admin");
export const requireApprovedSeller = (req, res, next) => {
  if (!req.user) return next(new ApiError(401, "Authentication required"));
  if (req.user.role !== "seller" || req.user.sellerStatus !== "approved")
    return next(new ApiError(403, "Only approved sellers can perform this action"));
  next();
};
