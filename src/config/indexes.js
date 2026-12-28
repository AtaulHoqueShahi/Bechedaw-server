import { getDB } from "./db.js";

export async function ensureIndexes() {
  const db = getDB();
  // Pending payments have no transactionId yet. A sparse+unique index still
  // indexes explicit nulls (colliding on the 2nd pending payment), so use a
  // partial index over existing non-null values only. Drop the legacy index
  // first so its definition is replaced.
  await db.collection("payments").dropIndex("transactionId_1").catch(() => {});
  const jobs = [
    db.collection("categories").createIndex({ name: 1 }, { unique: true }),
    db.collection("listings").createIndex({ status: 1, createdAt: -1 }),
    db.collection("listings").createIndex({ sellerId: 1, status: 1 }),
    db.collection("listings").createIndex({ categoryId: 1, status: 1 }),
    db.collection("listings").createIndex({ isFeatured: 1, status: 1 }),
    db.collection("orders").createIndex({ buyerId: 1, createdAt: -1 }),
    db.collection("orders").createIndex({ sellerId: 1, createdAt: -1 }),
    db.collection("orders").createIndex({ paymentStatus: 1, status: 1 }),
    db.collection("reviews").createIndex({ orderId: 1 }, { unique: true }),
    db.collection("reviews").createIndex({ sellerId: 1, createdAt: -1 }),
    db.collection("payments").createIndex({ orderId: 1 }, { unique: true }),
    db.collection("payments").createIndex({ transactionId: 1 }, { unique: true, partialFilterExpression: { transactionId: { $exists: true, $ne: null } } }),
    db.collection("sellerApplications").createIndex({ userId: 1, status: 1 }),
    db.collection("notifications").createIndex({ userId: 1, createdAt: -1 }),
  ];
  await Promise.allSettled(jobs);
}
