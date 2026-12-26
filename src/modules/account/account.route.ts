import { Router } from "express";

import { db } from "../../config/db.js";
import { isUserSuspended, requireAuth, userLookup } from "../../middleware/auth.js";

const router = Router();

// Fresh MongoDB-backed account status for the signed-in user (any role).
// Never relies on JWT claims, so bans and suspensions take effect immediately.
router.get("/status", requireAuth, async (req, res, next) => {
  try {
    const record = await db
      .collection<{ isBanned?: boolean; suspendedUntil?: Date | string | null }>("user")
      .findOne(userLookup(req.authUser!.id) as never);

    if (!record || record.isBanned === true) {
      return res.status(403).json({
        error: { message: "Your account has been blocked. Please contact support." },
      });
    }

    const suspendedUntil =
      record.suspendedUntil instanceof Date
        ? record.suspendedUntil.toISOString()
        : typeof record.suspendedUntil === "string" &&
            !Number.isNaN(Date.parse(record.suspendedUntil))
          ? new Date(record.suspendedUntil).toISOString()
          : null;

    const suspensionActive = isUserSuspended({
      ...req.authUser!,
      suspendedUntil,
    });

    return res.json({
      isBanned: false,
      suspendedUntil,
      suspensionActive,
      serverTime: new Date().toISOString(),
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
