import { ObjectId } from "mongodb";
import { ApiError } from "./apiError.js";
import { getDB } from "../config/db.js";

export const isId = (id) => typeof id === "string" && ObjectId.isValid(id);
export const oid = (id) => new ObjectId(id);
export function requireId(id, label = "Resource") {
  if (!isId(id)) throw new ApiError(400, `Invalid ${label.toLowerCase()} id`);
  return new ObjectId(id);
}
export const col = (name) => getDB().collection(name);
export const publicUser = (u) => {
  if (!u) return null;
  const { password, ...rest } = u;
  return { ...rest, _id: String(u._id), id: String(u._id) };
};
export const serialize = (doc) => {
  if (!doc) return doc;
  const out = { ...doc, _id: String(doc._id), id: String(doc._id) };
  for (const k of ["categoryId", "sellerId", "buyerId", "listingId", "orderId", "userId", "reviewerId", "reviewedBy"]) {
    if (out[k]) out[k] = String(out[k]);
  }
  return out;
};
export function pagination(query) {
  const page = Math.max(1, parseInt(query.page || "1", 10) || 1);
  const limit = Math.min(60, Math.max(1, parseInt(query.limit || "12", 10) || 12));
  return { page, limit, skip: (page - 1) * limit };
}
export const pageMeta = (total, page, limit) => ({
  page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)),
});
export async function notify(userId, type, title, message) {
  if (!isId(String(userId))) return;
  try {
    await col("notifications").insertOne({
      userId: new ObjectId(String(userId)), type, title, message,
      isRead: false, createdAt: new Date(),
    });
  } catch { /* notifications must never break the main flow */ }
}
export function escapeRegex(s = "") {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
