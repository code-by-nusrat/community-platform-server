// import { MongoServerError, ObjectId } from "mongodb";

// import { db } from "../../config/db.js";
// import type { AuthUser } from "../../middleware/auth.js";
// import { ForbiddenError } from "../../middleware/rbac.js";
// import { sendUserEmail } from "../email/email.service.js";
// import { listingsCollection } from "../listings/listings.model.js";
// import { notifyUser } from "../notifications/notifications.service.js";
// import { paymentsCollection } from "../payments/payments.model.js";
// import { reviewsCollection } from "../reviews/reviews.model.js";
// import { ordersCollection, type Order } from "./orders.model.js";

// type CreateOrderInput = {
//   listingId: string;
//   shippingAddress: string;
// };

// /** How long an unpaid pending order reserves a unique listing before being released. */
// export const PENDING_ORDER_TTL_MS = 30 * 60 * 1000;

// let indexesReady: Promise<unknown> | null = null;

// function ensureIndexes() {
//   indexesReady ??= Promise.all([
//     ordersCollection.createIndex({ buyerId: 1, createdAt: -1 }),
//     ordersCollection.createIndex({ sellerId: 1, createdAt: -1 }),
//     // One active order per unique listing, enforced atomically by MongoDB.
//     // Cancelled/refunded orders stay in history without blocking the listing.
//     ordersCollection.createIndex(
//       { listingId: 1 },
//       {
//         unique: true,
//         partialFilterExpression: {
//           status: { $in: ["pending", "confirmed", "shipped", "delivered"] },
//         },
//       },
//     ),
//   ]).catch(() => undefined);
//   return indexesReady;
// }

// /**
//  * Service-level purchase permission check (defence in depth behind requireBuyer).
//  * Keeps role/sellerStatus enforcement tied to the DB-backed AuthUser resolved by requireAuth.
//  */
// export function assertCanBuyerPurchase(buyer: AuthUser) {
//   if (buyer.role === "admin") {
//     throw new ForbiddenError("Administrators cannot purchase products.");
//   }
//   if (buyer.role === "seller" && buyer.sellerStatus !== "approved") {
//     throw new ForbiddenError("Only approved sellers can purchase products.");
//   }
// }

// function toOrderId(id: unknown) {
//   return id instanceof ObjectId ? id.toHexString() : String(id);
// }


// export async function releaseStaleOrdersForListing(listingId: string) {
//   const stale = await ordersCollection
//     .find({
//       listingId,
//       status: "pending",
//       paymentStatus: "unpaid",
//       createdAt: { $lt: new Date(Date.now() - PENDING_ORDER_TTL_MS) },
//     })
//     .toArray();

//   const now = new Date();
//   for (const order of stale) {
//     await ordersCollection.updateOne(
//       { _id: order._id, status: "pending", paymentStatus: "unpaid" },
//       {
//         $set: { status: "cancelled", updatedAt: now },
//         $push: {
//           timeline: {
//             status: "cancelled",
//             note: "Order cancelled because checkout expired.",
//             at: now,
//           },
//         },
//       },
//     );

//     await paymentsCollection.updateMany(
//       { orderId: toOrderId(order._id), status: "pending" },
//       {
//         $set: {
//           status: "failed",
//           updatedAt: now,
//           "gatewayResponse.reason": "checkout_expired",
//         },
//       },
//     );
//   }
// }

// /** Release a pending order when its payment fails or its Stripe checkout expires. */
// export async function cancelPendingOrderForFailedPayment(orderId: string) {
//   if (!ObjectId.isValid(orderId)) return;

//   const now = new Date();
//   await ordersCollection.updateOne(
//     {
//       _id: new ObjectId(orderId),
//       status: "pending",
//       paymentStatus: "unpaid",
//     },
//     {
//       $set: { status: "cancelled", updatedAt: now },
//       $push: {
//         timeline: {
//           status: "cancelled",
//           note: "Order cancelled after payment failure or checkout expiration.",
//           at: now,
//         },
//       },
//     },
//   );
// }


// export async function createOrder(buyer: AuthUser, input: CreateOrderInput) {
//   assertCanBuyerPurchase(buyer);

//   await ensureIndexes();

//   if (!ObjectId.isValid(input.listingId)) {
//     throw new Error("Invalid listing id.");
//   }

//   const listing = await listingsCollection.findOne({
//     _id: new ObjectId(input.listingId),
//   });

//   if (!listing) {
//     throw new Error("Listing not found.");
//   }

//   const listingId = listing._id.toHexString();
//   await releaseStaleOrdersForListing(listingId);

