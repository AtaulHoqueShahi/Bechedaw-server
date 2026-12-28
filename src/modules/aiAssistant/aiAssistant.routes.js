
import { Router } from "express";

import {
  col,
  escapeRegex,
} from "../../utils/helpers.js";

import {
  ApiError,
  asyncHandler,
  ok,
} from "../../utils/apiError.js";

import { rateLimit } from "../../middleware/rateLimit.js";

const r = Router();

/**
 * Marketplace FAQs.
 */
const FAQ = [
  {
    keys: ["sell", "seller", "list"],
    answer:
      "To sell on Bechedaw: create an account, choose 'Sell' at registration (or apply via Become a Seller), wait for admin approval, then create a listing from your seller dashboard. Listings go live after admin moderation.",
  },
  {
    keys: [
      "pay",
      "payment",
      "sslcommerz",
      "checkout",
      "safe",
    ],
    answer:
      "Payments on Bechedaw are processed through SSLCOMMERZ. Your order is marked as paid only after our backend validates the transaction directly with the payment gateway. Returning to a success page alone never confirms payment. You can check your payment status from My Orders.",
  },
  {
    keys: ["review", "rating", "feedback"],
    answer:
      "After your order is delivered, you can leave a 1–5 star review from My Orders → Order Details. One review is allowed per order.",
  },
  {
    keys: ["ship", "deliver", "delivery"],
    answer:
      "Once payment is confirmed, the seller ships your item. You can track the status (confirmed → shipped → delivered) in My Orders and mark it delivered when it arrives.",
  },
  {
    keys: ["return", "refund", "cancel"],
    answer:
      "You can cancel a pending unpaid order from My Orders. For paid orders, contact Bechedaw support. Refund eligibility is reviewed by an admin, and an approved refund must be processed through the applicable payment provider.",
  },
];

/**
 * Normalize a message before checking greetings.
 */
