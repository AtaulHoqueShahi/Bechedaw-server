import { Router } from "express";
import { ObjectId } from "mongodb";
import { col, requireId, serialize, pagination, pageMeta, isId, notify } from "../../utils/helpers.js";
import { ApiError, asyncHandler, ok } from "../../utils/apiError.js";
import { authenticate, requireAdmin, requireApprovedSeller } from "../../middleware/auth.js";
import { createCheckoutSession, syncOrderPayment } from "../payments/payments.service.js";

const r = Router();

async function enrichOrders(docs) {
  const listingIds = [...new Set(docs.map((d) => String(d.listingId)))].filter(isId);
  const userIds = [...new Set([...docs.map((d) => String(d.buyerId)), ...docs.map((d) => String(d.sellerId))])].filter(isId);
  const [listings, users] = await Promise.all([
    col("listings").find({ _id: { $in: listingIds.map((i) => new ObjectId(i)) } }).toArray(),
    col("users").find({ _id: { $in: userIds.map((i) => new ObjectId(i)) } }, { projection: { name: 1, email: 1, image: 1, businessName: 1 } }).toArray(),
  ]);
  const lm = Object.fromEntries(listings.map((l) => [String(l._id), l]));
  const um = Object.fromEntries(users.map((u) => [String(u._id), u]));
  const usr = (id) => { const u = um[String(id)]; return u ? { _id: String(u._id), name: u.name, email: u.email, image: u.image, businessName: u.businessName } : null; };
  return docs.map((d) => ({
    ...serialize(d),
    listing: lm[String(d.listingId)] ? { ...serialize(lm[String(d.listingId)]) } : (d.listingTitle ? { _id: String(d.listingId), title: d.listingTitle, price: d.amount, images: d.listingImage ? [d.listingImage] : [] } : null),
    buyer: usr(d.buyerId), seller: usr(d.sellerId),
  }));
}

export const TRANSITIONS = {
  // from -> { to: [actor] } actor: buyer | seller | admin
  pending: { cancelled: ["buyer", "seller", "admin"] },
  confirmed: { shipped: ["seller", "admin"], cancelled: ["admin"] },
  shipped: { delivered: ["buyer", "admin"] },
  delivered: { refunded: ["admin"] },
  cancelled: {},
  refunded: {},
};

r.post("/", authenticate, asyncHandler(async (req, res) => {
  const { listingId, shippingAddress } = req.body || {};
  const userId = req.user.id;
  if (!isId(listingId)) throw new ApiError(400, "A valid listingId is required");
  if (!shippingAddress || typeof shippingAddress !== "object" || !String(shippingAddress.address || shippingAddress.city || "").trim())
    throw new ApiError(400, "A shipping address is required");
  const listing = await col("listings").findOne({ _id: new ObjectId(listingId) });
  if (!listing || listing.status === "deleted") throw new ApiError(404, "Listing not found");
  if (!["approved", "active"].includes(listing.status)) throw new ApiError(400, "This listing is not available for purchase");
  if (String(listing.sellerId) === userId) throw new ApiError(400, "You cannot buy your own listing");
  // Reuse an existing unpaid order for the same buyer+listing instead of duplicating.
  const existing = await col("orders").findOne({
    listingId: listing._id, buyerId: new ObjectId(userId), paymentStatus: "unpaid", status: "pending",
  });
  let order = existing;
  if (!order) {
    const doc = {
      buyerId: new ObjectId(userId), sellerId: listing.sellerId, listingId: listing._id,
      listingTitle: listing.title, listingImage: listing.images?.[0] || "",
      amount: listing.price, // price from DB only
      status: "pending", paymentStatus: "unpaid",
      shippingAddress, stripeSessionId: null,
      createdAt: new Date(), updatedAt: new Date(),
    };
    const { insertedId } = await col("orders").insertOne(doc);
    order = { ...doc, _id: insertedId };
    await col("payments").insertOne({
      orderId: insertedId, amount: listing.price, method: "stripe",
      status: "pending", gatewayResponse: null, stripeSessionId: null,
      buyerId: new ObjectId(userId), sellerId: listing.sellerId,
      createdAt: new Date(), updatedAt: new Date(),
    });
    await notify(listing.sellerId, "order", "New order attempt", `"${listing.title}" has a pending order awaiting payment.`);
  }
  let url = null; let stripeError = null;
  try { const session = await createCheckoutSession(order); url = session.url; }
  catch (e) { stripeError = e.message; }
  const [enriched] = await enrichOrders([order]);
  ok(res, 201, "Order created", { data: enriched, checkoutUrl: url, stripeError });
}));

const mineOrdersHandler = asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  const filter = { buyerId: new ObjectId(req.user.id) };
  if (req.query.status) filter.status = req.query.status;
  if (req.query.paymentStatus) filter.paymentStatus = req.query.paymentStatus;
  let docs = await col("orders").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray();
  // lazily sync pending payments against Stripe
  docs = await Promise.all(docs.map(async (d) => {
    if (d.paymentStatus !== "paid" && d.stripeSessionId) {
      const { order } = await syncOrderPayment(d, req.user.id).catch(() => ({ order: d }));
      return order || d;
    }
    return d;
  }));
  const total = await col("orders").countDocuments(filter);
  ok(res, 200, "Your orders", { data: await enrichOrders(docs), pagination: pageMeta(total, page, limit) });
});
r.get("/mine", authenticate, mineOrdersHandler);
r.get("/my", authenticate, mineOrdersHandler);