//   if (!["approved", "active"].includes(listing.status)) {
//     throw new Error("This listing is not available for purchase.");
//   }

//   if (listing.sellerId === buyer.id) {
//     throw new Error("You cannot purchase your own listing.");
//   }

//   const seller = await db
//     .collection<{
//       id?: string;
//       _id?: ObjectId;
//       name?: string;
//       role?: string;
//       sellerStatus?: string;
//       isBanned?: boolean;
//     }>("user")
//     .findOne({
//       $or: [
//         { id: listing.sellerId },
//         ...(ObjectId.isValid(listing.sellerId)
//           ? [{ _id: new ObjectId(listing.sellerId) }]
//           : []),
//       ],
//     } as never);

//   if (
//     !seller ||
//     seller.isBanned === true ||
//     seller.role !== "seller" ||
//     seller.sellerStatus !== "approved"
//   ) {
//     throw new Error("This listing is not available for purchase.");
//   }

//   const now = new Date();

//   const doc: Omit<Order, "_id"> = {
//     buyerId: buyer.id,
//     sellerId: listing.sellerId,
//     listingId: listing._id.toHexString(),
//     amount: listing.price,
//     status: "pending",
//     paymentStatus: "unpaid",
//     shippingAddress: input.shippingAddress,
//     listingTitle: listing.title,
//     listingImage: listing.images[0],
//     sellerName: seller.name,
//     buyerName: buyer.name,
//     buyerEmail: buyer.email,
//     timeline: [
//       {
//         status: "pending",
//         note: "Order placed by user.",
//         at: now,
//       },
//     ],
//     createdAt: now,
//     updatedAt: now,
//   };

//   let result;
//   try {
//     // The partial unique index on active orders is the atomic guard against
//     // two buyers reserving the same listing at the same time.
//     result = await ordersCollection.insertOne(doc as Order);
//   } catch (error) {
//     if (error instanceof MongoServerError && error.code === 11000) {
//       throw new Error("This listing is no longer available for purchase.");
//     }
//     throw error;
//   }

//   const created = await ordersCollection.findOne({
//     _id: result.insertedId,
//   });

//   if (!created) {
//     throw new Error("Could not place the order.");
//   }

//   await Promise.all([
//     notifyUser({
//       userId: listing.sellerId,
//       type: "order",
//       title: "New order received",
//       message: `A user placed an order for "${listing.title}".`,
//       href: "/dashboard/seller/sales",
//     }).catch(() => undefined),

//     sendUserEmail({
//       userId: buyer.id,
//       category: "order_confirmation",
//       subject: `Order received for ${listing.title}`,
//       greeting: buyer.name,
//       lines: [
//         `Your order for "${listing.title}" has been placed.`,
//         `Amount: BDT ${listing.price.toLocaleString("en-BD")}.`,
//         "Complete your payment to confirm the order. Once paid, your PDF receipt will be available in your orders.",
//       ],
//       ctaLabel: "View order",
//       ctaHref: `/dashboard/user/orders/${result.insertedId.toHexString()}`,
//     }).catch(() => false),

//     sendUserEmail({
//       userId: listing.sellerId,
//       category: "order_confirmation",
//       subject: `New order for ${listing.title}`,
//       lines: [
//         `A user placed an order for "${listing.title}".`,
//         `Amount: BDT ${listing.price.toLocaleString("en-BD")}.`,
//         "The order is awaiting payment before shipment.",
//       ],
//       ctaLabel: "View sales",
//       ctaHref: "/dashboard/seller/sales",
//     }).catch(() => false),
//   ]);

//   return created;
// }


// export async function listMyOrders(buyerId: string) {
//   await ensureIndexes();
//   return ordersCollection.find({ buyerId }).sort({ createdAt: -1 }).toArray();
// }

// async function attachBuyerNames(orders: Order[]) {
//   const missingIds = [...new Set(orders.filter((o) => !o.buyerName).map((o) => o.buyerId).filter(Boolean))];
//   if (missingIds.length === 0) return orders;
//   const users = await db
//     .collection<{ id: string; name?: string; email?: string }>("user")
//     .find({ id: { $in: missingIds } } as never)
//     .project({ id: 1, name: 1, email: 1, _id: 0 })
//     .toArray();
//   const byId = new Map(users.map((u) => [u.id, u]));
//   return orders.map((order) => {
//     const u = byId.get(order.buyerId);
//     return u ? { ...order, buyerName: order.buyerName ?? u.name, buyerEmail: order.buyerEmail ?? u.email } : order;
//   });
// }

// export async function listSellerSales(sellerId: string) {
//   await ensureIndexes();
//   const orders = await ordersCollection.find({ sellerId }).sort({ createdAt: -1 }).toArray();
//   return attachBuyerNames(orders);
// }

