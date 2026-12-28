import Stripe from "stripe";
import { col, notify } from "../../utils/helpers.js";
import { ApiError } from "../../utils/apiError.js";

let stripeClient;
export function getStripe() {
  if (!process.env.STRIPE_SECRET_KEY) return null;
  if (!stripeClient) stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripeClient;
}
export const currency = () => (process.env.STRIPE_CURRENCY || "bdt").toLowerCase();
const FRONTEND = () => (process.env.FRONTEND_URL || "http://localhost:3000").split(",")[0].trim();

/**
 * Creates (or reuses) a Stripe Checkout Session for an order.
 * Amount always comes from the database order, never the client.
 */
export async function createCheckoutSession(order) {
  const stripe = getStripe();
  if (!stripe) throw new ApiError(503, "Stripe is not configured on the server (STRIPE_SECRET_KEY missing)");
  const listing = await col("listings").findOne({ _id: order.listingId });
  const buyer = await col("users").findOne({ _id: order.buyerId });
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    allowed_payment_method_types: ["card"],
    customer_email: buyer?.email || undefined,
    client_reference_id: String(order._id),
    line_items: [{
      quantity: 1,
      price_data: {
        currency: currency(),
        unit_amount: Math.round(Number(order.amount) * 100),
        product_data: { name: listing?.title || order.listingTitle || "Bechedaw purchase" },
      },
    }],
    metadata: {
      orderId: String(order._id),
      listingId: String(order.listingId),
      buyerId: String(order.buyerId),
      sellerId: String(order.sellerId),
      buyerEmail: buyer?.email || "",
      productTitle: listing?.title || order.listingTitle || "",
      amount: String(order.amount),
      currency: currency(),
    },
    success_url: `${FRONTEND()}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${FRONTEND()}/payment/cancelled?orderId=${order._id}`,
  });
  await col("payments").updateOne(
    { orderId: order._id, status: { $ne: "paid" } },
    { $set: { stripeSessionId: session.id, gatewayResponse: { sessionId: session.id, status: session.status }, updatedAt: new Date() } });
  await col("orders").updateOne({ _id: order._id }, { $set: { stripeSessionId: session.id, updatedAt: new Date() } });
  return session;
}

/**
 * Verifies a Checkout Session directly with Stripe (no webhooks).
 * Idempotent: a second call for an already-paid order is a no-op success.
 * Returns { order, payment, alreadyProcessed }.
 */
export async function verifyCheckoutSession(sessionId, requestingUserId) {
  const stripe = getStripe();
  if (!stripe) throw new ApiError(503, "Stripe is not configured on the server (STRIPE_SECRET_KEY missing)");
  if (!sessionId || typeof sessionId !== "string") throw new ApiError(400, "session_id is required");
  let session;
  try { session = await stripe.checkout.sessions.retrieve(sessionId); }
  catch { throw new ApiError(400, "Invalid Stripe Checkout Session"); }

  const orderId = session.metadata?.orderId || session.client_reference_id;
  if (!orderId) throw new ApiError(400, "Checkout Session is missing its order reference");
  const { ObjectId } = await import("mongodb");
  const order = await col("orders").findOne({ _id: new ObjectId(orderId) });
  if (!order) throw new ApiError(404, "Order not found for this payment session");
  if (requestingUserId && String(order.buyerId) !== String(requestingUserId))
    throw new ApiError(403, "This payment does not belong to your account");

  const existing = await col("payments").findOne({ orderId: order._id, status: "paid" });
  if (existing) return { order, payment: existing, alreadyProcessed: true };

  if (session.payment_status !== "paid") {
    // Not actually paid (cancelled/incomplete/expired): do NOT mark paid or failed.
    await col("payments").updateOne({ orderId: order._id, status: "pending" },
      { $set: { gatewayResponse: { sessionId: session.id, paymentStatus: session.payment_status, status: session.status }, updatedAt: new Date() } });
    throw new ApiError(402, `Payment is not completed (status: ${session.payment_status || session.status})`);
  }
  const expected = Math.round(Number(order.amount) * 100);
  if (session.amount_total !== expected)
    throw new ApiError(400, "Paid amount does not match the order amount");
  if ((session.currency || "").toLowerCase() !== currency())
    throw new ApiError(400, "Paid currency does not match the order currency");

  const transactionId = session.payment_intent ? String(session.payment_intent) : session.id;
  // Atomic claim: only the first writer transitions pending -> paid.
  const claimed = await col("payments").findOneAndUpdate(
    { orderId: order._id, status: { $ne: "paid" } },
    { $set: {
        status: "paid", transactionId, method: "stripe",
        gatewayResponse: { sessionId: session.id, paymentIntent: transactionId, amountTotal: session.amount_total, currency: session.currency },
        updatedAt: new Date(),
    } },
    { returnDocument: "after" });
  if (!claimed) {
    const p = await col("payments").findOne({ orderId: order._id, status: "paid" });
    return { order, payment: p, alreadyProcessed: true };
  }
  await col("orders").updateOne({ _id: order._id, paymentStatus: { $ne: "paid" } },
    { $set: { paymentStatus: "paid", status: "confirmed", updatedAt: new Date() } });
  await notify(order.sellerId, "payment", "Payment received", `Payment for "${order.listingTitle || "your listing"}" was verified. Please ship the item.`);
  await notify(order.buyerId, "payment", "Payment successful", `Your payment for "${order.listingTitle || "your purchase"}" is confirmed.`);
  const fresh = await col("orders").findOne({ _id: order._id });
  return { order: fresh, payment: claimed, alreadyProcessed: false };
}

/** Re-checks a pending order's Stripe session and syncs if actually paid. */
export async function syncOrderPayment(order, requestingUserId) {
  const stripe = getStripe();
  if (!stripe || order.paymentStatus === "paid" || !order.stripeSessionId) return { order, synced: false };
  try {
    const { alreadyProcessed } = await verifyCheckoutSession(order.stripeSessionId, requestingUserId);
    const fresh = await col("orders").findOne({ _id: order._id });
    return { order: fresh, synced: true, alreadyProcessed };
  } catch { return { order, synced: false }; }
}
