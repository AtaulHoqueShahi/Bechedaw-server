import { Router } from "express";
import { ObjectId } from "mongodb";
import { col } from "../../utils/helpers.js";
import { asyncHandler, ok } from "../../utils/apiError.js";
import { authenticate, requireAdmin, requireApprovedSeller } from "../../middleware/auth.js";

const r = Router();
const monthKey = { $dateToString: { format: "%Y-%m", date: "$createdAt" } };

r.get("/admin", authenticate, requireAdmin, asyncHandler(async (req, res) => {
  const since6m = new Date(); since6m.setMonth(since6m.getMonth() - 6);
  const [users, listings, orders, monthlyOrders, monthlyListings, monthlyRevenue, popularCats, listingStatus, paymentAgg, sellerApps] = await Promise.all([
    col("users").aggregate([
      { $group: { _id: null,
        totalUsers: { $sum: 1 },
        totalSellers: { $sum: { $cond: [{ $eq: ["$role", "seller"] }, 1, 0] } },
        pendingSellers: { $sum: { $cond: [{ $eq: ["$sellerStatus", "pending"] }, 1, 0] } },
        approvedSellers: { $sum: { $cond: [{ $and: [{ $eq: ["$role", "seller"] }, { $eq: ["$sellerStatus", "approved"] }] }, 1, 0] } },
      } },
    ]).toArray(),
    col("listings").countDocuments({ status: { $ne: "deleted" } }),
    col("orders").countDocuments({}),
    col("orders").aggregate([
      { $match: { createdAt: { $gte: since6m } } },
      { $group: { _id: monthKey, count: { $sum: 1 } } }, { $sort: { _id: 1 } },
    ]).toArray(),
    col("listings").aggregate([
      { $match: { createdAt: { $gte: since6m }, status: { $ne: "deleted" } } },
      { $group: { _id: monthKey, count: { $sum: 1 } } }, { $sort: { _id: 1 } },
    ]).toArray(),
    col("orders").aggregate([
      { $match: { paymentStatus: "paid", createdAt: { $gte: since6m } } },
      { $group: { _id: monthKey, revenue: { $sum: "$amount" }, count: { $sum: 1 } } }, { $sort: { _id: 1 } },
    ]).toArray(),
    col("listings").aggregate([
      { $match: { status: { $in: ["approved", "active"] } } },
      { $group: { _id: "$categoryId", count: { $sum: 1 } } },
      { $sort: { count: -1 } }, { $limit: 6 },
      { $lookup: { from: "categories", localField: "_id", foreignField: "_id", as: "category" } },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
      { $project: { _id: 0, categoryId: { $toString: "$_id" }, name: "$category.name", count: 1 } },
    ]).toArray(),
    col("listings").aggregate([
      { $match: { status: { $ne: "deleted" } } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).toArray(),
    col("orders").aggregate([
      { $match: { paymentStatus: "paid" } },
      { $group: { _id: null, totalRevenue: { $sum: "$amount" }, paidOrders: { $sum: 1 } } },
    ]).toArray(),
    col("sellerApplications").aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).toArray(),
  ]);
  const u = users[0] || {};
  ok(res, 200, "Admin analytics", { data: {
    totalUsers: u.totalUsers || 0, totalSellers: u.totalSellers || 0,
    pendingSellers: u.pendingSellers || 0, approvedSellers: u.approvedSellers || 0,
    totalListings: listings, totalOrders: orders,
    totalRevenue: paymentAgg[0]?.totalRevenue || 0, paidOrders: paymentAgg[0]?.paidOrders || 0,
    monthlyOrders, monthlyListings, monthlyRevenue, popularCategories: popularCats,
    listingStatusDistribution: listingStatus,
    sellerApplicationStatus: sellerApps,
  } });
}));

r.get("/seller", authenticate, requireApprovedSeller, asyncHandler(async (req, res) => {
  const sid = new ObjectId(req.user.id);
  const since6m = new Date(); since6m.setMonth(since6m.getMonth() - 6);
  const [byStatus, sales, pendingShip, monthly] = await Promise.all([
    col("listings").aggregate([
      { $match: { sellerId: sid, status: { $ne: "deleted" } } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]).toArray(),
    col("orders").aggregate([
      { $match: { sellerId: sid, paymentStatus: "paid" } },
      { $group: { _id: null, totalOrders: { $sum: 1 }, totalRevenue: { $sum: "$amount" } } },
    ]).toArray(),
    col("orders").countDocuments({ sellerId: sid, status: "confirmed", paymentStatus: "paid" }),
    col("orders").aggregate([
      { $match: { sellerId: sid, paymentStatus: "paid", createdAt: { $gte: since6m } } },
      { $group: { _id: monthKey, revenue: { $sum: "$amount" }, count: { $sum: 1 } } }, { $sort: { _id: 1 } },
    ]).toArray(),
  ]);
  const dist = Object.fromEntries(byStatus.map((s) => [s._id, s.count]));
  const recentOrders = await col("orders").find({ sellerId: sid }).sort({ createdAt: -1 }).limit(5).toArray();
  ok(res, 200, "Seller analytics", { data: {
    totalListings: Object.values(dist).reduce((a, b) => a + b, 0),
    activeListings: (dist.approved || 0) + (dist.active || 0),
    pendingListings: dist.pending || 0,
    soldListings: dist.sold || 0,
    rejectedListings: dist.rejected || 0,
    totalOrdersReceived: sales[0]?.totalOrders || 0,
    totalRevenue: sales[0]?.totalRevenue || 0,
    pendingShipments: pendingShip,
    monthlySales: monthly,
    recentOrders: recentOrders.map((o) => ({ ...o, _id: String(o._id), id: String(o._id), buyerId: String(o.buyerId), sellerId: String(o.sellerId), listingId: String(o.listingId) })),
  } });
}));

r.get("/user", authenticate, asyncHandler(async (req, res) => {
  const uid = new ObjectId(req.user.id);
  const [agg] = await col("orders").aggregate([
    { $match: { buyerId: uid } },
    { $group: { _id: null, totalOrders: { $sum: 1 }, totalSpent: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, "$amount", 0] } } } },
  ]).toArray();
  const user = await col("users").findOne({ _id: uid });
  const recentOrders = await col("orders").find({ buyerId: uid }).sort({ createdAt: -1 }).limit(5).toArray();
  const recentReviews = await col("reviews").find({ reviewerId: uid }).sort({ createdAt: -1 }).limit(5).toArray();
  ok(res, 200, "Buyer analytics", { data: {
    totalOrders: agg?.totalOrders || 0,
    totalSpent: agg?.totalSpent || 0,
    wishlistCount: (user?.wishlist || []).length,
    recentOrders: recentOrders.map((o) => ({ ...o, _id: String(o._id), id: String(o._id), buyerId: String(o.buyerId), sellerId: String(o.sellerId), listingId: String(o.listingId) })),
    recentReviews: recentReviews.map((o) => ({ ...o, _id: String(o._id), id: String(o._id), orderId: String(o.orderId), reviewerId: String(o.reviewerId), sellerId: String(o.sellerId), listingId: String(o.listingId) })),
  } });
}));

export default r;
