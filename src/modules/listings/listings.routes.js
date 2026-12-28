import { Router } from "express";
import { ObjectId } from "mongodb";
import { col, requireId, serialize, pagination, pageMeta, isId, notify, escapeRegex } from "../../utils/helpers.js";
import { ApiError, asyncHandler, ok } from "../../utils/apiError.js";
import { authenticate, optionalAuth, requireAdmin, requireApprovedSeller } from "../../middleware/auth.js";

const r = Router();
const L = () => col("listings");
const CONDITIONS = ["new", "like-new", "used", "refurbished"];
const PUBLIC = ["approved", "active"];

async function enrich(docs) {
  const catIds = [...new Set(docs.map((d) => String(d.categoryId)))].filter(isId);
  const sellerIds = [...new Set(docs.map((d) => String(d.sellerId)))].filter(isId);
  const [cats, sellers] = await Promise.all([
    col("categories").find({ _id: { $in: catIds.map((i) => new ObjectId(i)) } }).toArray(),
    col("users").find({ _id: { $in: sellerIds.map((i) => new ObjectId(i)) } }, { projection: { name: 1, image: 1, businessName: 1 } }).toArray(),
  ]);
  const catMap = Object.fromEntries(cats.map((c) => [String(c._id), c]));
  const sellerMap = Object.fromEntries(sellers.map((s) => [String(s._id), s]));
  return docs.map((d) => ({
    ...serialize(d),
    category: catMap[String(d.categoryId)] ? { _id: String(d.categoryId), name: catMap[String(d.categoryId)].name, image: catMap[String(d.categoryId)].image } : null,
    seller: sellerMap[String(d.sellerId)] ? { _id: String(d.sellerId), name: sellerMap[String(d.sellerId)].name, image: sellerMap[String(d.sellerId)].image, businessName: sellerMap[String(d.sellerId)].businessName } : null,
  }));
}

function buildFilter(q, base = {}) {
  const f = { ...base };
  if (q.search) {
    const rx = new RegExp(escapeRegex(q.search), "i");
    f.$and = [{ $or: [{ title: rx }, { description: rx }, { location: rx }] }];
  }
  if (q.category || q.categoryId) { const c = q.category || q.categoryId; if (isId(c)) f.categoryId = new ObjectId(c); }
  if (q.condition && CONDITIONS.includes(q.condition)) f.condition = q.condition;
  if (q.location) f.location = new RegExp(escapeRegex(q.location), "i");
  const price = {};
  if (q.minPrice !== undefined && !isNaN(Number(q.minPrice))) price.$gte = Number(q.minPrice);
  if (q.maxPrice !== undefined && !isNaN(Number(q.maxPrice))) price.$lte = Number(q.maxPrice);
  if (Object.keys(price).length) f.price = price;
  if (q.featured === "true") f.isFeatured = true;
  return f;
}
function sortStage(sort) {
  switch (sort) {
    case "price-asc": return { price: 1 };
    case "price-desc": return { price: -1 };
    case "popular": return { views: -1, createdAt: -1 };
    case "oldest": return { createdAt: 1 };
    default: return { createdAt: -1 };
  }
}

r.get("/", optionalAuth, asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  const filter = buildFilter(req.query, { status: { $in: PUBLIC } });
  const total = await L().countDocuments(filter);
  const docs = await L().find(filter).sort(sortStage(req.query.sort)).skip(skip).limit(limit).toArray();
  ok(res, 200, "Listings retrieved", { data: await enrich(docs), pagination: pageMeta(total, page, limit) });
}));

r.get("/featured", asyncHandler(async (req, res) => {
  const docs = await L().find({ status: { $in: PUBLIC }, isFeatured: true }).sort({ createdAt: -1 }).limit(8).toArray();
  ok(res, 200, "Featured listings", { data: await enrich(docs) });
}));

r.get("/mine", authenticate, requireApprovedSeller, asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  const filter = { sellerId: new ObjectId(req.user.id), status: { $ne: "deleted" } };
  if (req.query.status) filter.status = req.query.status;
  const total = await L().countDocuments(filter);
  const docs = await L().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray();
  ok(res, 200, "Your listings", { data: await enrich(docs), pagination: pageMeta(total, page, limit) });
}));

r.post("/", authenticate, requireApprovedSeller, asyncHandler(async (req, res) => {
  const b = req.body || {};
  if (!b.title?.trim()) throw new ApiError(400, "Title is required");
  if (!b.description?.trim()) throw new ApiError(400, "Description is required");
  if (!isId(b.categoryId)) throw new ApiError(400, "A valid category is required");
  const cat = await col("categories").findOne({ _id: new ObjectId(b.categoryId) });
  if (!cat) throw new ApiError(400, "Category not found");
  if (!CONDITIONS.includes(b.condition)) throw new ApiError(400, "Condition must be new, like-new, used or refurbished");
  const price = Number(b.price);
  if (!Number.isFinite(price) || price <= 0) throw new ApiError(400, "A valid positive price is required");
  if (!b.location?.trim()) throw new ApiError(400, "Location is required");
  const images = Array.isArray(b.images) ? b.images.filter((x) => typeof x === "string") : (b.image ? [b.image] : []);
  const doc = {
    title: b.title.trim(), description: b.description.trim(), images,
    price, categoryId: new ObjectId(b.categoryId), condition: b.condition,
    location: b.location.trim(), sellerId: new ObjectId(req.user.id),
    status: "pending", isFeatured: false, views: 0,
    createdAt: new Date(), updatedAt: new Date(),
  };
  const { insertedId } = await L().insertOne(doc);
  const created = await enrich([{ ...doc, _id: insertedId }]);
  ok(res, 201, "Listing submitted for admin approval", { data: created[0] });
}));