// export async function getSellerSummary(sellerId: string) {
//   await ensureIndexes();
//   const paidRevenueMatch = {
//     sellerId,
//     paymentStatus: "paid",
//     status: { $nin: ["cancelled", "refunded"] },
//   };

//   const [listingAgg, orderAgg, revenueAgg, monthlyRevenue, monthlyOrders, listingStatusDistribution, popularCategories, recentOrders, pendingShipmentsAgg] =
//     await Promise.all([
//       listingsCollection
//         .aggregate([
//           { $match: { sellerId } },
//           { $group: { _id: "$status", count: { $sum: 1 } } },
//         ])
//         .toArray(),
//       ordersCollection
//         .aggregate([
//           { $match: { sellerId } },
//           {
//             $group: {
//               _id: null,
//               totalOrdersReceived: { $sum: 1 },
//             },
//           },
//         ])
//         .toArray(),
//       ordersCollection
//         .aggregate([
//           { $match: paidRevenueMatch },
//           { $group: { _id: null, totalSalesRevenue: { $sum: "$amount" } } },
//         ])
//         .toArray(),
//       ordersCollection
//         .aggregate([
//           { $match: paidRevenueMatch },
//           {
//             $group: {
//               _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
//               revenue: { $sum: "$amount" },
//             },
//           },
//           { $sort: { _id: 1 } },
//           { $project: { _id: 0, month: "$_id", revenue: 1 } },
//         ])
//         .toArray(),
//       ordersCollection
//         .aggregate([
//           { $match: { sellerId } },
//           {
//             $group: {
//               _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
//               count: { $sum: 1 },
//             },
//           },
//           { $sort: { _id: 1 } },
//           { $project: { _id: 0, month: "$_id", count: 1 } },
//         ])
//         .toArray(),
//       listingsCollection
//         .aggregate([
//           { $match: { sellerId } },
//           { $group: { _id: "$status", count: { $sum: 1 } } },
//           { $project: { _id: 0, status: "$_id", count: 1 } },
//           { $sort: { status: 1 } },
//         ])
//         .toArray(),
//       listingsCollection
//         .aggregate([
//           { $match: { sellerId } },
//           { $group: { _id: "$categoryId", count: { $sum: 1 } } },
//           { $sort: { count: -1 } },
//           { $limit: 8 },
//           {
//             $lookup: {
//               from: "categories",
//               let: { categoryId: "$_id" },
//               pipeline: [
//                 { $addFields: { idHex: { $toString: "$_id" } } },
//                 { $match: { $expr: { $eq: ["$idHex", "$$categoryId"] } } },
//                 { $project: { name: 1 } },
//               ],
//               as: "category",
//             },
//           },
//           {
//             $project: {
//               _id: 0,
//               categoryId: "$_id",
//               name: { $ifNull: [{ $first: "$category.name" }, "Unknown"] },
//               count: 1,
//             },
//           },
//         ])
//         .toArray(),
//       ordersCollection.find({ sellerId }).sort({ createdAt: -1 }).limit(5).toArray(),
//       ordersCollection
//         .aggregate([
//           { $match: { sellerId, status: "confirmed", paymentStatus: "paid" } },
//           { $count: "count" },
//         ])
//         .toArray(),
//     ]);

//   const statusMap = new Map(listingAgg.map((s) => [String(s._id ?? "unknown"), Number(s.count ?? 0)]));
//   const recentOrdersWithNames = await attachBuyerNames(recentOrders);

//   return {
//     totalListings: [...statusMap.values()].reduce((a, b) => a + b, 0),
//     activeListings: (statusMap.get("active") ?? 0) + (statusMap.get("approved") ?? 0),
//     pendingListings: statusMap.get("pending") ?? 0,
//     soldListings: statusMap.get("sold") ?? 0,
//     totalOrdersReceived: Number(orderAgg[0]?.totalOrdersReceived ?? 0),
//     totalSalesRevenue: Number(revenueAgg[0]?.totalSalesRevenue ?? 0),
//     pendingShipments: Number(pendingShipmentsAgg[0]?.count ?? 0),
//     recentOrders: recentOrdersWithNames,
//     monthlyRevenue,
//     monthlyOrders,
//     listingStatusDistribution,
//     popularCategories,
//   };
// }

// export async function findMyOrder(buyerId: string, orderId: string) {
//   if (!ObjectId.isValid(orderId)) {
//     throw new Error("Invalid order id.");
//   }
//   const order = await ordersCollection.findOne({
//     _id: new ObjectId(orderId),
//     buyerId,
//   });
//   if (!order) {
//     throw new Error("Order not found.");
//   }
//   return order;
// }

