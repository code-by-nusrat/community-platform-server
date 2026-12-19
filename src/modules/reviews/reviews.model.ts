import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";

export interface Review {
  _id: ObjectId;
  /** Stored as a hex string so the unique index enforces one review per order. */
  orderId: string;
  reviewerId: string;
  sellerId: string;
  listingId: string;
  rating: number;
  comment: string;
  createdAt: Date;
}

export const reviewsCollection = db.collection<Review>("reviews");

let indexesReady: Promise<unknown> | null = null;

export function ensureReviewIndexes() {
  indexesReady ??= reviewsCollection
    .createIndex({ orderId: 1 }, { unique: true })
    .catch(() => undefined);
  return indexesReady;
}
