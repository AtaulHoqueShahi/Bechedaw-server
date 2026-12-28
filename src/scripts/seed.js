/**
 * Development seed: creates Admin / Buyer / Approved Seller + categories + sample listings.
 * Usage: npm run seed   (requires a valid .env with MONGODB_URI + BETTER_AUTH_SECRET)
 * Test password defaults to Bechedaw@123 (override with SEED_PASSWORD).
 */
import "dotenv/config";
import { connectDB, closeDB, getDB } from "../config/db.js";
import { ensureIndexes } from "../config/indexes.js";
import { auth } from "../config/auth.js";

const PASSWORD = process.env.SEED_PASSWORD || "Bechedaw@123";

async function signUp(name, email, registrationType) {
  const existing = await getDB().collection("users").findOne({ email });
  if (existing) return existing;
  await auth.api.signUpEmail({ body: { name, email, password: PASSWORD, registrationType } });
  return getDB().collection("users").findOne({ email });
}

async function main() {
  await connectDB();
  await ensureIndexes();
  const db = getDB();

  const admin = await signUp("Bechedaw Admin", "admin@bechedaw.test", "buyer");
  await db.collection("users").updateOne({ _id: admin._id }, { $set: { role: "admin", sellerStatus: null } });

  const buyer = await signUp("Test Buyer", "buyer@bechedaw.test", "buyer");
  await db.collection("users").updateOne({ _id: buyer._id }, { $set: { role: "user", sellerStatus: null, phone: "+8801700000000", address: "Mirpur, Dhaka" } });

  const seller = await signUp("Test Seller", "seller@bechedaw.test", "seller");
  await db.collection("users").updateOne({ _id: seller._id }, { $set: {
    role: "seller", sellerStatus: "approved",
    businessName: "Dhaka Gadgets Corner", businessDescription: "Quality second-hand electronics, tested and graded honestly.",
    phone: "+8801800000000", address: "Uttara, Dhaka",
  } });
  await db.collection("sellerApplications").updateOne(
    { userId: seller._id, status: "pending" },
    { $set: { status: "approved", reviewedBy: admin._id, reviewedAt: new Date() } },
    { upsert: true });

  const categories = [
    ["Electronics", "Phones, laptops and gadgets"],
    ["Furniture", "Home and office furniture"],
    ["Vehicles", "Cars, bikes and parts"],
    ["Books", "Textbooks and novels"],
    ["Fashion", "Clothing and accessories"],
    ["Home Appliances", "Fridges, washers and more"],
  ];
  const catIds = {};
  for (const [name, description] of categories) {
    let cat = await db.collection("categories").findOne({ name });
    if (!cat) {
      const { insertedId } = await db.collection("categories").insertOne({ name, description, image: "", isActive: true, createdAt: new Date(), updatedAt: new Date() });
      cat = { _id: insertedId, name };
    }
    catIds[name] = cat._id;
  }

  const samples = [
    { title: "iPhone 12 (128GB) — Battery 89%", description: "Well kept iPhone 12, no scratches, comes with box and cable. Factory unlocked.", price: 28500, category: "Electronics", condition: "used", location: "Dhaka", isFeatured: true },
    { title: "Walton 11.5 cu.ft Refrigerator", description: "Working perfectly, cooling strong. Selling due to relocation.", price: 18000, category: "Home Appliances", condition: "used", location: "Chattogram", isFeatured: false },
    { title: "Solid Wooden Study Table", description: "Sturdy 4-seater study table with drawers. Like new condition.", price: 6500, category: "Furniture", condition: "like-new", location: "Dhaka", isFeatured: true },
    { title: "HSC Physics Textbook Set (12 books)", description: "Complete set, highlighted lightly in a few chapters. Great for HSC prep.", price: 2200, category: "Books", condition: "used", location: "Sylhet", isFeatured: false },
  ];
  for (const s of samples) {
    const exists = await db.collection("listings").findOne({ title: s.title });
    if (exists) continue;
    await db.collection("listings").insertOne({
      title: s.title, description: s.description, images: [], price: s.price,
      categoryId: catIds[s.category], condition: s.condition, location: s.location,
      sellerId: seller._id, status: "approved", isFeatured: s.isFeatured, views: 0,
      createdAt: new Date(), updatedAt: new Date(),
    });
  }

  console.log("\nSeed complete. Test accounts (password: %s):", PASSWORD);
  console.log("  Admin : admin@bechedaw.test");
  console.log("  Buyer : buyer@bechedaw.test");
  console.log("  Seller: seller@bechedaw.test\n");
  await closeDB();
}
main().catch(async (e) => { console.error("Seed failed:", e.message); await closeDB().catch(() => {}); process.exit(1); });
