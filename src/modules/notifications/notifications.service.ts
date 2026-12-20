import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";
import { notificationsCollection, type Notification } from "./notifications.model.js";

export type NotifyInput = {
  userId: string;
  type: Notification["type"];
  title: string;
  message: string;
  href?: string;
};

/**
 * Best-effort notification writer. Notifications are ancillary to the primary
 * operation, so a failure here must never roll back or reject the main request.
 */
export async function notifyUser(input: NotifyInput): Promise<boolean> {
  try {
    if (!input.userId) return false;
    await notificationsCollection.insertOne({
      _id: new ObjectId(),
      userId: input.userId,
      type: input.type,
      title: input.title,
      message: input.message,
      ...(input.href ? { href: input.href } : {}),
      readAt: null,
      createdAt: new Date(),
    });
    return true;
  } catch {
    return false;
  }
}

/** Notify every admin account, skipping the actor when requested. */
export async function notifyAdmins(input: Omit<NotifyInput, "userId">, exceptUserId?: string) {
  try {
    const admins = await db
      .collection<{ id: string }>("user")
      .find({ role: "admin" })
      .project<{ id: string }>({ id: 1, _id: 0 })
      .toArray();

    const recipients = admins
      .map((admin) => admin.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0 && id !== exceptUserId);

    await Promise.all(recipients.map((userId) => notifyUser({ ...input, userId })));
  } catch {
    // Admin lookup is best-effort as well.
  }
}

export async function listUserNotifications(userId: string) {
  return notificationsCollection
    .find({ userId })
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();
}

export async function markNotificationRead(userId: string, id: string) {
  if (!ObjectId.isValid(id)) throw new Error("Invalid notification id.");
  const result = await notificationsCollection.updateOne(
    { _id: new ObjectId(id), userId },
    { $set: { readAt: new Date() } },
  );
  if (result.matchedCount === 0) throw new Error("Notification not found.");
  return true;
}

export async function markAllNotificationsRead(userId: string) {
  await notificationsCollection.updateMany(
    { userId, readAt: null },
    { $set: { readAt: new Date() } },
  );
  return true;
}