function normalizeMessage(message) {
  return String(message || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Detect standalone greetings.
 * Greeting messages should not trigger product searches
 * or Gemini API calls.
 */
function getGreetingReply(message) {
  const normalized = normalizeMessage(message);

  const greetings = new Set([
    "hi",
    "hello",
    "hey",
    "hiya",
    "hi there",
    "hello there",
    "hey there",
    "good morning",
    "good afternoon",
    "good evening",
    "assalamu alaikum",
    "assalamualaikum",
    "salam",
    "salaam",

    "হাই",
    "হ্যালো",
    "সালাম",
    "আসসালামু আলাইকুম",
    "কেমন আছো",
    "কেমন আছেন",
  ]);

  if (!greetings.has(normalized)) {
    return null;
  }

  const isBangla = /[\u0980-\u09FF]/.test(normalized);

  if (isBangla) {
    return "হ্যালো! 👋 Bechedaw-তে স্বাগতম। কী পণ্য খুঁজছো, অথবা কেনাবেচা সম্পর্কে কী জানতে চাও? আমি সাহায্য করতে পারি।";
  }

  return "Hello! 👋 Welcome to Bechedaw. I can help you find products, explore listings, or answer questions about buying and selling. What are you looking for today?";
}

/**
 * Extract a max-price hint like:
 * "under 30000" or "below 30k".
 */
function extractBudget(text) {
  const match = String(text).match(
    /(?:under|below|max|budget(?: of)?|within)\s*(?:bdt|tk|taka)?\s*([\d,]+)\s*(k)?/i
  );

  if (!match) return null;

  let number = parseFloat(
    match[1].replace(/,/g, "")
  );

  if (match[2]) {
    number *= 1000;
  }

  return Number.isFinite(number) ? number : null;
}

/**
 * Search real, approved listings in MongoDB.
 * Returns only safe public fields.
 */
async function searchListings(message) {
  const text = String(message || "");

  const stop = new Set([
    "i",
    "need",
    "want",
    "looking",
    "for",
    "a",
    "an",
    "the",
    "in",
    "under",
    "below",
    "please",
    "show",
    "me",
    "find",
    "buy",
    "get",
    "is",
    "there",
    "any",
    "good",
    "cheap",
    "price",
    "dhaka",
  ]);

  const words = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(
      (word) =>
        word.length > 1 &&
        !stop.has(word) &&
        !/^\d/.test(word)
    );

  const budget = extractBudget(text);

  const locationWord = [
    "dhaka",
    "chattogram",
    "chittagong",
    "sylhet",
    "khulna",
    "rajshahi",
    "barishal",
    "mymensingh",
    "comilla",
    "narayanganj",
  ].find((location) =>
    text.toLowerCase().includes(location)
  );

  const filter = {
    status: {
      $in: ["approved", "active"],
    },
  };

  if (words.length) {
    const regex = new RegExp(
      words.map(escapeRegex).join("|"),
      "i"
    );

    filter.$or = [
      { title: regex },
      { description: regex },
    ];
  }

  if (budget) {
    filter.price = {
      $lte: budget,
    };
  }

  if (locationWord) {
    filter.location = new RegExp(
      escapeRegex(locationWord),
      "i"
    );
  }

  let docs = await col("listings")
    .find(filter)
    .sort({
      views: -1,
      createdAt: -1,
    })
    .limit(6)
    .toArray();

  // Broaden search if nothing matches the original query.
  if (!docs.length && budget) {
    docs = await col("listings")
      .find({
        status: {
          $in: ["approved", "active"],
        },
        price: {
          $lte: budget,
        },
      })
      .sort({
        views: -1,
      })
      .limit(6)
      .toArray();
  }

  const categoryIds = [
    ...new Set(
      docs.map((doc) => String(doc.categoryId))
    ),
  ];

  const categories = categoryIds.length
    ? await col("categories").find({}).toArray()
    : [];

  const categoryMap = Object.fromEntries(
    categories.map((category) => [
      String(category._id),
      category.name,
    ])
  );

  return docs.map((doc) => ({
    _id: String(doc._id),
    title: doc.title,
    description: String(
      doc.description || ""
    ).slice(0, 160),
    price: doc.price,
    condition: doc.condition,
    location: doc.location,
    category:
      categoryMap[String(doc.categoryId)] || null,
    images: doc.images || [],
    views: doc.views || 0,
  }));
}

/**
 * Fallback reply when Gemini is unavailable.
 */
function fallbackReply(message, listings) {
  const lowerMessage = String(message).toLowerCase();

  const faq = FAQ.find((item) =>
    item.keys.some((key) =>
      lowerMessage.includes(key)
    )
  );

  if (faq) {
    return faq.answer;
  }

  if (listings.length) {
    const lines = listings.map(
      (listing) =>
        `• ${listing.title} — ৳${Number(
          listing.price
        ).toLocaleString()} (${listing.condition}) in ${
          listing.location
        }${listing.category ? `, ${listing.category}` : ""}`
    );

    return `I found ${listings.length} matching listing(s) on Bechedaw:\n${lines.join(
      "\n"
    )}\nTap a result below to see full details. Prices and availability are checked live from the marketplace.`;
  }

  return "I couldn't find a matching approved listing right now. Try different keywords (for example the product name), a higher budget, or browse the Browse page filters. I only recommend real listings that are currently available.";
}

/**
 * POST /api/ai-assistant/chat
 */
r.post(
  "/chat",
  rateLimit(20, 60000),
  asyncHandler(async (req, res) => {
    const message = String(
      req.body?.message || ""
    ).trim();

    if (!message) {
      throw new ApiError(
        400,
        "message is required"
      );
    }

    // Handle greetings before searching listings or calling Gemini.
    const greetingReply = getGreetingReply(message);

    if (greetingReply) {
      return ok(res, 200, "Assistant reply", {
        data: {
          reply: greetingReply,
          listings: [],
        },
      });
    }

    // Search real marketplace listings.
    const listings = await searchListings(message);

    const apiKey = process.env.GEMINI_API_KEY;

    let reply = null;

    if (apiKey) {
      const model =
        process.env.GEMINI_MODEL || "gemini-3.8-flash";

      const prompt = [
        "You are Bechedaw Assistant, a shopping assistant for the Bechedaw.com community marketplace in Bangladesh.",

        "Rules: Only mention products and prices from the LISTINGS data below. Never invent products, prices or availability. If nothing matches, say so honestly and suggest browsing categories. Explain condition (new, like-new, used, refurbished) briefly when helpful. Answer FAQs using marketplace rules: buyers pay through SSLCOMMERZ; an order is marked paid only after the backend validates the transaction with the payment gateway; orders move confirmed → shipped → delivered; reviews are allowed after delivery (one per order); sellers need admin approval before listing.",

        `USER MESSAGE: ${message}`,

        `LISTINGS (real database records, may be empty): ${JSON.stringify(
          listings
        )}`,

        "Reply concisely and helpfully in plain text. Refer to listings by title and price exactly as given.",
      ].join("\n");

      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
            model
          )}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              contents: [
                {
                  parts: [
                    {
                      text: prompt,
                    },
                  ],
                },
              ],
            }),
            signal: AbortSignal.timeout(20000),
          }
        );

        if (response.ok) {
          const data = await response.json();

          reply =
            data?.candidates?.[0]?.content?.parts
              ?.map((part) => part.text || "")
              .join("")
              .trim() || null;
        }
      } catch {
        reply = null;
      }
    }

    if (!reply) {
      reply = fallbackReply(message, listings);
    }

    ok(res, 200, "Assistant reply", {
      data: {
        reply,
        listings,
      },
    });
  })
);

export default r;