// /** Seller-side transition; only the seller who owns the order (or an admin) may ship it. */
// export async function markOrderShipped(user: AuthUser, orderId: string) {
//   if (!ObjectId.isValid(orderId)) {
//     throw new Error("Invalid order id.");
//   }

//   const order = await ordersCollection.findOne({ _id: new ObjectId(orderId) });
//   if (!order) {
//     throw new Error("Order not found.");
//   }
//   if (order.sellerId !== user.id && user.role !== "admin") {
//     throw new Error("You do not have access to this order.");
//   }
//   if (order.paymentStatus !== "paid" || order.status !== "confirmed") {
//     throw new Error("Only paid and confirmed orders can be shipped.");
//   }

//   const now = new Date();
//   await ordersCollection.updateOne(
//     { _id: order._id },
//     {
//       $set: { status: "shipped", updatedAt: now },
//       $push: {
//         timeline: {
//           status: "shipped",
//           note: "Seller shipped the item.",
//           at: now,
//         },
//       },
//     },
//   );

//   return ordersCollection.findOne({ _id: order._id });
// }

// export async function markOrderDelivered(buyerId: string, orderId: string) {
//   const order = await findMyOrder(buyerId, orderId);
//   if (order.status !== "shipped") {
//     throw new Error("Only shipped orders can be marked as delivered.");
//   }

//   const now = new Date();
//   await ordersCollection.updateOne(
//     { _id: order._id, buyerId },
//     {
//       $set: { status: "delivered", updatedAt: now },
//       $push: {
//         timeline: { status: "delivered", note: "User confirmed delivery.", at: now },
//       },
//     },
//   );

//   return ordersCollection.findOne({ _id: order._id });
// }

// export async function getOrderSummary(buyerId: string) {
//   await ensureIndexes();
//   const paidMatch = { buyerId, paymentStatus: "paid", status: { $nin: ["cancelled", "refunded"] } };

//   const [totalsAgg, spentAgg, monthlyOrders, orderStatusDistribution, topCategories, recentOrders, wishlistCount, totalReviews, recentReviews] =
//     await Promise.all([
//       ordersCollection.aggregate([{ $match: { buyerId } }, { $count: "count" }]).toArray(),
//       ordersCollection
//         .aggregate([{ $match: paidMatch }, { $group: { _id: null, totalSpent: { $sum: "$amount" } } }])
//         .toArray(),
//       ordersCollection
//         .aggregate([
//           { $match: { buyerId } },
//           {
//             $group: {
//               _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
//               count: { $sum: 1 },
//               spent: {
//                 $sum: {
//                   $cond: [
//                     {
//                       $and: [
//                         { $eq: ["$paymentStatus", "paid"] },
//                         { $not: [{ $in: ["$status", ["cancelled", "refunded"]] }] },
//                       ],
//                     },
//                     "$amount",
//                     0,
//                   ],
//                 },
//               },
//             },
//           },
//           { $sort: { _id: 1 } },
//           { $project: { _id: 0, month: "$_id", count: 1, spent: 1 } },
//         ])
//         .toArray(),
//       ordersCollection
//         .aggregate([
//           { $match: { buyerId } },
//           { $group: { _id: "$status", count: { $sum: 1 } } },
//           { $project: { _id: 0, status: "$_id", count: 1 } },
//           { $sort: { status: 1 } },
//         ])
//         .toArray(),
//       ordersCollection
//         .aggregate([
//           { $match: { buyerId } },
//           {
//             $lookup: {
//               from: "listings",
//               let: { listingId: "$listingId" },
//               pipeline: [
//                 { $addFields: { idHex: { $toString: "$_id" } } },
//                 { $match: { $expr: { $eq: ["$idHex", "$$listingId"] } } },
//                 { $project: { categoryId: 1 } },
//               ],
//               as: "listing",
//             },
//           },
//           { $unwind: { path: "$listing", preserveNullAndEmptyArrays: false } },
//           { $group: { _id: "$listing.categoryId", count: { $sum: 1 }, spent: { $sum: "$amount" } } },
//           { $sort: { count: -1 } },
//           { $limit: 6 },
//           {
//             $lookup: {
//               from: "categories",
//               let: { categoryId: "$_id" },
//               pipeline: [
//                 { $addFields: { idHex: { $toString: "$_id" } } },
//                 { $match: { $expr: { $eq: ["$idHex", "$$categoryId"] } } },
//                 { $project: { name: 1 } },
//               ],
//               as: "category",
//             },
//           },
//           {
//             $project: {
//               _id: 0,
//               categoryId: "$_id",
//               name: { $ifNull: [{ $first: "$category.name" }, "Unknown"] },
//               count: 1,
//               spent: 1,
//             },
//           },
//         ])
//         .toArray(),
//       ordersCollection.find({ buyerId }).sort({ createdAt: -1 }).limit(5).toArray(),
//       db.collection("wishlist").countDocuments({ userId: buyerId }),
//       reviewsCollection.countDocuments({ reviewerId: buyerId }),
//       reviewsCollection.find({ reviewerId: buyerId }).sort({ createdAt: -1 }).limit(5).toArray(),
//     ]);

