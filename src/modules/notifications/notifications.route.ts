import { Router } from "express";
import { ObjectId } from "mongodb";

import { requireAuth } from "../../middleware/auth.js";
import { notificationsCollection } from "./notifications.model.js";

export const notificationsRouter = Router();

notificationsRouter.get("/", requireAuth, async (req, res) => {
  const notifications = await notificationsCollection
    .find({ userId: req.authUser!.id })
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();

  return res.json({ notifications });
});

notificationsRouter.patch("/:id/read", requireAuth, async (req, res) => {
  const id = typeof req.params.id === "string" ? req.params.id : undefined;
  if (!id || !ObjectId.isValid(id)) {
    return res.status(400).json({ error: { message: "Invalid notification id." } });
  }

  const result = await notificationsCollection.updateOne(
    { _id: new ObjectId(id), userId: req.authUser!.id },
    { $set: { readAt: new Date() } },
  );

  if (result.matchedCount === 0) {
    return res.status(404).json({ error: { message: "Notification not found." } });
  }

  return res.json({ ok: true });
});
