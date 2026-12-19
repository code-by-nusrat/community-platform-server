import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";

export interface Notification {
  _id: ObjectId;
  userId: string;
  type: string;
  title: string;
  message: string;
  readAt: Date | null;
  createdAt: Date;
}

export const notificationsCollection = db.collection<Notification>("notifications");