r.get("/:id", optionalAuth, asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, "Listing");
  const doc = await L().findOne({ _id: id });
  if (!doc || doc.status === "deleted") throw new ApiError(404, "Listing not found");
  const isOwner = req.user && String(doc.sellerId) === req.user.id;
  const isAdmin = req.user?.role === "admin";
  if (!PUBLIC.includes(doc.status) && doc.status !== "sold" && !isOwner && !isAdmin)
    throw new ApiError(404, "Listing not found");
  if (PUBLIC.includes(doc.status)) await L().updateOne({ _id: id }, { $inc: { views: 1 } });
  const [one] = await enrich([doc]);
  ok(res, 200, "Listing retrieved", { data: { ...one, views: doc.views + (PUBLIC.includes(doc.status) ? 1 : 0) } });
}));

async function loadOwned(req, res) {
  const id = requireId(req.params.id, "Listing");
  const doc = await L().findOne({ _id: id });
  if (!doc || doc.status === "deleted") throw new ApiError(404, "Listing not found");
  if (req.user.role !== "admin" && String(doc.sellerId) !== req.user.id)
    throw new ApiError(403, "You can only manage your own listings");
  return doc;
}

r.patch("/:id", authenticate, asyncHandler(async (req, res) => {
  const doc = await loadOwned(req, res);
  if (doc.status === "sold") throw new ApiError(400, "A sold listing cannot be edited");
  const allowed = {};
  const b = req.body || {};
  if (b.title !== undefined) allowed.title = String(b.title).trim();
  if (b.description !== undefined) allowed.description = String(b.description).trim();
  if (b.location !== undefined) allowed.location = String(b.location).trim();
  if (b.condition !== undefined) {
    if (!CONDITIONS.includes(b.condition)) throw new ApiError(400, "Invalid condition");
    allowed.condition = b.condition;
  }
  if (b.price !== undefined) {
    const p = Number(b.price);
    if (!Number.isFinite(p) || p <= 0) throw new ApiError(400, "Invalid price");
    allowed.price = p;
  }
  if (b.categoryId !== undefined) {
    if (!isId(b.categoryId)) throw new ApiError(400, "Invalid category");
    allowed.categoryId = new ObjectId(b.categoryId);
  }
  if (b.images !== undefined) allowed.images = Array.isArray(b.images) ? b.images.filter((x) => typeof x === "string") : [];
  if (req.user.role === "admin") {
    if (b.isFeatured !== undefined) allowed.isFeatured = !!b.isFeatured;
    if (b.status && ["pending", "approved", "rejected", "sold"].includes(b.status)) allowed.status = b.status;
  }
  if (!Object.keys(allowed).length) throw new ApiError(400, "No updatable fields provided");
  allowed.updatedAt = new Date();
  const updated = await L().findOneAndUpdate({ _id: doc._id }, { $set: allowed }, { returnDocument: "after" });
  const [one] = await enrich([updated]);
  ok(res, 200, "Listing updated", { data: one });
}));

r.delete("/:id", authenticate, asyncHandler(async (req, res) => {
  const doc = await loadOwned(req, res);
  // Soft delete: historical orders keep their snapshot references.
  await L().updateOne({ _id: doc._id }, { $set: { status: "deleted", updatedAt: new Date() } });
  ok(res, 200, "Listing removed");
}));

// Admin management
r.get("/admin/all", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  const filter = buildFilter(req.query, {});
  if (req.query.status) filter.status = req.query.status;
  const total = await L().countDocuments(filter);
  const docs = await L().find(filter).sort(sortStage(req.query.sort)).skip(skip).limit(limit).toArray();
  ok(res, 200, "All listings", { data: await enrich(docs), pagination: pageMeta(total, page, limit) });
}));

r.patch("/:id/moderate", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, "Listing");
  const { action } = req.body || {};
  const doc = await L().findOne({ _id: id });
  if (!doc) throw new ApiError(404, "Listing not found");
  let set = { updatedAt: new Date() };
  if (action === "approve") set.status = "approved";
  else if (action === "reject") set.status = "rejected";
  else if (action === "feature") set.isFeatured = true;
  else if (action === "unfeature") set.isFeatured = false;
  else if (action === "remove") set.status = "deleted";
  else throw new ApiError(400, "Invalid moderation action");
  const updated = await L().findOneAndUpdate({ _id: id }, { $set: set }, { returnDocument: "after" });
  if (["approve", "reject"].includes(action))
    await notify(doc.sellerId, "listing", `Listing ${action === "approve" ? "approved" : "rejected"}`, `"${doc.title}" was ${action}d by an admin.`);
  const [one] = await enrich([updated]);
  ok(res, 200, `Listing ${action}ed`, { data: one });
}));

export default r;
