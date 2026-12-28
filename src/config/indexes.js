import { getDB } from "./db.js";

export async function ensureIndexes() {
  const db = getDB();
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
    db.collection("payments").createIndex({ transactionId: 1 }, { unique: true, sparse: true }),
    db.collection("sellerApplications").createIndex({ userId: 1, status: 1 }),
    db.collection("notifications").createIndex({ userId: 1, createdAt: -1 }),
  ];
  await Promise.allSettled(jobs);
}
