
import { Router } from "express";
import { ObjectId } from "mongodb";

import {
  col,
  requireId,
  serialize,
  pagination,
  pageMeta,
  isId,
  notify,
} from "../../utils/helpers.js";

import {
  ApiError,
  asyncHandler,
  ok,
} from "../../utils/apiError.js";

import {
  authenticate,
  requireAdmin,
  requireApprovedSeller,
} from "../../middleware/auth.js";

import {
  createSslCommerzSession,
} from "../payments/payments.service.js";

const r = Router();

/**
 * Enrich orders with listing, buyer and seller details.
 */
async function enrichOrders(docs) {
  if (!docs.length) return [];

  const listingIds = [
    ...new Set(docs.map((d) => String(d.listingId))),
  ].filter(isId);

  const userIds = [
    ...new Set([
      ...docs.map((d) => String(d.buyerId)),
      ...docs.map((d) => String(d.sellerId)),
    ]),
  ].filter(isId);

  const [listings, users] = await Promise.all([
    col("listings")
      .find({
        _id: {
          $in: listingIds.map((id) => new ObjectId(id)),
        },
      })
      .toArray(),

    col("users")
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
            image: 1,
            businessName: 1,
          },
        }
      )
      .toArray(),
  ]);

  const listingMap = Object.fromEntries(
    listings.map((listing) => [
      String(listing._id),
      listing,
    ])
  );

  const userMap = Object.fromEntries(
    users.map((user) => [
      String(user._id),
      user,
    ])
  );

  const getUser = (id) => {
    const user = userMap[String(id)];

    return user
      ? {
          _id: String(user._id),
          name: user.name,
          email: user.email,
          image: user.image,
          businessName: user.businessName,
        }
      : null;
  };

  return docs.map((doc) => ({
    ...serialize(doc),

    listing: listingMap[String(doc.listingId)]
      ? serialize(listingMap[String(doc.listingId)])
      : doc.listingTitle
        ? {
            _id: String(doc.listingId),
            title: doc.listingTitle,
            price: doc.amount,
            images: doc.listingImage
              ? [doc.listingImage]
              : [],
          }
        : null,

    buyer: getUser(doc.buyerId),
    seller: getUser(doc.sellerId),
  }));
}

/**
 * Order status transitions.
 */
export const TRANSITIONS = {
  pending: {
    cancelled: ["buyer", "seller", "admin"],
  },

  confirmed: {
    shipped: ["seller", "admin"],
    cancelled: ["admin"],
  },

  shipped: {
    delivered: ["buyer", "admin"],
  },

  delivered: {
    refunded: ["admin"],
  },

  cancelled: {},
  refunded: {},
};

/**
 * Ensure one payment record exists for an order.
 */
async function ensurePaymentRecord(order) {
  let payment = await col("payments").findOne({
    orderId: order._id,
  });

  if (payment?.status === "paid") {
    throw new ApiError(
      409,
      "This order is already paid"
    );
  }

  const now = new Date();

  if (!payment) {
    const doc = {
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
    };

    const { insertedId } = await col("payments").insertOne(doc);

    payment = {
      ...doc,
      _id: insertedId,
    };
  } else {
    await col("payments").updateOne(
      {
        _id: payment._id,
        status: { $ne: "paid" },
      },
      {
        $set: {
          amount: order.amount,
          currency: "BDT",
          method: "sslcommerz",
          updatedAt: now,
        },
      }
    );
  }

  return payment;
}

/**
 * POST /api/orders
 *
 * Create or reuse an order and start SSLCOMMERZ checkout.
 */
