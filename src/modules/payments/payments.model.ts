
import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";

export type PaymentMethod = "stripe";

export type PaymentStatus =
  | "pending"
  | "paid"
  | "failed"
  | "refunded";

export interface Payment {
  _id: ObjectId;
  orderId: string;
  transactionId: string;
  amount: number;
  method: PaymentMethod;
  status: PaymentStatus;
  gatewayResponse?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;

  // Prevents duplicate payment-success notifications.
  paymentSuccessNotifiedAt?: Date;
}

export const paymentsCollection =
  db.collection<Payment>("payments");

let indexesReady: Promise<unknown> | null = null;

export function ensurePaymentIndexes() {
  indexesReady ??= Promise.all([
    paymentsCollection.createIndex(
      { transactionId: 1 },
      { unique: true },
    ),

    paymentsCollection.createIndex(
      { orderId: 1 },
      {
        unique: true,
        partialFilterExpression: {
          status: "paid",
        },
      },
    ),

    paymentsCollection.createIndex({
      createdAt: -1,
    }),
  ]).catch((error) => {
    indexesReady = null;
    throw error;
  });

  return indexesReady;
}
