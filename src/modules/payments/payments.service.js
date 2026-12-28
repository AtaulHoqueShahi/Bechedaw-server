
import { randomBytes } from "node:crypto";
import { col, notify } from "../../utils/helpers.js";
import { ApiError } from "../../utils/apiError.js";

const BACKEND = () =>
  (
    process.env.BACKEND_PUBLIC_URL ||
    "https://bechedaw-server-mu.vercel.app"
  ).replace(/\/+$/, "");

function getGatewayConfig() {
  const storeId = process.env.SSLCOMMERZ_STORE_ID;
  const storePassword = process.env.SSLCOMMERZ_STORE_PASSWORD;

  if (!storeId || !storePassword) {
    throw new ApiError(
      503,
      "SSLCOMMERZ credentials are not configured"
    );
  }

  const sandbox =
    process.env.SSLCOMMERZ_IS_SANDBOX !== "false";

  return {
    storeId,
    storePassword,
    sandbox,
    baseURL: sandbox
      ? "https://sandbox.sslcommerz.com"
      : "https://securepay.sslcommerz.com",
  };
}

function money(value) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return NaN;
  }

  return Number(number.toFixed(2));
}

function makeTransactionId() {
  return (
    "BD" +
    Date.now().toString(36).toUpperCase() +
    randomBytes(8).toString("hex").toUpperCase()
  );
}

/**
 * Initiate an SSLCOMMERZ hosted checkout session.
 * Amount and product information always come from MongoDB.
 */
export async function createSslCommerzSession(order) {
  const config = getGatewayConfig();

  if (!order?._id) {
    throw new ApiError(400, "Invalid order");
  }

  if (
    order.status !== "pending" ||
    order.paymentStatus === "paid"
  ) {
    throw new ApiError(409, "This order cannot be paid");
  }

  const amount = money(order.amount);

  if (
    !Number.isFinite(amount) ||
    amount < 10 ||
    amount > 500000
  ) {
    throw new ApiError(
      400,
      "SSLCOMMERZ requires an amount between 10 and 500000 BDT"
    );
  }

  const buyer = await col("users").findOne({
    _id: order.buyerId,
  });

  if (!buyer) {
    throw new ApiError(404, "Buyer not found");
  }

  const shipping = order.shippingAddress || {};

  const name = String(
    shipping.name || buyer.name || ""
  ).trim();

  const email = String(buyer.email || "").trim();

  const phone = String(
    shipping.phone || buyer.phone || ""
  ).trim();

  const address = String(
    shipping.address || ""
  ).trim();

  const city = String(
    shipping.city || ""
  ).trim();

  const postcode = String(
    shipping.postcode || ""
  ).trim();

  if (
    !name ||
    !email ||
    !phone ||
    !address ||
    !city ||
    !postcode
  ) {
    throw new ApiError(
      400,
      "Name, email, phone, address, city and postal code are required for payment"
    );
  }

  const payment = await col("payments").findOne({
    orderId: order._id,
  });

  if (!payment) {
    throw new ApiError(404, "Payment record not found");
  }

  if (payment.status === "paid") {
    throw new ApiError(409, "This order is already paid");
  }

  const tranId = makeTransactionId();

  const params = new URLSearchParams({
    store_id: config.storeId,
    store_passwd: config.storePassword,

    total_amount: amount.toFixed(2),
    currency: "BDT",
    tran_id: tranId,

    success_url: `${BACKEND()}/api/payments/success`,
    fail_url: `${BACKEND()}/api/payments/fail`,
    cancel_url: `${BACKEND()}/api/payments/cancel`,
    ipn_url: `${BACKEND()}/api/payments/ipn`,

    product_category: "Community Marketplace",
    product_name: String(
      order.listingTitle || "Bechedaw Marketplace Item"
    ).slice(0, 200),
    product_profile: "physical-goods",

    emi_option: "0",
    shipping_method: "NO",
    num_of_item: "1",

    cus_name: name.slice(0, 50),
    cus_email: email.slice(0, 50),
    cus_add1: address.slice(0, 50),
    cus_city: city.slice(0, 50),
    cus_postcode: postcode.slice(0, 30),
    cus_country: "Bangladesh",
    cus_phone: phone.slice(0, 20),

    value_a: String(order._id),
  });

  let response;
  let data;

  try {
    response = await fetch(
      `${config.baseURL}/gwprocess/v4/api.php`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: params,
        signal: AbortSignal.timeout(25000),
      }
    );

    data = await response.json();
  } catch {
    throw new ApiError(
      502,
      "Could not connect to SSLCOMMERZ"
    );
  }

  if (
    !response.ok ||
    data?.status !== "SUCCESS" ||
    !data?.GatewayPageURL
  ) {
    throw new ApiError(
      502,
      data?.failedreason || "Could not create payment session"
    );
  }

  const now = new Date();

  // Save the new transaction ID.
  const paymentUpdate = await col("payments").updateOne(
    {
      _id: payment._id,
      status: { $ne: "paid" },
    },
    {
      $set: {
        transactionId: tranId,
        method: "sslcommerz",
        status: "pending",
        gatewayResponse: {
          sessionKey: data.sessionkey || null,
          sessionStatus: data.status,
        },
        updatedAt: now,
      },
    }
  );

  if (paymentUpdate.matchedCount !== 1) {
    throw new ApiError(
      409,
      "Payment was already completed or changed"
    );
  }

  // Reset a previously failed payment attempt.
  const orderUpdate = await col("orders").updateOne(
    {
      _id: order._id,
      status: "pending",
      paymentStatus: { $ne: "paid" },
    },
    {
      $set: {
        transactionId: tranId,
        paymentMethod: "sslcommerz",
        paymentStatus: "unpaid",
        updatedAt: now,
      },
      $unset: {
        stripeSessionId: "",
      },
    }
  );

  if (orderUpdate.matchedCount !== 1) {
    await col("payments").updateOne(
      {
        _id: payment._id,
        transactionId: tranId,
        status: { $ne: "paid" },
      },
      {
        $set: {
          status: "failed",
          updatedAt: new Date(),
        },
      }
    );

    throw new ApiError(
      409,
      "Order changed while creating the payment session"
    );
  }

  return {
    url: data.GatewayPageURL,
    transactionId: tranId,
    sessionKey: data.sessionkey || null,
  };
}

