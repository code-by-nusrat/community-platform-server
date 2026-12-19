import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";

export type SellerApplicationStatus = "pending" | "approved" | "rejected";

export interface SellerApplication {
  _id: ObjectId;
  userId: string;
  userEmail: string;
  userName: string;
  businessName: string;
  description: string;
  documentUrl: string;
  status: SellerApplicationStatus;
  reviewNote?: string;
  reviewedBy?: string;
  createdAt: Date;
  updatedAt: Date;
  reviewedAt?: Date;
}

export const sellerApplicationsCollection = db.collection<SellerApplication>("sellerApplications");
