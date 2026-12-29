
/**
 * Development seed script.
 *
 * Creates local Admin, Buyer and Approved Seller accounts,
 * categories and sample listings.
 *
 * Requirements:
 * - Valid local .env configuration
 * - MONGODB_URI
 * - BETTER_AUTH_SECRET
 * - SEED_PASSWORD (no default password)
 *
 * Never run this script against a production database.
 */

import "dotenv/config";

import {
  connectDB,
  closeDB,
  getDB,
} from "../config/db.js";

import { ensureIndexes } from "../config/indexes.js";
import { auth } from "../config/auth.js";

const PASSWORD = process.env.SEED_PASSWORD;

// Prevent accidental execution against production.
if (process.env.NODE_ENV === "production") {
  throw new Error(
    "Seed script is disabled in production."
  );
}

// Require an explicitly configured seed password.
if (!PASSWORD) {
  throw new Error(
    "SEED_PASSWORD is required. Configure it in your local .env file."
  );
}

// Enforce a strong password for local demo accounts.
if (
  PASSWORD.length < 12 ||
  PASSWORD.length > 128 ||
  !/[A-Z]/.test(PASSWORD) ||
  !/[a-z]/.test(PASSWORD) ||
  !/[0-9]/.test(PASSWORD) ||
  !/[^A-Za-z0-9]/.test(PASSWORD)
) {
  throw new Error(
    "SEED_PASSWORD must contain 12-128 characters, including uppercase, lowercase, a number and a special character."
  );
}

async function signUp(name, email, registrationType) {
  const existing = await getDB()
    .collection("users")
    .findOne({ email });

  if (existing) return existing;

  await auth.api.signUpEmail({
    body: {
      name,
      email,
      password: PASSWORD,
      registrationType,
    },
  });

  return getDB()
    .collection("users")
    .findOne({ email });
}

async function main() {
  await connectDB();

  try {
    await ensureIndexes();

    const db = getDB();

    // Local development Admin account.
    const admin = await signUp(
      "Bechedaw Admin",
      "admin@bechedaw.test",
      "buyer"
    );

    await db.collection("users").updateOne(
      { _id: admin._id },
      {
        $set: {
          role: "admin",
          sellerStatus: null,
        },
      }
    );

    // Local development Buyer account.
    const buyer = await signUp(
      "Test Buyer",
      "buyer@bechedaw.test",
      "buyer"
    );

    await db.collection("users").updateOne(
      { _id: buyer._id },
      {
        $set: {
          role: "user",
          sellerStatus: null,
          phone: "+8801700000000",
          address: "Mirpur, Dhaka",
        },
      }
    );

    // Local development Approved Seller account.
    const seller = await signUp(
      "Test Seller",
      "seller@bechedaw.test",
      "seller"
    );

    await db.collection("users").updateOne(
      { _id: seller._id },
      {
        $set: {
          role: "seller",
          sellerStatus: "approved",
          businessName: "Dhaka Gadgets Corner",
          businessDescription:
            "Quality second-hand electronics, tested and graded honestly.",
          phone: "+8801800000000",
          address: "Uttara, Dhaka",
        },
      }
    );

    await db.collection("sellerApplications").updateOne(
      {
        userId: seller._id,
        status: "pending",
      },
      {
        $set: {
          status: "approved",
          reviewedBy: admin._id,
          reviewedAt: new Date(),
        },
      },
      { upsert: true }
    );

    // Marketplace categories.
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
      let cat = await db
        .collection("categories")
        .findOne({ name });

      if (!cat) {
        const { insertedId } = await db
          .collection("categories")
          .insertOne({
            name,
            description,
            image: "",
            isActive: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          });

        cat = {
          _id: insertedId,
          name,
        };
      }

      catIds[name] = cat._id;
    }

    // Sample marketplace listings for local development.
    const samples = [
      {
        title: "iPhone 12 (128GB) — Battery 89%",
        description:
          "Well kept iPhone 12, no scratches, comes with box and cable. Factory unlocked.",
        price: 28500,
        category: "Electronics",
        condition: "used",
        location: "Dhaka",
        isFeatured: true,
      },
      {
        title: "Walton 11.5 cu.ft Refrigerator",
        description:
          "Working perfectly, cooling strong. Selling due to relocation.",
        price: 18000,
        category: "Home Appliances",
        condition: "used",
        location: "Chattogram",
        isFeatured: false,
      },
      {
        title: "Solid Wooden Study Table",
        description:
          "Sturdy 4-seater study table with drawers. Like new condition.",
        price: 6500,
        category: "Furniture",
        condition: "like-new",
        location: "Dhaka",
        isFeatured: true,
      },
      {
        title: "HSC Physics Textbook Set (12 books)",
        description:
          "Complete set, highlighted lightly in a few chapters. Great for HSC prep.",
        price: 2200,
        category: "Books",
        condition: "used",
        location: "Sylhet",
        isFeatured: false,
      },
    ];

    for (const sample of samples) {
      const exists = await db
        .collection("listings")
        .findOne({ title: sample.title });

      if (exists) continue;

      await db.collection("listings").insertOne({
        title: sample.title,
        description: sample.description,
        images: [],
        price: sample.price,
        categoryId: catIds[sample.category],
        condition: sample.condition,
        location: sample.location,
        sellerId: seller._id,
        status: "approved",
        isFeatured: sample.isFeatured,
        views: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    // Never print passwords to the terminal.
    console.log(
      "\nSeed complete. Local demo accounts created or already present:"
    );
    console.log("Admin : admin@bechedaw.test");
    console.log("Buyer : buyer@bechedaw.test");
    console.log("Seller: seller@bechedaw.test");
  } finally {
    await closeDB();
  }
}

main().catch((error) => {
  console.error("Seed failed:", error.message);
  process.exitCode = 1;
});
