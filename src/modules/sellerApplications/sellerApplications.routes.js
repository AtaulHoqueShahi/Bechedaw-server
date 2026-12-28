import { Router } from "express";
import { ObjectId } from "mongodb";
import { col, requireId, serialize, notify, pagination, pageMeta } from "../../utils/helpers.js";
import { ApiError, asyncHandler, ok } from "../../utils/apiError.js";
import { authenticate, requireAdmin } from "../../middleware/auth.js";

const r = Router();
const A = () => col("sellerApplications");

r.post("/", authenticate, asyncHandler(async (req, res) => {
  const { businessName, businessDescription, nidOrDocument } = req.body || {};
  if (!businessName?.trim()) throw new ApiError(400, "Business name is required");
  if (!businessDescription?.trim()) throw new ApiError(400, "Business description is required");
  if (!nidOrDocument?.trim()) throw new ApiError(400, "NID/document is required");
  if (req.user.role === "admin") throw new ApiError(400, "Admins cannot apply to become sellers");
  if (req.user.role === "seller" && req.user.sellerStatus === "approved")
    throw new ApiError(409, "You are already an approved seller");
  const pending = await A().findOne({ userId: new ObjectId(req.user.id), status: "pending" });
  if (pending) throw new ApiError(409, "You already have a pending seller application");
  const doc = {
    userId: new ObjectId(req.user.id), businessName: businessName.trim(),
    businessDescription: businessDescription.trim(), nidOrDocument: nidOrDocument.trim(),
    status: "pending", reviewedBy: null, reviewedAt: null,
    createdAt: new Date(), updatedAt: new Date(),
  };
  const { insertedId } = await A().insertOne(doc);
  ok(res, 201, "Seller application submitted", { data: serialize({ ...doc, _id: insertedId }) });
}));

r.get("/mine", authenticate, asyncHandler(async (req, res) => {
  const docs = await A().find({ userId: new ObjectId(req.user.id) }).sort({ createdAt: -1 }).toArray();
  ok(res, 200, "Your seller applications", { data: docs.map(serialize) });
}));

r.get("/", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  const total = await A().countDocuments(filter);
  const docs = await A().find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray();
  const userIds = docs.map((d) => d.userId);
  const users = await col("users").find({ _id: { $in: userIds } }, { projection: { name: 1, email: 1, image: 1, role: 1, sellerStatus: 1 } }).toArray();
  const map = Object.fromEntries(users.map((u) => [String(u._id), u]));
  ok(res, 200, "Seller applications", {
    data: docs.map((d) => ({ ...serialize(d), user: map[String(d.userId)] ? { ...map[String(d.userId)], _id: String(map[String(d.userId)]._id) } : null })),
    pagination: pageMeta(total, page, limit),
  });
}));

r.patch("/:id", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, "Application");
  const status = req.body?.status;
  if (!["approved", "rejected"].includes(status)) throw new ApiError(400, "Status must be approved or rejected");
  const app = await A().findOne({ _id: id });
  if (!app) throw new ApiError(404, "Application not found");
  if (app.status !== "pending") throw new ApiError(409, "This application has already been reviewed");
  const updated = await A().findOneAndUpdate(
    { _id: id, status: "pending" },
    { $set: { status, reviewedBy: new ObjectId(req.user.id), reviewedAt: new Date(), updatedAt: new Date() } },
    { returnDocument: "after" });
  if (!updated) throw new ApiError(409, "Application was already processed");
  if (status === "approved") {
    await col("users").updateOne({ _id: app.userId }, { $set: {
      role: "seller", sellerStatus: "approved",
      businessName: app.businessName, businessDescription: app.businessDescription, updatedAt: new Date(),
    } });
  } else {
    await col("users").updateOne({ _id: app.userId }, { $set: { sellerStatus: "rejected", updatedAt: new Date() } });
  }
  await notify(app.userId, "seller_application",
    status === "approved" ? "Seller application approved" : "Seller application rejected",
    status === "approved" ? "Congratulations! You can now list products on Bechedaw." : "Your seller application was rejected. You can apply again with more details.");
  ok(res, 200, `Application ${status}`, { data: serialize(updated) });
}));

export default r;
