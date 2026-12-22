import type { Request, Response } from "express";

import {
  getEmailPreferences,
  isEmailDeliveryConfigured,
  updateEmailPreferences,
} from "./email.service.js";

export async function getMyEmailPreferencesHandler(req: Request, res: Response) {
  try {
    const preferences = await getEmailPreferences(req.authUser!.id);
    return res.json({ preferences, smtpConfigured: isEmailDeliveryConfigured() });
  } catch {
    return res.status(500).json({ error: { message: "Could not load email preferences." } });
  }
}

export async function updateMyEmailPreferencesHandler(req: Request, res: Response) {
  try {
    const body = req.body ?? {};
    if (typeof body !== "object" || Array.isArray(body)) {
      return res.status(400).json({ error: { message: "Invalid preferences payload." } });
    }
    const preferences = await updateEmailPreferences(req.authUser!.id, body);
    return res.json({ preferences, message: "Email preferences updated." });
  } catch {
    return res.status(500).json({ error: { message: "Could not update email preferences." } });
  }
}
