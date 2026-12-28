import { Router } from "express";
import { ObjectId } from "mongodb";
import { col, requireId, serialize, publicUser, pagination, pageMeta, isId, escapeRegex } from "../../utils/helpers.js";
import { ApiError, asyncHandler, ok } from "../../utils/apiError.js";
import { authenticate, requireAdmin } from "../../middleware/auth.js";

const r = Router();

// NOTE: /me routes must stay above /:id
r.get("/me", authenticate, asyncHandler(async (req, res) => {
  const user = await col("users").findOne({ _id: new ObjectId(req.user.id) });
  ok(res, 200, "Profile retrieved", { data: publicUser(user) });
}));

r.patch("/me", authenticate, asyncHandler(async (req, res) => {
  const allowed = {};
  for (const k of ["name", "phone", "address", "image", "businessName", "businessDescription"])
    if (req.body?.[k] !== undefined) allowed[k] = typeof req.body[k] === "string" ? req.body[k].trim() : req.body[k];
  if (!Object.keys(allowed).length) throw new ApiError(400, "No updatable fields provided");
  allowed.updatedAt = new Date();
  const updated = await col("users").findOneAndUpdate(
    { _id: new ObjectId(req.user.id) }, { $set: allowed }, { returnDocument: "after" });
  ok(res, 200, "Profile updated", { data: publicUser(updated) });
}));

// Wishlist
const listWishlistHandler = asyncHandler(async (req, res) => {
  const user = await col("users").findOne({ _id: new ObjectId(req.user.id) });
  const ids = (user.wishlist || []).filter(isId);
  const docs = ids.length
    ? await col("listings").find({ _id: { $in: ids.map((i) => new ObjectId(i)) }, status: { $in: ["approved", "active"] } }).toArray()
    : [];
  // keep wishlist order, drop unavailable entries visually
  const byId = Object.fromEntries(docs.map((d) => [String(d._id), d]));
  ok(res, 200, "Wishlist retrieved", { data: ids.map((i) => byId[i]).filter(Boolean).map(serialize) });
});
r.get("/me/wishlist", authenticate, listWishlistHandler);

const addWishlistHandler = asyncHandler(async (req, res) => {
  const lid = requireId(req.params.listingId, "Listing");
  const listing = await col("listings").findOne({ _id: lid, status: { $in: ["approved", "active"] } });
  if (!listing) throw new ApiError(404, "Listing not found or unavailable");
  await col("users").updateOne(
    { _id: new ObjectId(req.user.id) },
    { $addToSet: { wishlist: String(lid) }, $set: { updatedAt: new Date() } });
  ok(res, 200, "Added to wishlist", { data: { listingId: String(lid) } });
});
r.post("/me/wishlist/:listingId", authenticate, addWishlistHandler);

const removeWishlistHandler = asyncHandler(async (req, res) => {
  const lid = requireId(req.params.listingId, "Listing");
  await col("users").updateOne(
    { _id: new ObjectId(req.user.id) },
    { $pull: { wishlist: String(lid) }, $set: { updatedAt: new Date() } });
  ok(res, 200, "Removed from wishlist");
});
r.delete("/me/wishlist/:listingId", authenticate, removeWishlistHandler);

// Same wishlist handlers under /api/wishlist (mounted in app.js)
export const wishlistRouter = Router();
wishlistRouter.get("/", authenticate, listWishlistHandler);
wishlistRouter.post("/:listingId", authenticate, addWishlistHandler);
wishlistRouter.delete("/:listingId", authenticate, removeWishlistHandler);

// Admin user management
r.get("/", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  const filter = {};
  if (req.query.search) {
    const rx = new RegExp(escapeRegex(req.query.search), "i");
    filter.$or = [{ name: rx }, { email: rx }];
  }
  if (req.query.role) filter.role = req.query.role;
  if (req.query.sellerStatus) filter.sellerStatus = req.query.sellerStatus;
  const total = await col("users").countDocuments(filter);
  const docs = await col("users").find(filter, { projection: { password: 0 } })
    .sort({ createdAt: -1 }).skip(skip).limit(limit).toArray();
  ok(res, 200, "Users retrieved", { data: docs.map(publicUser), pagination: pageMeta(total, page, limit) });
}));

r.get("/:id", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, "User");
  const user = await col("users").findOne({ _id: id }, { projection: { password: 0 } });
  if (!user) throw new ApiError(404, "User not found");
  ok(res, 200, "User retrieved", { data: publicUser(user) });
}));

r.patch("/:id", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, "User");
  if (String(id) === req.user.id && req.body?.isBanned) throw new ApiError(400, "You cannot ban your own account");
  const allowed = {};
  if (req.body?.isBanned !== undefined) allowed.isBanned = !!req.body.isBanned;
  if (req.body?.role && ["admin", "user", "seller"].includes(req.body.role)) allowed.role = req.body.role;
  if (req.body?.sellerStatus && ["pending", "approved", "rejected"].includes(req.body.sellerStatus)) {
    allowed.sellerStatus = req.body.sellerStatus;
    if (req.body.sellerStatus === "approved") allowed.role = "seller";
  }
  if (!Object.keys(allowed).length) throw new ApiError(400, "No updatable fields provided");
  allowed.updatedAt = new Date();
  const updated = await col("users").findOneAndUpdate({ _id: id }, { $set: allowed }, { returnDocument: "after" });
  if (!updated) throw new ApiError(404, "User not found");
  ok(res, 200, "User updated", { data: publicUser(updated) });
}));

export default r;
