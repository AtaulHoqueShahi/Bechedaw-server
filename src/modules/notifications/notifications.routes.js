import { Router } from "express";
import { ObjectId } from "mongodb";
import { col, serialize, requireId } from "../../utils/helpers.js";
import { asyncHandler, ok } from "../../utils/apiError.js";
import { authenticate } from "../../middleware/auth.js";

const r = Router();
r.get("/mine", authenticate, asyncHandler(async (req, res) => {
  const docs = await col("notifications").find({ userId: new ObjectId(req.user.id) })
    .sort({ createdAt: -1 }).limit(50).toArray();
  ok(res, 200, "Notifications", { data: docs.map(serialize) });
}));
r.patch("/:id/read", authenticate, asyncHandler(async (req, res) => {
  const id = requireId(req.params.id, "Notification");
  await col("notifications").updateOne({ _id: id, userId: new ObjectId(req.user.id) }, { $set: { isRead: true } });
  ok(res, 200, "Notification marked as read");
}));
r.patch("/read-all", authenticate, asyncHandler(async (req, res) => {
  await col("notifications").updateMany({ userId: new ObjectId(req.user.id) }, { $set: { isRead: true } });
  ok(res, 200, "All notifications marked as read");
}));
export default r;
