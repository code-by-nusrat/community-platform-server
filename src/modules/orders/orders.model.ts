import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "refunded";

export type PaymentStatus = "unpaid" | "paid" | "failed" | "refunded";

export interface OrderTimelineEntry {
  status: OrderStatus;
  note?: string;
  at: Date;
}

export interface Order {
  _id: ObjectId;
  buyerId: string;
  sellerId: string;
  listingId: string;
  amount: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  shippingAddress: string;
  /** Denormalised snapshots so buyer-side views do not depend on listing availability. */
  listingTitle: string;
  listingImage?: string;
  sellerName?: string;
  buyerName?: string;
  buyerEmail?: string;
  timeline: OrderTimelineEntry[];
  createdAt: Date;
  updatedAt: Date;
}

export const ordersCollection = db.collection<Order>("orders");
