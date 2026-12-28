
import { Router } from "express";
import { ObjectId } from "mongodb";
import {
  col,
  requireId,
  serialize,
  isId,
} from "../../utils/helpers.js";
import {
  ApiError,
  asyncHandler,
  ok,
} from "../../utils/apiError.js";
import {
  authenticate,
  requireAdmin,
} from "../../middleware/auth.js";
import {
  createSslCommerzSession,
  validateSslCommerzTransaction,
  markSslCommerzPaymentFailed,
} from "./payments.service.js";
import { rateLimit } from "../../middleware/rateLimit.js";

const r = Router();

const getFrontendUrl = () => {
  return (
    process.env.FRONTEND_URL ||
    process.env.NEXT_PUBLIC_FRONTEND_URL ||
    "http://localhost:3000"
  ).replace(/\/+$/, "");
};

const redirectFrontend = (res, page, params = {}) => {
  const url = new URL(`${getFrontendUrl()}${page}`);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  return res.redirect(303, url.toString());
};

const getTransactionId = (req) => {
  return (
    req.body?.tran_id ||
    req.body?.transactionId ||
    req.query?.tran_id ||
    req.query?.transactionId ||
    null
  );
};

const getValidationId = (req) => {
  return (
    req.body?.val_id ||
    req.body?.valId ||
    req.query?.val_id ||
    req.query?.valId ||
    null
  );
};

const findPaymentByTransaction = async (transactionId) => {
  if (!transactionId) return null;

  return col("payments").findOne({ transactionId });
};

const getOrderIdFromPayment = (payment) => {
  if (!payment?.orderId) return null;
  return String(payment.orderId);
};

/**
 * SSLCOMMERZ SUCCESS CALLBACK
 * POST /api/payments/success
 *
 * The transaction is verified server-side using the Validation API.
 */
const successCallback = asyncHandler(async (req, res) => {
  const transactionId = getTransactionId(req);
  const validationId = getValidationId(req);

  if (!transactionId || !validationId) {
    return redirectFrontend(res, "/payment/cancelled", {
      status: "pending",
      message: "Payment verification is pending",
    });
  }

  const existingPayment = await findPaymentByTransaction(transactionId);
  const orderId = getOrderIdFromPayment(existingPayment);

  try {
    const result = await validateSslCommerzTransaction({
      tranId: transactionId,
      valId: validationId,
    });

    const verifiedOrderId =
      result?.order?._id ||
      result?.orderId ||
      orderId;

    return redirectFrontend(res, "/payment/success", {
      orderId: verifiedOrderId ? String(verifiedOrderId) : undefined,
      review: result?.riskHold ? "1" : undefined,
    });
  } catch (error) {
    console.error(
      "SSLCOMMERZ success callback verification error:",
      error.message
    );

    // IPN can independently retry server-side verification.
    return redirectFrontend(res, "/payment/success", {
      orderId,
      pending: "1",
    });
  }
});

r.post("/success", successCallback);
r.get("/success", successCallback);

/**
 * SSLCOMMERZ FAIL CALLBACK
 * POST /api/payments/fail
 */
const failCallback = asyncHandler(async (req, res) => {
  const transactionId = getTransactionId(req);
  const payment = await findPaymentByTransaction(transactionId);
  const orderId = getOrderIdFromPayment(payment);

  if (transactionId) {
    await markSslCommerzPaymentFailed(
      transactionId,
      "FAILED"
    );
  }

  return redirectFrontend(res, "/payment/cancelled", {
    orderId,
    status: "failed",
  });
});

r.post("/fail", failCallback);
r.get("/fail", failCallback);

/**
 * SSLCOMMERZ CANCEL CALLBACK
 * POST /api/payments/cancel
 */
const cancelCallback = asyncHandler(async (req, res) => {
  const transactionId = getTransactionId(req);
  const payment = await findPaymentByTransaction(transactionId);
  const orderId = getOrderIdFromPayment(payment);

  if (transactionId) {
    await markSslCommerzPaymentFailed(
      transactionId,
      "CANCELLED"
    );
  }

  return redirectFrontend(res, "/payment/cancelled", {
    orderId,
    status: "cancelled",
  });
});

r.post("/cancel", cancelCallback);
r.get("/cancel", cancelCallback);

/**
 * SSLCOMMERZ IPN
 * POST /api/payments/ipn
 *
 * Server-to-server notification.
 * Always validate using the official Validation API.
 */
r.post(
  "/ipn",
  asyncHandler(async (req, res) => {
    const transactionId = getTransactionId(req);
    const validationId = getValidationId(req);

    if (!transactionId || !validationId) {
      return res.status(400).send("Missing transaction information");
    }

    await validateSslCommerzTransaction({
      tranId: transactionId,
      valId: validationId,
    });

    return res.status(200).send("IPN received and validated");
  })
);

/**
 * POST /api/payments/verify
 * Authenticated order payment status lookup.
 *
 * This endpoint does not trust frontend payment claims.
 */
r.post(
  "/verify",
  authenticate,
  rateLimit(20),
  asyncHandler(async (req, res) => {
    const orderIdValue =
      req.body?.orderId ||
      req.body?.order_id;

    if (!isId(orderIdValue)) {
      throw new ApiError(400, "A valid orderId is required");
    }

    const orderId = requireId(orderIdValue, "Order");

    const order = await col("orders").findOne({
      _id: orderId,
    });

    if (!order) {
      throw new ApiError(404, "Order not found");
    }

    if (
      String(order.buyerId) !== req.user.id &&
      req.user.role !== "admin"
    ) {
      throw new ApiError(
        403,
        "You do not have access to this payment"
      );
    }

    const payment = await col("payments").findOne({
      orderId: order._id,
    });

    ok(
      res,
      200,
      order.paymentStatus === "paid"
        ? "Payment already verified"
        : "Payment status retrieved",
      {
        data: {
          order: serialize(order),
          payment: payment ? serialize(payment) : null,
          alreadyProcessed: order.paymentStatus === "paid",
        },
      }
    );
  })
);

