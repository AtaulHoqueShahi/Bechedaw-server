import { Router } from "express";
import { ObjectId } from "mongodb";
import { col, requireId, serialize, isId } from "../../utils/helpers.js";
import { ApiError, asyncHandler, ok } from "../../utils/apiError.js";
import { authenticate, requireAdmin } from "../../middleware/auth.js";

const r = Router();
const Rv = () => col("reviews");

async function enrich(docs) {
  const userIds = [...new Set(docs.flatMap((d) => [String(d.reviewerId), String(d.sellerId)]))].filter(isId);
  const users = await col("users").find({ _id: { $in: userIds.map((i) => new ObjectId(i)) } }, { projection: { name: 1, image: 1 } }).toArray();
  const um = Object.fromEntries(users.map((u) => [String(u._id), u]));
  return docs.map((d) => ({
    ...serialize(d),
    reviewer: um[String(d.reviewerId)] ? { _id: String(d.reviewerId), name: um[String(d.reviewerId)].name, image: um[String(d.reviewerId)].image } : null,
  }));
}

r.post("/", authenticate, asyncHandler(async (req, res) => {
  const { orderId, rating, comment = "" } = req.body || {};
  if (!isId(orderId)) throw new ApiError(400, "A valid orderId is required");
  const rVal = Number(rating);
  if (!Number.isInteger(rVal) || rVal < 1 || rVal > 5) throw new ApiError(400, "Rating must be between 1 and 5");
  const order = await col("orders").findOne({ _id: new ObjectId(orderId) });
  if (!order) throw new ApiError(404, "Order not found");
  if (String(order.buyerId) !== req.user.id) throw new ApiError(403, "Only the buyer of this order can review it");
  if (order.status !== "delivered") throw new ApiError(400, "You can only review after the order is delivered");
  const exists = await Rv().findOne({ orderId: order._id });
  if (exists) throw new ApiError(409, "This order already has a review");
  const doc = {
    orderId: order._id, reviewerId: new ObjectId(req.user.id), sellerId: order.sellerId,
    listingId: order.listingId, rating: rVal, comment: String(comment).trim(),
    createdAt: new Date(),
  };
  try {
    const { insertedId } = await Rv().insertOne(doc);
    const [one] = await enrich([{ ...doc, _id: insertedId }]);
    ok(res, 201, "Review submitted", { data: one });
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, "This order already has a review");
    throw e;
  }
}));

const myReviewsHandler = asyncHandler(async (req, res) => {
  const docs = await Rv().find({ reviewerId: new ObjectId(req.user.id) }).sort({ createdAt: -1 }).toArray();
  ok(res, 200, "Your reviews", { data: await enrich(docs) });
});
r.get("/mine", authenticate, myReviewsHandler);
r.get("/my", authenticate, myReviewsHandler);

const listReviewsHandler = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.listingId && isId(req.query.listingId)) filter.listingId = new ObjectId(req.query.listingId);
  if (req.query.sellerId && isId(req.query.sellerId)) filter.sellerId = new ObjectId(req.query.sellerId);
  const docs = await Rv().find(filter).sort({ createdAt: -1 }).limit(100).toArray();
  ok(res, 200, "Reviews retrieved", { data: await enrich(docs) });
});
r.get("/", listReviewsHandler);
r.get("/admin", authenticate, requireAdmin, listReviewsHandler);
r.get("/seller/:sellerId", asyncHandler(async (req, res) => {
  if (!isId(req.params.sellerId)) throw new ApiError(400, "Invalid seller id");
  const docs = await Rv().find({ sellerId: new ObjectId(req.params.sellerId) }).sort({ createdAt: -1 }).limit(100).toArray();
  ok(res, 200, "Reviews retrieved", { data: await enrich(docs) });
}));

r.delete("/:id", authenticate, asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, "Review");
  const review = await Rv().findOne({ _id: id });
  if (!review) throw new ApiError(404, "Review not found");
  if (req.user.role !== "admin" && String(review.reviewerId) !== req.user.id)
    throw new ApiError(403, "You can only delete your own reviews");
  await Rv().deleteOne({ _id: id });
  ok(res, 200, "Review deleted");
}));

export default r;
