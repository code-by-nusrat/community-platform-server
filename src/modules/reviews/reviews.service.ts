import { ObjectId } from "mongodb";

import type { AuthUser } from "../../middleware/auth.js";
import { ordersCollection } from "../orders/orders.model.js";
import { ensureReviewIndexes, reviewsCollection, type Review } from "./reviews.model.js";

type CreateReviewInput = {
  orderId: string;
  rating: number;
  comment: string;
};

export async function createReview(buyer: AuthUser, input: CreateReviewInput) {
  await ensureReviewIndexes();

  if (!ObjectId.isValid(input.orderId)) {
    throw new Error("Invalid order id.");
  }

  const order = await ordersCollection.findOne({
    _id: new ObjectId(input.orderId),
    buyerId: buyer.id,
  });

  if (!order) {
    throw new Error("Order not found.");
  }
  if (order.status !== "delivered") {
    throw new Error("Only delivered orders can be reviewed.");
  }

  const existing = await reviewsCollection.findOne({ orderId: input.orderId });
  if (existing) {
    throw new Error("You have already reviewed this order.");
  }

  const doc: Omit<Review, "_id"> = {
    orderId: input.orderId,
    reviewerId: buyer.id,
    sellerId: order.sellerId,
    listingId: order.listingId,
    rating: input.rating,
    comment: input.comment,
    createdAt: new Date(),
  };

  const result = await reviewsCollection.insertOne(doc as Review);
  return reviewsCollection.findOne({ _id: result.insertedId });
}

export async function listMyReviews(reviewerId: string) {
  await ensureReviewIndexes();
  return reviewsCollection.find({ reviewerId }).sort({ createdAt: -1 }).toArray();
}

export async function findReviewForOrder(reviewerId: string, orderId: string) {
  await ensureReviewIndexes();
  return reviewsCollection.findOne({ reviewerId, orderId });
}