//   return {
//     totalOrders: Number(totalsAgg[0]?.count ?? 0),
//     totalSpent: Number(spentAgg[0]?.totalSpent ?? 0),
//     wishlistCount,
//     totalReviews,
//     recentOrders,
//     recentReviews,
//     monthlyOrders,
//     orderStatusDistribution,
//     topCategories,
//   };
// }

// export async function getOrderReceipt(buyerId: string, orderId: string) {
//   const order = await findMyOrder(buyerId, orderId);
//   if (order.paymentStatus !== "paid") {
//     throw new Error("Receipts are only available for paid orders.");
//   }
//   return {
//     order,
//     receiptNumber: `BCK-${order._id.toHexString().slice(-8).toUpperCase()}`,
//     issuedAt: new Date(),
//   };
// }



import { MongoServerError, ObjectId } from "mongodb";

import { db } from "../../config/db.js";
import type { AuthUser } from "../../middleware/auth.js";
import { ForbiddenError } from "../../middleware/rbac.js";
import { sendUserEmail } from "../email/email.service.js";
import { listingsCollection } from "../listings/listings.model.js";
import { notifyUser } from "../notifications/notifications.service.js";
import { paymentsCollection } from "../payments/payments.model.js";
import { reviewsCollection } from "../reviews/reviews.model.js";
import { ordersCollection, type Order } from "./orders.model.js";

type CreateOrderInput = {
  listingId: string;
  shippingAddress: string;
};

/** How long an unpaid pending order reserves a unique listing before being released. */
export const PENDING_ORDER_TTL_MS = 30 * 60 * 1000;

let indexesReady: Promise<unknown> | null = null;

function ensureIndexes() {
  indexesReady ??= Promise.all([
    ordersCollection.createIndex({ buyerId: 1, createdAt: -1 }),
    ordersCollection.createIndex({ sellerId: 1, createdAt: -1 }),

    // Only one active order can reserve a unique listing.
    // Cancelled/refunded orders remain in history without blocking the listing.
    ordersCollection.createIndex(
      { listingId: 1 },
      {
        unique: true,
        partialFilterExpression: {
          status: { $in: ["pending", "confirmed", "shipped", "delivered"] },
        },
      },
    ),
  ]).catch(() => undefined);

  return indexesReady;
}

/**
 * Service-level purchase permission check.
 * Role and seller status are based on the DB-backed authenticated user.
 */
export function assertCanBuyerPurchase(buyer: AuthUser) {
  if (buyer.role === "admin") {
    throw new ForbiddenError("Administrators cannot purchase products.");
  }

  if (buyer.role === "seller" && buyer.sellerStatus !== "approved") {
    throw new ForbiddenError("Only approved sellers can purchase products.");
  }
}

function toOrderId(id: unknown) {
  return id instanceof ObjectId ? id.toHexString() : String(id);
}

/**
 * Cancel expired unpaid pending orders and release their listing reservations.
 */
export async function releaseStaleOrdersForListing(listingId: string) {
  const stale = await ordersCollection
    .find({
      listingId,
      status: "pending",
      paymentStatus: "unpaid",
      createdAt: { $lt: new Date(Date.now() - PENDING_ORDER_TTL_MS) },
    })
    .toArray();

  const now = new Date();

  for (const order of stale) {
    const updateResult = await ordersCollection.updateOne(
      {
        _id: order._id,
        status: "pending",
        paymentStatus: "unpaid",
      },
      {
        $set: {
          status: "cancelled",
          updatedAt: now,
        },
        $push: {
          timeline: {
            status: "cancelled",
            note: "Order cancelled because checkout expired.",
            at: now,
          },
        },
      },
    );

    // Only mark payments failed if this order was actually cancelled.
    if (updateResult.modifiedCount > 0) {
      await paymentsCollection.updateMany(
        {
          orderId: toOrderId(order._id),
          status: "pending",
        },
        {
          $set: {
            status: "failed",
            updatedAt: now,
            "gatewayResponse.reason": "checkout_expired",
          },
        },
      );
    }
  }
}

