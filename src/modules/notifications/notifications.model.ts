import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";

export type NotificationType =
  | "application"
  | "listing"
  | "order"
  | "payment"
  | "review"
  | "system";

export interface Notification {
  _id: ObjectId;
  userId: string;
  /** Kept as a string so legacy notification types (e.g. seller_application_approved) still work. */
  type: NotificationType | (string & {});
  title: string;
  message: string;
  href?: string;
  readAt: Date | null;
  createdAt: Date;
}

export const notificationsCollection = db.collection<Notification>("notifications");