export const sellerOrdersHandler = asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  const filter = { sellerId: new ObjectId(req.user.id) };
  if (req.query.status) filter.status = req.query.status;
  if (req.query.paymentStatus) filter.paymentStatus = req.query.paymentStatus;
  const total = await col("orders").countDocuments(filter);
  const docs = await col("orders").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray();
  ok(res, 200, "Orders received", { data: await enrichOrders(docs), pagination: pageMeta(total, page, limit) });
});
r.get("/seller", authenticate, requireApprovedSeller, sellerOrdersHandler);

const adminOrdersHandler = asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);
  const filter = {};
  if (req.query.status) filter.status = req.query.status;
  if (req.query.paymentStatus) filter.paymentStatus = req.query.paymentStatus;
  if (req.query.search) {
    const rx = new RegExp(String(req.query.search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    filter.$or = [{ _id: isId(req.query.search) ? new ObjectId(req.query.search) : undefined }, { listingTitle: rx }];
    if (!filter.$or[0]._id) filter.$or.shift();
  }
  const total = await col("orders").countDocuments(filter);
  const docs = await col("orders").find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray();
  ok(res, 200, "All orders", { data: await enrichOrders(docs), pagination: pageMeta(total, page, limit) });
});
r.get("/admin/all", authenticate, requireAdmin, adminOrdersHandler);
r.get("/admin", authenticate, requireAdmin, adminOrdersHandler);
r.get("/", authenticate, requireAdmin, adminOrdersHandler);

async function loadOrderFor(req, { sync = false } = {}) {
  const id = requireId(req.params.id, "Order");
  let order = await col("orders").findOne({ _id: id });
  if (!order) throw new ApiError(404, "Order not found");
  const isBuyer = String(order.buyerId) === req.user.id;
  const isSeller = String(order.sellerId) === req.user.id;
  const isAdmin = req.user.role === "admin";
  if (!isBuyer && !isSeller && !isAdmin) throw new ApiError(403, "You do not have access to this order");
  if (sync && order.paymentStatus !== "paid") {
    const r = await syncOrderPayment(order, isBuyer ? req.user.id : null).catch(() => null);
    if (r?.order) order = r.order;
  }
  return { order, isBuyer, isSeller, isAdmin };
}

const getOrderHandler = asyncHandler(async (req, res) => {
  const { order } = await loadOrderFor(req, { sync: true });
  const [enriched] = await enrichOrders([order]);
  const payment = await col("payments").findOne({ orderId: order._id });
  ok(res, 200, "Order retrieved", { data: enriched, payment: payment ? serialize(payment) : null });
});
r.get("/admin/:id", authenticate, getOrderHandler);
r.get("/:id", authenticate, getOrderHandler);

const updateOrderStatusHandler = asyncHandler(async (req, res) => {
  const { order, isBuyer, isSeller, isAdmin } = await loadOrderFor(req);
  const to = req.body?.status;
  const allowed = TRANSITIONS[order.status] || {};
  const actors = allowed[to];
  if (!to || !actors) throw new ApiError(400, `Cannot move order from ${order.status} to ${to || "?"}`);
  const actorOk = (actors.includes("admin") && isAdmin) || (actors.includes("buyer") && isBuyer) || (actors.includes("seller") && isSeller);
  if (!actorOk) throw new ApiError(403, "You cannot perform this status change");
  if (to === "shipped" && order.paymentStatus !== "paid") throw new ApiError(400, "Order must be paid before shipping");
  const updated = await col("orders").findOneAndUpdate(
    { _id: order._id, status: order.status },
    { $set: { status: to, updatedAt: new Date() } }, { returnDocument: "after" });
  if (!updated) throw new ApiError(409, "Order status changed concurrently; refresh and retry");
  if (to === "delivered") await col("listings").updateOne({ _id: order.listingId }, { $set: { status: "sold", updatedAt: new Date() } });
  if (to === "refunded") {
    await col("orders").updateOne({ _id: order._id }, { $set: { paymentStatus: "refunded" } });
    await col("payments").updateOne({ orderId: order._id, status: "paid" }, { $set: { status: "refunded", updatedAt: new Date() } });
    updated.paymentStatus = "refunded"; // keep response consistent with DB state
  }
  const notifyId = isBuyer ? order.sellerId : order.buyerId;
  await notify(notifyId, "order_status", "Order status updated", `Order for "${order.listingTitle}" is now ${to}.`);
  const [enriched] = await enrichOrders([updated]);
  ok(res, 200, "Order status updated", { data: enriched });
});
r.patch("/:id/status", authenticate, updateOrderStatusHandler);

// Convenience action endpoints (same validated transition logic + actor checks)
const withStatus = (status) => (req, res, next) => {
  req.body = { ...(req.body || {}), status };
  return updateOrderStatusHandler(req, res, next);
};
r.patch("/:id/ship", authenticate, withStatus("shipped"));
r.patch("/:id/deliver", authenticate, withStatus("delivered"));
r.patch("/:id/cancel", authenticate, withStatus("cancelled"));
r.patch("/:id/refund", authenticate, withStatus("refunded"));

// Retry checkout for an existing pending order (no duplicate order created)
r.post("/:id/checkout", authenticate, asyncHandler(async (req, res) => {
  const { order, isBuyer } = await loadOrderFor(req);
  if (!isBuyer) throw new ApiError(403, "Only the buyer can retry payment");
  if (order.paymentStatus === "paid") throw new ApiError(409, "This order is already paid");
  if (!["pending"].includes(order.status)) throw new ApiError(400, "This order cannot be paid now");
  const session = await createCheckoutSession(order);
  ok(res, 200, "Checkout session created", { checkoutUrl: session.url, sessionId: session.id });
}));

export default r;
