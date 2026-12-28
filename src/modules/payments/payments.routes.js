import { Router } from "express";
import { ObjectId } from "mongodb";
import { col, requireId, serialize, isId } from "../../utils/helpers.js";
import { ApiError, asyncHandler, ok } from "../../utils/apiError.js";
import { authenticate, requireAdmin } from "../../middleware/auth.js";
import { verifyCheckoutSession, syncOrderPayment, createCheckoutSession } from "./payments.service.js";
import { rateLimit } from "../../middleware/rateLimit.js";

const r = Router();

/**
 * POST /api/payments/verify { sessionId }
 * Called by the frontend success page after returning from Stripe.
 * The order is only marked paid after Stripe server-side verification.
 */
r.post("/verify", authenticate, rateLimit(20), asyncHandler(async (req, res) => {
  const sessionId = req.body?.sessionId || req.body?.session_id || req.query.session_id;
  if (!sessionId) throw new ApiError(400, "session_id is required");
  const { order, payment, alreadyProcessed } = await verifyCheckoutSession(sessionId, req.user.id);
  ok(res, 200, alreadyProcessed ? "Payment already verified" : "Payment verified successfully", {
    data: { order: serialize(order), payment: payment ? serialize(payment) : null, alreadyProcessed },
  });
}));

/** GET /api/payments/status/:orderId — safe to poll; syncs with Stripe. */
r.get("/status/:orderId", authenticate, asyncHandler(async (req, res) => {
  const id = requireId(req.params.orderId, "Order");
  let order = await col("orders").findOne({ _id: id });
  if (!order) throw new ApiError(404, "Order not found");
  if (String(order.buyerId) !== req.user.id && req.user.role !== "admin")
    throw new ApiError(403, "You do not have access to this payment");
  if (order.paymentStatus !== "paid") {
    const synced = await syncOrderPayment(order, String(order.buyerId)).catch(() => null);
    if (synced?.order) order = synced.order;
  }
  const payment = await col("payments").findOne({ orderId: order._id });
  ok(res, 200, "Payment status", { data: { order: serialize(order), payment: payment ? serialize(payment) : null } });
}));

/** POST /api/payments/checkout { listingId, shippingAddress } — alias of order creation + checkout. */
r.post("/checkout", authenticate, asyncHandler(async (req, res) => {
  // Delegate to the same logic shape: create order server-side, then session.
  const { listingId, shippingAddress } = req.body || {};
  if (!isId(listingId)) throw new ApiError(400, "A valid listingId is required");
  if (!shippingAddress?.address && !shippingAddress?.city) throw new ApiError(400, "A shipping address is required");
  const listing = await col("listings").findOne({ _id: new ObjectId(listingId) });
  if (!listing || !["approved", "active"].includes(listing.status)) throw new ApiError(400, "Listing is not available for purchase");
  if (String(listing.sellerId) === req.user.id) throw new ApiError(400, "You cannot buy your own listing");
  let order = await col("orders").findOne({ buyerId: new ObjectId(req.user.id), listingId: listing._id, paymentStatus: "unpaid", status: "pending" });
  if (!order) {
    const doc = {
      buyerId: new ObjectId(req.user.id), sellerId: listing.sellerId, listingId: listing._id,
      listingTitle: listing.title, listingImage: listing.images?.[0] || "", amount: listing.price,
      status: "pending", paymentStatus: "unpaid", shippingAddress, stripeSessionId: null,
      createdAt: new Date(), updatedAt: new Date(),
    };
    const { insertedId } = await col("orders").insertOne(doc);
    order = { ...doc, _id: insertedId };
    await col("payments").insertOne({
      orderId: insertedId, transactionId: null, amount: listing.price, method: "stripe",
      status: "pending", gatewayResponse: null, stripeSessionId: null,
      buyerId: new ObjectId(req.user.id), sellerId: listing.sellerId, createdAt: new Date(), updatedAt: new Date(),
    });
  }
  const session = await createCheckoutSession(order);
  ok(res, 200, "Checkout session created", { checkoutUrl: session.url, sessionId: session.id, order: serialize(order) });
}));

/** Admin: list transactions. */
r.get("/", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const docs = await col("payments").find({}).sort({ createdAt: -1 }).limit(200).toArray();
  const userIds = [...new Set(docs.flatMap((d) => [String(d.buyerId || ""), String(d.sellerId || "")]))].filter(isId);
  const users = await col("users").find({ _id: { $in: userIds.map((i) => new ObjectId(i)) } }, { projection: { name: 1, email: 1 } }).toArray();
  const um = Object.fromEntries(users.map((u) => [String(u._id), u]));
  ok(res, 200, "Payments retrieved", {
    data: docs.map((d) => ({
      ...serialize(d),
      buyer: um[String(d.buyerId)] ? { _id: String(d.buyerId), name: um[String(d.buyerId)].name, email: um[String(d.buyerId)].email } : null,
      seller: um[String(d.sellerId)] ? { _id: String(d.sellerId), name: um[String(d.sellerId)].name, email: um[String(d.sellerId)].email } : null,
    })),
  });
}));

export default r;