r.post(
  "/",
  authenticate,
  asyncHandler(async (req, res) => {
    const { listingId, shippingAddress } = req.body || {};
    const userId = req.user.id;

    if (!isId(listingId)) {
      throw new ApiError(
        400,
        "A valid listingId is required"
      );
    }

    if (
      !shippingAddress ||
      typeof shippingAddress !== "object"
    ) {
      throw new ApiError(
        400,
        "A shipping address is required"
      );
    }

    const address = String(
      shippingAddress.address || ""
    ).trim();

    const city = String(
      shippingAddress.city || ""
    ).trim();

    const postcode = String(
      shippingAddress.postcode || ""
    ).trim();

    if (!address || !city || !postcode) {
      throw new ApiError(
        400,
        "Address, city and postcode are required"
      );
    }

    const listing = await col("listings").findOne({
      _id: new ObjectId(listingId),
    });

    if (!listing || listing.status === "deleted") {
      throw new ApiError(404, "Listing not found");
    }

    if (!["approved", "active"].includes(listing.status)) {
      throw new ApiError(
        400,
        "This listing is not available for purchase"
      );
    }

    if (String(listing.sellerId) === userId) {
      throw new ApiError(
        400,
        "You cannot buy your own listing"
      );
    }

    const amount = Number(listing.price);

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new ApiError(
        400,
        "This listing has an invalid price"
      );
    }

    const cleanShippingAddress = {
      name: String(
        shippingAddress.name || ""
      ).trim(),

      phone: String(
        shippingAddress.phone || ""
      ).trim(),

      address,
      city,
      postcode,

      note: String(
        shippingAddress.note || ""
      ).trim(),
    };

    /*
     * Important:
     * Reuse unpaid AND failed orders.
     * This prevents duplicate orders when a payment fails.
     */
    const existing = await col("orders").findOne({
      listingId: listing._id,
      buyerId: new ObjectId(userId),
      paymentStatus: {
        $in: ["unpaid", "failed"],
      },
      status: "pending",
    });

    let order = existing;
    let created = false;

    if (!order) {
      const now = new Date();

      const doc = {
        buyerId: new ObjectId(userId),
        sellerId: listing.sellerId,
        listingId: listing._id,

        listingTitle: listing.title,
        listingImage: listing.images?.[0] || "",

        // Price always comes from MongoDB.
        amount,

        status: "pending",
        paymentStatus: "unpaid",

        shippingAddress: cleanShippingAddress,

        createdAt: now,
        updatedAt: now,
      };

      const { insertedId } = await col("orders").insertOne(doc);

      order = {
        ...doc,
        _id: insertedId,
      };

      created = true;

      await notify(
        listing.sellerId,
        "order",
        "New order attempt",
        `"${listing.title}" has a pending order awaiting payment.`
      );
    } else {
      /*
       * Reuse the previous pending order.
       * Reset failed payment state before creating
       * another gateway session.
       */
      const updateResult = await col("orders").updateOne(
        {
          _id: order._id,
          paymentStatus: {
            $in: ["unpaid", "failed"],
          },
          status: "pending",
        },
        {
          $set: {
            shippingAddress: cleanShippingAddress,
            paymentStatus: "unpaid",
            updatedAt: new Date(),
          },
        }
      );

      if (updateResult.matchedCount !== 1) {
        throw new ApiError(
          409,
          "Order changed while preparing checkout. Please refresh and retry."
        );
      }

      order = {
        ...order,
        shippingAddress: cleanShippingAddress,
        paymentStatus: "unpaid",
      };
    }

    await ensurePaymentRecord(order);

    // Create a new SSLCOMMERZ session.
    const session = await createSslCommerzSession(order);

    const [enriched] = await enrichOrders([order]);

    ok(
      res,
      created ? 201 : 200,
      "Order created and checkout session initialized",
      {
        data: enriched,
        checkoutUrl: session.url,
        transactionId: session.transactionId,
      }
    );
  })
);

/**
 * Buyer's orders.
 */
const mineOrdersHandler = asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);

  const filter = {
    buyerId: new ObjectId(req.user.id),
  };

  if (req.query.status) {
    filter.status = req.query.status;
  }

  if (req.query.paymentStatus) {
    filter.paymentStatus = req.query.paymentStatus;
  }

  const docs = await col("orders")
    .find(filter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  const total = await col("orders").countDocuments(filter);

  ok(res, 200, "Your orders", {
    data: await enrichOrders(docs),
    pagination: pageMeta(total, page, limit),
  });
});

r.get("/mine", authenticate, mineOrdersHandler);
r.get("/my", authenticate, mineOrdersHandler);

/**
 * Seller's received orders.
 */
export const sellerOrdersHandler = asyncHandler(
  async (req, res) => {
    const { page, limit, skip } = pagination(req.query);

    const filter = {
      sellerId: new ObjectId(req.user.id),
    };

    if (req.query.status) {
      filter.status = req.query.status;
    }

    if (req.query.paymentStatus) {
      filter.paymentStatus = req.query.paymentStatus;
    }

    const total = await col("orders").countDocuments(filter);

    const docs = await col("orders")
      .find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .toArray();

    ok(res, 200, "Orders received", {
      data: await enrichOrders(docs),
      pagination: pageMeta(total, page, limit),
    });
  }
);

r.get(
  "/seller",
  authenticate,
  requireApprovedSeller,
  sellerOrdersHandler
);

/**
 * Admin orders.
 */
const adminOrdersHandler = asyncHandler(async (req, res) => {
  const { page, limit, skip } = pagination(req.query);

  const filter = {};

  if (req.query.status) {
    filter.status = req.query.status;
  }

  if (req.query.paymentStatus) {
    filter.paymentStatus = req.query.paymentStatus;
  }

  if (req.query.search) {
    const search = String(req.query.search);

    const rx = new RegExp(
      search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
      "i"
    );

    filter.$or = [
      {
        listingTitle: rx,
      },
    ];

    if (isId(search)) {
      filter.$or.push({
        _id: new ObjectId(search),
      });
    }
  }

  const total = await col("orders").countDocuments(filter);

  const docs = await col("orders")
    .find(filter)
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .toArray();

  ok(res, 200, "All orders", {
    data: await enrichOrders(docs),
    pagination: pageMeta(total, page, limit),
  });
});

r.get("/admin/all", authenticate, requireAdmin, adminOrdersHandler);
r.get("/admin", authenticate, requireAdmin, adminOrdersHandler);
r.get("/", authenticate, requireAdmin, adminOrdersHandler);

/**
 * Load a single order and check access permissions.
 */