/**
 * Validate a transaction directly with SSLCOMMERZ.
 * Never trust a browser callback or IPN payload by itself.
 */
export async function validateSslCommerzTransaction({
  tranId,
  valId,
}) {
  const config = getGatewayConfig();

  if (!tranId || !valId) {
    throw new ApiError(
      400,
      "Transaction ID and validation ID are required"
    );
  }

  const transactionId = String(tranId);
  const validationId = String(valId);

  const payment = await col("payments").findOne({
    transactionId,
    method: "sslcommerz",
  });

  if (!payment) {
    throw new ApiError(
      404,
      "Payment transaction not found"
    );
  }

  const order = await col("orders").findOne({
    _id: payment.orderId,
  });

  if (!order) {
    throw new ApiError(404, "Order not found");
  }

  if (
    payment.status === "paid" &&
    order.paymentStatus === "paid"
  ) {
    return {
      order,
      payment,
      alreadyProcessed: true,
      riskHold: false,
    };
  }

  const url = new URL(
    `${config.baseURL}/validator/api/validationserverAPI.php`
  );

  url.searchParams.set("val_id", validationId);
  url.searchParams.set("store_id", config.storeId);
  url.searchParams.set("store_passwd", config.storePassword);
  url.searchParams.set("format", "json");

  let result;

  try {
    const response = await fetch(url, {
      method: "GET",
      signal: AbortSignal.timeout(20000),
    });

    if (!response.ok) {
      throw new Error("Validation API request failed");
    }

    result = await response.json();
  } catch {
    throw new ApiError(
      502,
      "SSLCOMMERZ transaction validation failed"
    );
  }

  if (!["VALID", "VALIDATED"].includes(result?.status)) {
    throw new ApiError(
      400,
      "SSLCOMMERZ transaction is not valid"
    );
  }

  if (String(result.tran_id) !== transactionId) {
    throw new ApiError(400, "Transaction ID mismatch");
  }

  if (String(result.val_id) !== validationId) {
    throw new ApiError(400, "Validation ID mismatch");
  }

  // Ensure the original and settled currencies are both BDT.
  if (
    String(result.currency_type || "").toUpperCase() !== "BDT" ||
    String(result.currency || "").toUpperCase() !== "BDT"
  ) {
    throw new ApiError(400, "Payment currency mismatch");
  }

  if (money(result.amount) !== money(order.amount)) {
    throw new ApiError(
      400,
      "Payment amount does not match the order"
    );
  }

  if (
    result.currency_amount !== undefined &&
    money(result.currency_amount) !== money(order.amount)
  ) {
    throw new ApiError(
      400,
      "Original transaction amount does not match the order"
    );
  }

  // Verify the order reference returned by the gateway.
  if (
    result.value_a &&
    String(result.value_a) !== String(order._id)
  ) {
    throw new ApiError(
      400,
      "Payment order reference mismatch"
    );
  }

  const gatewayDetails = {
    validationId: result.val_id,
    bankTransactionId: result.bank_tran_id || null,
    gatewayStatus: result.status,
    gatewayAmount: result.amount,
    currency: result.currency,
    originalCurrency: result.currency_type,
    riskLevel: String(result.risk_level ?? "0"),
    riskTitle: result.risk_title || null,
    cardType: result.card_type || null,
    verifiedAt: new Date(),
  };

  // High-risk transactions must remain on hold.
  if (String(result.risk_level) === "1") {
    await col("payments").updateOne(
      {
        _id: payment._id,
        transactionId,
        status: { $ne: "paid" },
      },
      {
        $set: {
          gatewayResponse: gatewayDetails,
          updatedAt: new Date(),
        },
      }
    );

    return {
      order,
      payment: await col("payments").findOne({
        _id: payment._id,
      }),
      alreadyProcessed: false,
      riskHold: true,
    };
  }

  if (
    order.status !== "pending" ||
    order.paymentStatus === "refunded" ||
    order.status === "cancelled"
  ) {
    throw new ApiError(
      409,
      "Order is not eligible for payment confirmation"
    );
  }

  // Atomically confirm the order only once.
  const orderUpdate = await col("orders").updateOne(
    {
      _id: order._id,
      status: "pending",
      paymentStatus: { $in: ["unpaid", "failed"] },
      transactionId,
    },
    {
      $set: {
        paymentStatus: "paid",
        status: "confirmed",
        updatedAt: new Date(),
      },
    }
  );

  if (orderUpdate.modifiedCount === 0) {
    const latestOrder = await col("orders").findOne({
      _id: order._id,
    });

    if (latestOrder?.paymentStatus === "paid") {
      return {
        order: latestOrder,
        payment: await col("payments").findOne({
          orderId: order._id,
        }),
        alreadyProcessed: true,
        riskHold: false,
      };
    }

    throw new ApiError(
      409,
      "Order changed before payment could be confirmed"
    );
  }

  const paymentUpdate = await col("payments").updateOne(
    {
      _id: payment._id,
      transactionId,
      status: { $ne: "paid" },
    },
    {
      $set: {
        status: "paid",
        method: "sslcommerz",
        gatewayResponse: gatewayDetails,
        updatedAt: new Date(),
      },
    }
  );

  if (paymentUpdate.matchedCount !== 1) {
    throw new ApiError(
      409,
      "Payment record changed during verification"
    );
  }

  await notify(
    order.sellerId,
    "payment",
    "Payment received",
    `Payment for "${order.listingTitle || "your listing"}" has been verified. Please ship the item.`
  );

  await notify(
    order.buyerId,
    "payment",
    "Payment successful",
    `Your payment for "${order.listingTitle || "your purchase"}" is confirmed.`
  );

  const freshOrder = await col("orders").findOne({
    _id: order._id,
  });

  const freshPayment = await col("payments").findOne({
    orderId: order._id,
  });

  return {
    order: freshOrder,
    payment: freshPayment,
    alreadyProcessed: false,
    riskHold: false,
  };
}

