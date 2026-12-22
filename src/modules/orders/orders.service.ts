import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";
import type { AuthUser } from "../../middleware/auth.js";
import { sendUserEmail } from "../email/email.service.js";
import { listingsCollection } from "../listings/listings.model.js";
import { notifyUser } from "../notifications/notifications.service.js";
import { reviewsCollection } from "../reviews/reviews.model.js";
import { ordersCollection, type Order } from "./orders.model.js";

type CreateOrderInput = {
  listingId: string;
  shippingAddress: string;
};

let indexesReady: Promise<unknown> | null = null;

function ensureIndexes() {
  indexesReady ??= Promise.all([
    ordersCollection.createIndex({ buyerId: 1, createdAt: -1 }),
    ordersCollection.createIndex({ sellerId: 1, createdAt: -1 }),
  ]).catch(() => undefined);
  return indexesReady;
}

export async function createOrder(buyer: AuthUser, input: CreateOrderInput) {
  await ensureIndexes();

  if (!ObjectId.isValid(input.listingId)) {
    throw new Error("Invalid listing id.");
  }

  const listing = await listingsCollection.findOne({
    _id: new ObjectId(input.listingId),
  });
  if (!listing) {
    throw new Error("Listing not found.");
  }

  const seller = await db
    .collection<{ id: string; name?: string }>("user")
    .findOne({ id: listing.sellerId });

  const now = new Date();
  const doc: Omit<Order, "_id"> = {
    buyerId: buyer.id,
    sellerId: listing.sellerId,
    listingId: listing._id.toHexString(),
    amount: listing.price,
    status: "pending",
    paymentStatus: "unpaid",
    shippingAddress: input.shippingAddress,
    listingTitle: listing.title,
    listingImage: listing.images[0],
    sellerName: seller?.name,
    buyerName: buyer.name,
    buyerEmail: buyer.email,
    timeline: [{ status: "pending", note: "Order placed by buyer.", at: now }],
    createdAt: now,
    updatedAt: now,
  };

  const result = await ordersCollection.insertOne(doc as Order);
  const created = await ordersCollection.findOne({ _id: result.insertedId });
  await Promise.all([
    notifyUser({ userId: listing.sellerId, type: "order", title: "New order received", message: `A buyer placed an order for "${listing.title}".`, href: "/dashboard/seller/sales" }).catch(() => undefined),
    sendUserEmail({
      userId: buyer.id,
      category: "order_confirmation",
      subject: `Order received for ${listing.title}`,
      greeting: buyer.name,
      lines: [
        `Your order for "${listing.title}" has been placed.`,
        `Amount: BDT ${listing.price.toLocaleString("en-BD")}.`,
        "Complete your payment to confirm the order. Once paid, your PDF receipt will be available in your orders.",
      ],
      ctaLabel: "View order",
      ctaHref: `/dashboard/user/orders/${result.insertedId.toHexString()}`,
    }).catch(() => false),
    sendUserEmail({
      userId: listing.sellerId,
      category: "order_confirmation",
      subject: `New order for ${listing.title}`,
      lines: [
        `A buyer placed an order for "${listing.title}".`,
        `Amount: BDT ${listing.price.toLocaleString("en-BD")}.`,
        "The order is awaiting payment before shipment.",
      ],
      ctaLabel: "View sales",
      ctaHref: "/dashboard/seller/sales",
    }).catch(() => false),
  ]);
  return created;
}

export async function listMyOrders(buyerId: string) {
  await ensureIndexes();
  return ordersCollection.find({ buyerId }).sort({ createdAt: -1 }).toArray();
}

async function attachBuyerNames(orders: Order[]) {
  const missingIds = [...new Set(orders.filter((o) => !o.buyerName).map((o) => o.buyerId).filter(Boolean))];
  if (missingIds.length === 0) return orders;
  const users = await db
    .collection<{ id: string; name?: string; email?: string }>("user")
    .find({ id: { $in: missingIds } } as never)
    .project({ id: 1, name: 1, email: 1, _id: 0 })
    .toArray();
  const byId = new Map(users.map((u) => [u.id, u]));
  return orders.map((order) => {
    const u = byId.get(order.buyerId);
    return u ? { ...order, buyerName: order.buyerName ?? u.name, buyerEmail: order.buyerEmail ?? u.email } : order;
  });
}

export async function listSellerSales(sellerId: string) {
  await ensureIndexes();
  const orders = await ordersCollection.find({ sellerId }).sort({ createdAt: -1 }).toArray();
  return attachBuyerNames(orders);
}

