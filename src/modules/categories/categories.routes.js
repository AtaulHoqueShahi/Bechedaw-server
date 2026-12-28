import { Router } from "express";
import { col, requireId, serialize, escapeRegex } from "../../utils/helpers.js";
import { ApiError, asyncHandler, ok } from "../../utils/apiError.js";
import { authenticate, optionalAuth, requireAdmin } from "../../middleware/auth.js";

const r = Router();
const C = () => col("categories");

r.get("/", optionalAuth, asyncHandler(async (req, res) => {
  const filter = req.query.includeInactive === "true" && req.user?.role === "admin" ? {} : { isActive: { $ne: false } };
  const docs = await C().find(filter).sort({ name: 1 }).toArray();
  // attach listing counts
  const counts = await col("listings").aggregate([
    { $match: { status: { $in: ["approved", "active"] } } },
    { $group: { _id: "$categoryId", count: { $sum: 1 } } },
  ]).toArray();
  const map = Object.fromEntries(counts.map((c) => [String(c._id), c.count]));
  ok(res, 200, "Categories retrieved", { data: docs.map((d) => ({ ...serialize(d), listingCount: map[String(d._id)] || 0 })) });
}));

r.post("/", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const { name, description = "", image = "", isActive = true } = req.body || {};
  if (!name?.trim()) throw new ApiError(400, "Category name is required");
  const exists = await C().findOne({ name: { $regex: `^${escapeRegex(name.trim())}$`, $options: "i" } });
  if (exists) throw new ApiError(409, "A category with this name already exists");
  const doc = { name: name.trim(), description, image, isActive: isActive !== false, createdAt: new Date(), updatedAt: new Date() };
  const { insertedId } = await C().insertOne(doc);
  ok(res, 201, "Category created", { data: serialize({ ...doc, _id: insertedId }) });
}));

r.patch("/:id", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, "Category");
  const allowed = {};
  for (const k of ["name", "description", "image", "isActive"]) if (req.body?.[k] !== undefined) allowed[k] = req.body[k];
  if (!Object.keys(allowed).length) throw new ApiError(400, "No updatable fields provided");
  if (allowed.name !== undefined) {
    allowed.name = String(allowed.name).trim();
    if (!allowed.name) throw new ApiError(400, "Category name cannot be empty");
    const dup = await C().findOne({ _id: { $ne: id }, name: { $regex: `^${escapeRegex(allowed.name)}$`, $options: "i" } });
    if (dup) throw new ApiError(409, "A category with this name already exists");
  }
  allowed.updatedAt = new Date();
  const updated = await C().findOneAndUpdate({ _id: id }, { $set: allowed }, { returnDocument: "after" });
  if (!updated) throw new ApiError(404, "Category not found");
  ok(res, 200, "Category updated", { data: serialize(updated) });
}));

r.delete("/:id", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, "Category");
  const inUse = await col("listings").countDocuments({ categoryId: id, status: { $ne: "deleted" } });
  if (inUse > 0) throw new ApiError(409, `Cannot delete: ${inUse} listing(s) still use this category. Deactivate it instead.`);
  const { deletedCount } = await C().deleteOne({ _id: id });
  if (!deletedCount) throw new ApiError(404, "Category not found");
  ok(res, 200, "Category deleted");
}));
export default r;