/**
 * GET /api/payments/status/:orderId
 * Safe endpoint for frontend payment status polling.
 */
r.get(
  "/status/:orderId",
  authenticate,
  asyncHandler(async (req, res) => {
    const id = requireId(req.params.orderId, "Order");

    const order = await col("orders").findOne({
      _id: id,
    });

    if (!order) {
      throw new ApiError(404, "Order not found");
    }

    if (
      String(order.buyerId) !== req.user.id &&
      req.user.role !== "admin"
    ) {
      throw new ApiError(
        403,
        "You do not have access to this payment"
      );
    }

    const payment = await col("payments").findOne({
      orderId: order._id,
    });

    ok(res, 200, "Payment status", {
      data: {
        order: serialize(order),
        payment: payment ? serialize(payment) : null,
      },
    });
  })
);

/**
 * POST /api/payments/checkout
 * Alias for creating an order and starting checkout.
 */
r.post(
  "/checkout",
  authenticate,
  rateLimit(10),
  asyncHandler(async (req, res) => {
    const { listingId, shippingAddress } = req.body || {};

    if (!isId(listingId)) {
      throw new ApiError(400, "A valid listingId is required");
    }

    if (
      !shippingAddress?.address ||
      !shippingAddress?.city ||
      !shippingAddress?.postcode
    ) {
      throw new ApiError(
        400,
        "Shipping address, city and postcode are required"
      );
    }

    const listing = await col("listings").findOne({
      _id: new ObjectId(listingId),
    });

    if (
      !listing ||
      !["approved", "active"].includes(listing.status)
    ) {
      throw new ApiError(
        400,
        "Listing is not available for purchase"
      );
    }

    if (String(listing.sellerId) === req.user.id) {
      throw new ApiError(
        400,
        "You cannot buy your own listing"
      );
    }

    let order = await col("orders").findOne({
      buyerId: new ObjectId(req.user.id),
      listingId: listing._id,
      paymentStatus: "unpaid",
      status: "pending",
    });

    if (!order) {
      const now = new Date();

      const doc = {
        buyerId: new ObjectId(req.user.id),
        sellerId: listing.sellerId,
        listingId: listing._id,
        listingTitle: listing.title,
        listingImage: listing.images?.[0] || "",
        amount: listing.price,
        status: "pending",
        paymentStatus: "unpaid",
        shippingAddress,
        createdAt: now,
        updatedAt: now,
      };

      const { insertedId } = await col("orders").insertOne(doc);

      order = {
        ...doc,
        _id: insertedId,
      };

      await col("payments").insertOne({
        orderId: insertedId,
        amount: listing.price,
        currency: "BDT",
        method: "sslcommerz",
        status: "pending",
        transactionId: null,
        gatewayResponse: null,
        buyerId: new ObjectId(req.user.id),
        sellerId: listing.sellerId,
        createdAt: now,
        updatedAt: now,
      });
    }

    let payment = await col("payments").findOne({
      orderId: order._id,
    });

    if (!payment) {
      const now = new Date();

      await col("payments").insertOne({
        orderId: order._id,
        amount: order.amount,
        currency: "BDT",
        method: "sslcommerz",
        status: "pending",
        transactionId: null,
        gatewayResponse: null,
        buyerId: order.buyerId,
        sellerId: order.sellerId,
        createdAt: now,
        updatedAt: now,
      });
    }

    const session = await createSslCommerzSession(order);

    ok(res, 200, "SSLCOMMERZ checkout session created", {
      checkoutUrl: session.url,
      transactionId: session.transactionId,
      order: serialize(order),
    });
  })
);

/**
 * Admin: list payment transactions.
 */
r.get(
  "/",
  authenticate,
  requireAdmin,
  asyncHandler(async (req, res) => {
    const docs = await col("payments")
      .find({})
      .sort({ createdAt: -1 })
      .limit(200)
      .toArray();

    const userIds = [
      ...new Set(
        docs.flatMap((doc) => [
          String(doc.buyerId || ""),
          String(doc.sellerId || ""),
        ])
      ),
    ].filter(isId);

    const users = await col("users")
      .find(
        {
          _id: {
            $in: userIds.map((id) => new ObjectId(id)),
          },
        },
        {
          projection: {
            name: 1,
            email: 1,
          },
        }
      )
      .toArray();

    const userMap = Object.fromEntries(
      users.map((user) => [String(user._id), user])
    );

    ok(res, 200, "Payments retrieved", {
      data: docs.map((doc) => ({
        ...serialize(doc),

        buyer: userMap[String(doc.buyerId)]
          ? {
              _id: String(doc.buyerId),
              name: userMap[String(doc.buyerId)].name,
              email: userMap[String(doc.buyerId)].email,
            }
          : null,

        seller: userMap[String(doc.sellerId)]
          ? {
              _id: String(doc.sellerId),
              name: userMap[String(doc.sellerId)].name,
              email: userMap[String(doc.sellerId)].email,
            }
          : null,
      })),
    });
  })
);

export default r;