async function loadOrderFor(req) {
  const id = requireId(req.params.id, "Order");

  const order = await col("orders").findOne({
    _id: id,
  });

  if (!order) {
    throw new ApiError(404, "Order not found");
  }

  const isBuyer = String(order.buyerId) === req.user.id;
  const isSeller = String(order.sellerId) === req.user.id;
  const isAdmin = req.user.role === "admin";

  if (!isBuyer && !isSeller && !isAdmin) {
    throw new ApiError(
      403,
      "You do not have access to this order"
    );
  }

  return {
    order,
    isBuyer,
    isSeller,
    isAdmin,
  };
}

/**
 * GET order details.
 */
const getOrderHandler = asyncHandler(async (req, res) => {
  const { order } = await loadOrderFor(req);

  const [enriched] = await enrichOrders([order]);

  const payment = await col("payments").findOne({
    orderId: order._id,
  });

  ok(res, 200, "Order retrieved", {
    data: enriched,
    payment: payment ? serialize(payment) : null,
  });
});

r.get("/admin/:id", authenticate, getOrderHandler);
r.get("/:id", authenticate, getOrderHandler);

/**
 * Update order status with role-based transition validation.
 */
const updateOrderStatusHandler = asyncHandler(
  async (req, res) => {
    const {
      order,
      isBuyer,
      isSeller,
      isAdmin,
    } = await loadOrderFor(req);

    const to = req.body?.status;

    const allowed = TRANSITIONS[order.status] || {};
    const actors = allowed[to];

    if (!to || !actors) {
      throw new ApiError(
        400,
        `Cannot move order from ${order.status} to ${to || "?"}`
      );
    }

    const actorOk =
      (actors.includes("admin") && isAdmin) ||
      (actors.includes("buyer") && isBuyer) ||
      (actors.includes("seller") && isSeller);

    if (!actorOk) {
      throw new ApiError(
        403,
        "You cannot perform this status change"
      );
    }

    if (
      to === "shipped" &&
      order.paymentStatus !== "paid"
    ) {
      throw new ApiError(
        400,
        "Order must be paid before shipping"
      );
    }

    const updated = await col("orders").findOneAndUpdate(
      {
        _id: order._id,
        status: order.status,
      },
      {
        $set: {
          status: to,
          updatedAt: new Date(),
        },
      },
      {
        returnDocument: "after",
      }
    );

    if (!updated) {
      throw new ApiError(
        409,
        "Order status changed concurrently; refresh and retry"
      );
    }

    if (to === "delivered") {
      await col("listings").updateOne(
        {
          _id: order.listingId,
        },
        {
          $set: {
            status: "sold",
            updatedAt: new Date(),
          },
        }
      );
    }

    if (to === "refunded") {
      await col("orders").updateOne(
        {
          _id: order._id,
        },
        {
          $set: {
            paymentStatus: "refunded",
            updatedAt: new Date(),
          },
        }
      );

      await col("payments").updateOne(
        {
          orderId: order._id,
          status: "paid",
        },
        {
          $set: {
            status: "refunded",
            updatedAt: new Date(),
          },
        }
      );

      updated.paymentStatus = "refunded";
    }

    const notifyId = isBuyer
      ? order.sellerId
      : order.buyerId;

    await notify(
      notifyId,
      "order_status",
      "Order status updated",
      `Order for "${order.listingTitle}" is now ${to}.`
    );

    const [enriched] = await enrichOrders([updated]);

    ok(res, 200, "Order status updated", {
      data: enriched,
    });
  }
);

r.patch("/:id/status", authenticate, updateOrderStatusHandler);

/**
 * Convenience status action endpoints.
 */
const withStatus = (status) => (req, res, next) => {
  req.body = {
    ...(req.body || {}),
    status,
  };

  return updateOrderStatusHandler(req, res, next);
};

r.patch("/:id/ship", authenticate, withStatus("shipped"));
r.patch("/:id/deliver", authenticate, withStatus("delivered"));
r.patch("/:id/cancel", authenticate, withStatus("cancelled"));
r.patch("/:id/refund", authenticate, withStatus("refunded"));

/**
 * Retry checkout for an existing pending order.
 * No duplicate order is created.
 */
r.post(
  "/:id/checkout",
  authenticate,
  asyncHandler(async (req, res) => {
    const { order, isBuyer } = await loadOrderFor(req);

    if (!isBuyer) {
      throw new ApiError(
        403,
        "Only the buyer can retry payment"
      );
    }

    if (order.paymentStatus === "paid") {
      throw new ApiError(
        409,
        "This order is already paid"
      );
    }

    if (order.status !== "pending") {
      throw new ApiError(
        400,
        "This order cannot be paid now"
      );
    }

    if (
      !order.shippingAddress?.address ||
      !order.shippingAddress?.city ||
      !order.shippingAddress?.postcode
    ) {
      throw new ApiError(
        400,
        "Please update your shipping address and postcode before retrying payment"
      );
    }

    await ensurePaymentRecord(order);

    const session = await createSslCommerzSession(order);

    ok(res, 200, "SSLCOMMERZ checkout session created", {
      checkoutUrl: session.url,
      transactionId: session.transactionId,
    });
  })
);

export default r;
