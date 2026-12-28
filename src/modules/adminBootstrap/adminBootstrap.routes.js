import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { getDB } from "../../config/db.js";

const router = Router();

function safeCompare(provided, expected) {
  if (
    typeof provided !== "string" ||
    typeof expected !== "string"
  ) {
    return false;
  }

  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);

  if (providedBuffer.length !== expectedBuffer.length) {
    return false;
  }

  return timingSafeEqual(providedBuffer, expectedBuffer);
}

router.post("/", async (req, res, next) => {
  try {
    const setupSecret = process.env.ADMIN_SETUP_SECRET;
    const authorizedEmail = String(
      process.env.ADMIN_SETUP_EMAIL || ""
    )
      .trim()
      .toLowerCase();

    const submittedSecret =
      req.get("x-admin-setup-secret") || "";

    const submittedEmail = String(
      req.body?.email || ""
    )
      .trim()
      .toLowerCase();

    // Validate server configuration
    if (
      !setupSecret ||
      setupSecret.length < 32 ||
      !authorizedEmail
    ) {
      return res.status(503).json({
        success: false,
        message: "Admin setup is not configured",
      });
    }

    // Validate secret
    if (!safeCompare(submittedSecret, setupSecret)) {
      return res.status(401).json({
        success: false,
        message: "Invalid setup authorization",
      });
    }

    // Only the configured email can become admin
    if (submittedEmail !== authorizedEmail) {
      return res.status(403).json({
        success: false,
        message: "Email is not authorized for setup",
      });
    }

    const users = getDB().collection("users");

    const user = await users.findOne({
      email: authorizedEmail,
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "Registered user not found",
      });
    }

    if (user.role === "admin") {
      return res.status(200).json({
        success: true,
        message: "User is already an admin",
        data: {
          email: user.email,
          role: user.role,
        },
      });
    }

    // Assign admin role
    await users.updateOne(
      {
        _id: user._id,
      },
      {
        $set: {
          role: "admin",
          updatedAt: new Date(),
        },
      }
    );

    // Verify update
    const updatedUser = await users.findOne(
      {
        _id: user._id,
      },
      {
        projection: {
          _id: 0,
          email: 1,
          role: 1,
        },
      }
    );

    if (updatedUser?.role !== "admin") {
      throw new Error(
        "Admin role update could not be verified"
      );
    }

    return res.status(200).json({
      success: true,
      message: "Admin role assigned successfully",
      data: updatedUser,
    });
  } catch (error) {
    next(error);
  }
});

export default router;