/** Release a pending order when its payment fails or Stripe checkout expires. */
export async function cancelPendingOrderForFailedPayment(orderId: string) {
  if (!ObjectId.isValid(orderId)) return;

  const now = new Date();

  await ordersCollection.updateOne(
    {
      _id: new ObjectId(orderId),
      status: "pending",
      paymentStatus: "unpaid",
    },
    {
      $set: {
        status: "cancelled",
        updatedAt: now,
      },
      $push: {
        timeline: {
          status: "cancelled",
          note: "Order cancelled after payment failure or checkout expiration.",
          at: now,
        },
      },
    },
  );
}

/**
 * Create an order or reuse the buyer's existing pending order.
 *
 * The unique MongoDB index prevents multiple buyers from reserving
 * the same listing at the same time.
 */
export async function createOrder(buyer: AuthUser, input: CreateOrderInput) {
  assertCanBuyerPurchase(buyer);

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

  const listingId = listing._id.toHexString();

  // Release expired orders before checking for an existing reservation.
  await releaseStaleOrdersForListing(listingId);

  // Reuse this buyer's pending order instead of creating another one.
  const existingOrder = await ordersCollection.findOne({
    listingId,
    buyerId: buyer.id,
    status: "pending",
    paymentStatus: "unpaid",
  });

  if (existingOrder) {
    return existingOrder;
  }

  if (!["approved", "active"].includes(listing.status)) {
    throw new Error("This listing is not available for purchase.");
  }

  if (listing.sellerId === buyer.id) {
    throw new Error("You cannot purchase your own listing.");
  }

  const seller = await db
    .collection<{
      id?: string;
      _id?: ObjectId;
      name?: string;
      role?: string;
      sellerStatus?: string;
      isBanned?: boolean;
    }>("user")
    .findOne({
      $or: [
        { id: listing.sellerId },
        ...(ObjectId.isValid(listing.sellerId)
          ? [{ _id: new ObjectId(listing.sellerId) }]
          : []),
      ],
    } as never);

  if (
    !seller ||
    seller.isBanned === true ||
    seller.role !== "seller" ||
    seller.sellerStatus !== "approved"
  ) {
    throw new Error("This listing is not available for purchase.");
  }

  const now = new Date();

  const doc: Omit<Order, "_id"> = {
    buyerId: buyer.id,
    sellerId: listing.sellerId,
    listingId,
    amount: listing.price,
    status: "pending",
    paymentStatus: "unpaid",
    shippingAddress: input.shippingAddress,
    listingTitle: listing.title,
    listingImage: listing.images[0],
    sellerName: seller.name,
    buyerName: buyer.name,
    buyerEmail: buyer.email,
    timeline: [
      {
        status: "pending",
        note: "Order placed by user.",
        at: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  let result;

  try {
    // Atomic protection against two buyers reserving the same listing.
    result = await ordersCollection.insertOne(doc as Order);
  } catch (error) {
    if (error instanceof MongoServerError && error.code === 11000) {
      // If the same buyer clicked twice simultaneously,
      // reuse the order created by the other request.
      const concurrentOrder = await ordersCollection.findOne({
        listingId,
        buyerId: buyer.id,
        status: "pending",
        paymentStatus: "unpaid",
      });

      if (concurrentOrder) {
        return concurrentOrder;
      }

      throw new Error("This listing is no longer available for purchase.");
    }

    throw error;
  }

  const created = await ordersCollection.findOne({
    _id: result.insertedId,
  });

  if (!created) {
    throw new Error("Could not place the order.");
  }

  // Send notifications only for a newly created order.
  await Promise.all([
    notifyUser({
      userId: listing.sellerId,
      type: "order",
      title: "New order received",
      message: `A user placed an order for "${listing.title}".`,
      href: "/dashboard/seller/sales",
    }).catch(() => undefined),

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
        `A user placed an order for "${listing.title}".`,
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

  return ordersCollection
    .find({ buyerId })
    .sort({ createdAt: -1 })
    .toArray();
}

async function attachBuyerNames(orders: Order[]) {
  const missingIds = [
    ...new Set(
      orders
        .filter((order) => !order.buyerName)
        .map((order) => order.buyerId)
        .filter(Boolean),
    ),
  ];

  if (missingIds.length === 0) return orders;

  const users = await db
    .collection<{ id: string; name?: string; email?: string }>("user")
    .find({ id: { $in: missingIds } } as never)
    .project({ id: 1, name: 1, email: 1, _id: 0 })
    .toArray();

  const byId = new Map(users.map((user) => [user.id, user]));

  return orders.map((order) => {
    const user = byId.get(order.buyerId);

    return user
      ? {
          ...order,
          buyerName: order.buyerName ?? user.name,
          buyerEmail: order.buyerEmail ?? user.email,
        }
      : order;
  });
}

export async function listSellerSales(sellerId: string) {
  await ensureIndexes();

  const orders = await ordersCollection
    .find({ sellerId })
    .sort({ createdAt: -1 })
    .toArray();

  return attachBuyerNames(orders);
}

export async function getSellerSummary(sellerId: string) {
  await ensureIndexes();

  const paidRevenueMatch = {
    sellerId,
    paymentStatus: "paid",
    status: { $nin: ["cancelled", "refunded"] },
  };

  const [
    listingAgg,
    orderAgg,
    revenueAgg,
    monthlyRevenue,
    monthlyOrders,
    listingStatusDistribution,
    popularCategories,
    recentOrders,
    pendingShipmentsAgg,
  ] = await Promise.all([
    listingsCollection
      .aggregate([
        { $match: { sellerId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ])
      .toArray(),

    ordersCollection
      .aggregate([
        { $match: { sellerId } },
        {
          $group: {
            _id: null,
            totalOrdersReceived: { $sum: 1 },
          },
        },
      ])
      .toArray(),

    ordersCollection
      .aggregate([
        { $match: paidRevenueMatch },
        { $group: { _id: null, totalSalesRevenue: { $sum: "$amount" } } },
      ])
      .toArray(),

    ordersCollection
      .aggregate([
        { $match: paidRevenueMatch },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m",
                date: "$createdAt",
              },
            },
            revenue: { $sum: "$amount" },
          },
        },
        { $sort: { _id: 1 } },
        { $project: { _id: 0, month: "$_id", revenue: 1 } },
      ])
      .toArray(),

    ordersCollection
      .aggregate([
        { $match: { sellerId } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m",
                date: "$createdAt",
              },
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
        { $project: { _id: 0, month: "$_id", count: 1 } },
      ])
      .toArray(),

    listingsCollection
      .aggregate([
        { $match: { sellerId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $project: { _id: 0, status: "$_id", count: 1 } },
        { $sort: { status: 1 } },
      ])
      .toArray(),

    listingsCollection
      .aggregate([
        { $match: { sellerId } },
        { $group: { _id: "$categoryId", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 8 },
        {
          $lookup: {
            from: "categories",
            let: { categoryId: "$_id" },
            pipeline: [
              { $addFields: { idHex: { $toString: "$_id" } } },
              {
                $match: {
                  $expr: { $eq: ["$idHex", "$$categoryId"] },
                },
              },
              { $project: { name: 1 } },
            ],
            as: "category",
          },
        },
        {
          $project: {
            _id: 0,
            categoryId: "$_id",
            name: {
              $ifNull: [{ $first: "$category.name" }, "Unknown"],
            },
            count: 1,
          },
        },
      ])
      .toArray(),

    ordersCollection
      .find({ sellerId })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray(),

    ordersCollection
      .aggregate([
        {
          $match: {
            sellerId,
            status: "confirmed",
            paymentStatus: "paid",
          },
        },
        { $count: "count" },
      ])
      .toArray(),
  ]);

  const statusMap = new Map(
    listingAgg.map((status) => [
      String(status._id ?? "unknown"),
      Number(status.count ?? 0),
    ]),
  );

  const recentOrdersWithNames = await attachBuyerNames(recentOrders);

  return {
    totalListings: [...statusMap.values()].reduce((a, b) => a + b, 0),
    activeListings:
      (statusMap.get("active") ?? 0) + (statusMap.get("approved") ?? 0),
    pendingListings: statusMap.get("pending") ?? 0,
    soldListings: statusMap.get("sold") ?? 0,
    totalOrdersReceived: Number(orderAgg[0]?.totalOrdersReceived ?? 0),
    totalSalesRevenue: Number(revenueAgg[0]?.totalSalesRevenue ?? 0),
    pendingShipments: Number(pendingShipmentsAgg[0]?.count ?? 0),
    recentOrders: recentOrdersWithNames,
    monthlyRevenue,
    monthlyOrders,
    listingStatusDistribution,
    popularCategories,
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

/** Seller-side transition; only the seller who owns the order or an admin may ship it. */
export async function markOrderShipped(user: AuthUser, orderId: string) {
  if (!ObjectId.isValid(orderId)) {
    throw new Error("Invalid order id.");
  }

  const order = await ordersCollection.findOne({
    _id: new ObjectId(orderId),
  });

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
      $set: {
        status: "shipped",
        updatedAt: now,
      },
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

export async function markOrderDelivered(
  buyerId: string,
  orderId: string,
) {
  const order = await findMyOrder(buyerId, orderId);

  if (order.status !== "shipped") {
    throw new Error("Only shipped orders can be marked as delivered.");
  }

  const now = new Date();

  await ordersCollection.updateOne(
    {
      _id: order._id,
      buyerId,
      status: "shipped",
    },
    {
      $set: {
        status: "delivered",
        updatedAt: now,
      },
      $push: {
        timeline: {
          status: "delivered",
          note: "User confirmed delivery.",
          at: now,
        },
      },
    },
  );

  return ordersCollection.findOne({ _id: order._id });
}

export async function getOrderSummary(buyerId: string) {
  await ensureIndexes();

  const paidMatch = {
    buyerId,
    paymentStatus: "paid",
    status: { $nin: ["cancelled", "refunded"] },
  };

  const [
    totalsAgg,
    spentAgg,
    monthlyOrders,
    orderStatusDistribution,
    topCategories,
    recentOrders,
    wishlistCount,
    totalReviews,
    recentReviews,
  ] = await Promise.all([
    ordersCollection
      .aggregate([
        { $match: { buyerId } },
        { $count: "count" },
      ])
      .toArray(),

    ordersCollection
      .aggregate([
        { $match: paidMatch },
        {
          $group: {
            _id: null,
            totalSpent: { $sum: "$amount" },
          },
        },
      ])
      .toArray(),

    ordersCollection
      .aggregate([
        { $match: { buyerId } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m",
                date: "$createdAt",
              },
            },
            count: { $sum: 1 },
            spent: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$paymentStatus", "paid"] },
                      {
                        $not: [
                          {
                            $in: [
                              "$status",
                              ["cancelled", "refunded"],
                            ],
                          },
                        ],
                      },
                    ],
                  },
                  "$amount",
                  0,
                ],
              },
            },
          },
        },
        { $sort: { _id: 1 } },
        {
          $project: {
            _id: 0,
            month: "$_id",
            count: 1,
            spent: 1,
          },
        },
      ])
      .toArray(),

    ordersCollection
      .aggregate([
        { $match: { buyerId } },
        {
          $group: {
            _id: "$status",
            count: { $sum: 1 },
          },
        },
        {
          $project: {
            _id: 0,
            status: "$_id",
            count: 1,
          },
        },
        { $sort: { status: 1 } },
      ])
      .toArray(),

    ordersCollection
      .aggregate([
        { $match: { buyerId } },
        {
          $lookup: {
            from: "listings",
            let: { listingId: "$listingId" },
            pipeline: [
              { $addFields: { idHex: { $toString: "$_id" } } },
              {
                $match: {
                  $expr: { $eq: ["$idHex", "$$listingId"] },
                },
              },
              { $project: { categoryId: 1 } },
            ],
            as: "listing",
          },
        },
        {
          $unwind: {
            path: "$listing",
            preserveNullAndEmptyArrays: false,
          },
        },
        {
          $group: {
            _id: "$listing.categoryId",
            count: { $sum: 1 },
            spent: { $sum: "$amount" },
          },
        },
        { $sort: { count: -1 } },
        { $limit: 6 },
        {
          $lookup: {
            from: "categories",
            let: { categoryId: "$_id" },
            pipeline: [
              { $addFields: { idHex: { $toString: "$_id" } } },
              {
                $match: {
                  $expr: { $eq: ["$idHex", "$$categoryId"] },
                },
              },
              { $project: { name: 1 } },
            ],
            as: "category",
          },
        },
        {
          $project: {
            _id: 0,
            categoryId: "$_id",
            name: {
              $ifNull: [{ $first: "$category.name" }, "Unknown"],
            },
            count: 1,
            spent: 1,
          },
        },
      ])
      .toArray(),

    ordersCollection
      .find({ buyerId })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray(),

    db.collection("wishlist").countDocuments({ userId: buyerId }),

    reviewsCollection.countDocuments({ reviewerId: buyerId }),

    reviewsCollection
      .find({ reviewerId: buyerId })
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray(),
  ]);

  return {
    totalOrders: Number(totalsAgg[0]?.count ?? 0),
    totalSpent: Number(spentAgg[0]?.totalSpent ?? 0),
    wishlistCount,
    totalReviews,
    recentOrders,
    recentReviews,
    monthlyOrders,
    orderStatusDistribution,
    topCategories,
  };
}

export async function getOrderReceipt(
  buyerId: string,
  orderId: string,
) {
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

