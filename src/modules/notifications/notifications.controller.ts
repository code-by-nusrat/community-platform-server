import type { Request, Response } from "express";

import {
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "./notifications.service.js";

function fail(res: Response, error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  const status = message.includes("not found") ? 404 : message.includes("Invalid") ? 400 : 500;
  if (status >= 500) console.error("[notifications]", message);
  return res.status(status).json({ error: { message: status >= 500 ? fallback : message } });
}

export async function listNotificationsHandler(req: Request, res: Response) {
  try {
    const notifications = await listUserNotifications(req.authUser!.id);
    return res.json({ notifications });
  } catch (error) {
    return fail(res, error, "Could not load notifications.");
  }
}

export async function markNotificationReadHandler(req: Request, res: Response) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    await markNotificationRead(req.authUser!.id, id);
    return res.json({ message: "Notification marked as read." });
  } catch (error) {
    return fail(res, error, "Could not update the notification.");
  }
}

export async function markAllNotificationsReadHandler(req: Request, res: Response) {
  try {
    await markAllNotificationsRead(req.authUser!.id);
    return res.json({ message: "All notifications marked as read." });
  } catch (error) {
    return fail(res, error, "Could not update notifications.");
  }
}
