import { Router } from "express";
import { col, escapeRegex } from "../../utils/helpers.js";
import { ApiError, asyncHandler, ok } from "../../utils/apiError.js";
import { rateLimit } from "../../middleware/rateLimit.js";

const r = Router();

const FAQ = [
  { keys: ["sell", "seller", "list"], answer: "To sell on Bechedaw: create an account, choose 'Sell' at registration (or apply via Become a Seller), wait for admin approval, then create a listing from your seller dashboard. Listings go live after admin moderation." },
  { keys: ["pay", "payment", "stripe", "safe"], answer: "Payments are processed securely through Stripe Checkout. Your order is only marked paid after our server verifies the payment with Stripe — landing on a success page alone never marks an order paid." },
  { keys: ["review", "rating", "feedback"], answer: "After your order is delivered you can leave a 1–5 star review from My Orders → Order Details. One review is allowed per order." },
  { keys: ["ship", "deliver", "delivery"], answer: "Once payment is confirmed, the seller ships your item. You can track the status (confirmed → shipped → delivered) in My Orders and mark it delivered when it arrives." },
  { keys: ["return", "refund", "cancel"], answer: "You can cancel a pending (unpaid) order from My Orders. For paid orders, contact support — eligible refunds are processed by an admin." },
];

/** Extract a max-price hint like "under 30000" / "below 30k" from free text. */
function extractBudget(text) {
  const m = text.match(/(?:under|below|max|budget(?: of)?|within)\s*(?:bdt|tk|taka)?\s*([\d,]+)\s*(k)?/i);
  if (!m) return null;
  let n = parseFloat(m[1].replace(/,/g, ""));
  if (m[2]) n *= 1000;
  return Number.isFinite(n) ? n : null;
}

/**
 * Searches real, approved listings in MongoDB for terms in the message.
 * Returns only safe public fields.
 */
async function searchListings(message) {
  const text = String(message || "");
  const stop = new Set(["i", "need", "want", "looking", "for", "a", "an", "the", "in", "under", "below", "please", "show", "me", "find", "buy", "get", "is", "there", "any", "good", "cheap", "price", "under", "dhaka"]);
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !stop.has(w) && !/^\d/.test(w));
  const budget = extractBudget(text);
  const locationWord = ["dhaka", "chattogram", "chittagong", "sylhet", "khulna", "rajshahi", "barishal", "mymensingh", "comilla", "narayanganj"]
    .find((l) => text.toLowerCase().includes(l));
  const filter = { status: { $in: ["approved", "active"] } };
  if (words.length) {
    const rx = new RegExp(words.map(escapeRegex).join("|"), "i");
    filter.$or = [{ title: rx }, { description: rx }];
  }
  if (budget) filter.price = { $lte: budget };
  if (locationWord) filter.location = new RegExp(escapeRegex(locationWord), "i");
  let docs = await col("listings").find(filter).sort({ views: -1, createdAt: -1 }).limit(6).toArray();
  if (!docs.length && budget) {
    // broaden: budget only
    docs = await col("listings").find({ status: { $in: ["approved", "active"] }, price: { $lte: budget } }).sort({ views: -1 }).limit(6).toArray();
  }
  const catIds = [...new Set(docs.map((d) => String(d.categoryId)))];
  const cats = catIds.length ? await col("categories").find({}).toArray() : [];
  const catMap = Object.fromEntries(cats.map((c) => [String(c._id), c.name]));
  return docs.map((d) => ({
    _id: String(d._id), title: d.title, description: String(d.description).slice(0, 160),
    price: d.price, condition: d.condition, location: d.location,
    category: catMap[String(d.categoryId)] || null, images: d.images || [], views: d.views || 0,
  }));
}

function fallbackReply(message, listings) {
  const faq = FAQ.find((f) => f.keys.some((k) => String(message).toLowerCase().includes(k)));
  if (faq) return faq.answer;
  if (listings.length) {
    const lines = listings.map((l) => `• ${l.title} — ৳${Number(l.price).toLocaleString()} (${l.condition}) in ${l.location}${l.category ? `, ${l.category}` : ""}`);
    return `I found ${listings.length} matching listing(s) on Bechedaw:\n${lines.join("\n")}\nTap a result below to see full details. Prices and availability are checked live from the marketplace.`;
  }
  return "I couldn't find a matching approved listing right now. Try different keywords (for example the product name), a higher budget, or browse the Browse page filters. I only recommend real listings that are currently available.";
}

r.post("/chat", rateLimit(20, 60000), asyncHandler(async (req, res) => {
  const message = String(req.body?.message || "").trim();
  if (!message) throw new ApiError(400, "message is required");
  const listings = await searchListings(message);

  const apiKey = process.env.GEMINI_API_KEY;
  let reply = null;
  if (apiKey) {
    const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
    const prompt = [
      "You are Bechedaw Assistant, a shopping assistant for the Bechedaw.com community marketplace in Bangladesh.",
      "Rules: Only mention products/prices from the LISTINGS data below. Never invent products, prices or availability. If nothing matches, say so honestly and suggest browsing categories. Explain condition (new/like-new/used/refurbished) briefly when helpful. Answer FAQs using marketplace rules: buyers pay via Stripe, orders move confirmed→shipped→delivered, reviews allowed after delivery (1 per order), sellers need admin approval before listing.",
      `\nUSER MESSAGE: ${message}`,
      `\nLISTINGS (real database records, may be empty): ${JSON.stringify(listings)}`,
      "\nReply concisely and helpfully in plain text. Refer to listings by title and price exactly as given.",
    ].join("\n");
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
        });
      if (resp.ok) {
        const data = await resp.json();
        reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim() || null;
      }
    } catch { reply = null; }
  }
  if (!reply) reply = fallbackReply(message, listings);
  ok(res, 200, "Assistant reply", { data: { reply, listings } });
}));

export default r;