export async function getSellerSummary(sellerId: string) {
  await ensureIndexes();
  const [sales, listings] = await Promise.all([
    listSellerSales(sellerId),
    (await import("../listings/listings.model.js")).listingsCollection
      .find({ sellerId })
      .toArray(),
  ]);

  const totalRevenue = sales
    .filter((order) => order.paymentStatus === "paid" && order.status !== "cancelled" && order.status !== "refunded")
    .reduce((sum, order) => sum + order.amount, 0);

  return {
    totalListings: listings.length,
    activeListings: listings.filter((l) => l.status === "active" || l.status === "approved").length,
    pendingListings: listings.filter((l) => l.status === "pending").length,
    soldListings: listings.filter((l) => l.status === "sold").length,
    totalOrdersReceived: sales.length,
    totalSalesRevenue: totalRevenue,
    pendingShipments: sales.filter((o) => o.status === "confirmed" && o.paymentStatus === "paid").length,
    recentOrders: sales.slice(0, 5),
  };
}

export async function findMyOrder(buyerId: string, orderId: string) {
  if (!ObjectId.isValid(orderId)) {
    throw new Error("Invalid order id.");
  }
  const order = await ordersCollection.findOne({
    _id: new ObjectId(orderId),
    buyerId,
  });
  if (!order) {
    throw new Error("Order not found.");
  }
  return order;
}

/**
 * Simulated payment confirmation. A real marketplace would replace this with a
 * payment gateway webhook; keeping it buyer-scoped makes the order flow testable
 * end to end without storing any payment credentials.
 */
export async function markOrderPaid(buyerId: string, orderId: string) {
  const order = await findMyOrder(buyerId, orderId);
  if (order.paymentStatus !== "unpaid" || order.status !== "pending") {
    throw new Error("This order can no longer be paid.");
  }

  const now = new Date();
  await ordersCollection.updateOne(
    { _id: order._id, buyerId },
    {
      $set: { paymentStatus: "paid", status: "confirmed", updatedAt: now },
      $push: {
        timeline: {
          status: "confirmed",
          note: "Payment received. Order confirmed.",
          at: now,
        },
      },
    },
  );

  return ordersCollection.findOne({ _id: order._id });
}

/** Seller-side transition; only the seller who owns the order (or an admin) may ship it. */
export async function markOrderShipped(user: AuthUser, orderId: string) {
  if (!ObjectId.isValid(orderId)) {
    throw new Error("Invalid order id.");
  }

  const order = await ordersCollection.findOne({ _id: new ObjectId(orderId) });
  if (!order) {
    throw new Error("Order not found.");
  }
  if (order.sellerId !== user.id && user.role !== "admin") {
    throw new Error("You do not have access to this order.");
  }
  if (order.paymentStatus !== "paid" || order.status !== "confirmed") {
    throw new Error("Only paid and confirmed orders can be shipped.");
  }

  const now = new Date();
  await ordersCollection.updateOne(
    { _id: order._id },
    {
      $set: { status: "shipped", updatedAt: now },
      $push: {
        timeline: {
          status: "shipped",
          note: "Seller shipped the item.",
          at: now,
        },
      },
    },
  );

  return ordersCollection.findOne({ _id: order._id });
}

export async function markOrderDelivered(buyerId: string, orderId: string) {
  const order = await findMyOrder(buyerId, orderId);
  if (order.status !== "shipped") {
    throw new Error("Only shipped orders can be marked as delivered.");
  }

  const now = new Date();
  await ordersCollection.updateOne(
    { _id: order._id, buyerId },
    {
      $set: { status: "delivered", updatedAt: now },
      $push: {
        timeline: { status: "delivered", note: "Buyer confirmed delivery.", at: now },
      },
    },
  );

  return ordersCollection.findOne({ _id: order._id });
}

export async function getOrderSummary(buyerId: string) {
  const [orders, wishlistCount, totalReviews, recentReviews] = await Promise.all([
    listMyOrders(buyerId),
    db.collection("wishlist").countDocuments({ userId: buyerId }),
    reviewsCollection.countDocuments({ reviewerId: buyerId }),
    reviewsCollection
      .find({ reviewerId: buyerId })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray(),
  ]);

  const totalSpent = orders
    .filter(
      (order) =>
        order.paymentStatus === "paid" &&
        order.status !== "cancelled" &&
        order.status !== "refunded",
    )
    .reduce((sum, order) => sum + order.amount, 0);

  return {
    totalOrders: orders.length,
    totalSpent,
    wishlistCount,
    totalReviews,
    recentOrders: orders.slice(0, 5),
    recentReviews,
  };
}

export async function getOrderReceipt(buyerId: string, orderId: string) {
  const order = await findMyOrder(buyerId, orderId);
  if (order.paymentStatus !== "paid") {
    throw new Error("Receipts are only available for paid orders.");
  }
  return {
    order,
    receiptNumber: `BCK-${order._id.toHexString().slice(-8).toUpperCase()}`,
    issuedAt: new Date(),
  };
}