/**
 * Mark failed or cancelled attempts without overwriting
 * a paid payment or a newer transaction.
 */
export async function markSslCommerzPaymentFailed(
  tranId,
  gatewayStatus
) {
  if (!tranId) return null;

  const transactionId = String(tranId);

  const payment = await col("payments").findOne({
    transactionId,
    method: "sslcommerz",
  });

  if (!payment || payment.status === "paid") {
    return payment;
  }

  const paymentUpdate = await col("payments").updateOne(
    {
      _id: payment._id,
      transactionId,
      status: { $ne: "paid" },
    },
    {
      $set: {
        status: "failed",
        gatewayResponse: {
          ...(payment.gatewayResponse || {}),
          gatewayStatus: String(
            gatewayStatus || "FAILED"
          ),
          updatedAt: new Date(),
        },
        updatedAt: new Date(),
      },
    }
  );

  if (paymentUpdate.matchedCount !== 1) {
    return col("payments").findOne({
      _id: payment._id,
    });
  }

  // Only update the order if this is still its active transaction.
  await col("orders").updateOne(
    {
      _id: payment.orderId,
      transactionId,
      paymentStatus: { $ne: "paid" },
      status: "pending",
    },
    {
      $set: {
        paymentStatus: "failed",
        updatedAt: new Date(),
      },
    }
  );

  return col("payments").findOne({
    _id: payment._id,
  });
}
