import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";
import { listingsCollection } from "../listings/listings.model.js";
import { ordersCollection, type Order } from "../orders/orders.model.js";
import { notifyUser } from "../notifications/notifications.service.js";
import { refundPaymentForOrder } from "../payments/payments.service.js";

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pageMeta(total: number, page: number, limit: number) {
  return { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) };
}

/** Older accounts only have Mongo `_id`; newer Better Auth accounts have `id`. */
function userLookup(userId: string) {
  const or: Record<string, unknown>[] = [{ id: userId }];
  if (ObjectId.isValid(userId)) or.push({ _id: new ObjectId(userId) });
  return { $or: or };
}

export async function getAdminAnalytics() {
  const users = db.collection("user");
  const listings = db.collection("listings");
  const applications = db.collection("sellerApplications");

  const [userCounts, sellerCounts, listingCounts, orderCounts, revenueAgg, pendingApplications, monthlyOrders, monthlyRevenue, monthlyListings, listingStatuses, popularCategories, approvalTrends] = await Promise.all([
    users.countDocuments({}),
    users.aggregate([{ $match: { role: "seller" } }, { $group: { _id: "$sellerStatus", count: { $sum: 1 } } }]).toArray(),
    listings.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
    ordersCollection.countDocuments({}),
    ordersCollection.aggregate([
      { $match: { paymentStatus: "paid", status: { $nin: ["cancelled", "refunded"] } } },
      { $group: { _id: null, totalRevenue: { $sum: "$amount" } } },
    ]).toArray(),
    applications.countDocuments({ status: "pending" }),
    ordersCollection.aggregate([
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, month: "$_id", count: 1 } },
    ]).toArray(),
    ordersCollection.aggregate([
      { $match: { paymentStatus: "paid", status: { $nin: ["cancelled", "refunded"] } } },
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, revenue: { $sum: "$amount" } } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, month: "$_id", revenue: 1 } },
    ]).toArray(),
    listings.aggregate([
      { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, month: "$_id", count: 1 } },
    ]).toArray(),
    listings.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
      { $project: { _id: 0, status: "$_id", count: 1 } },
      { $sort: { count: -1 } },
    ]).toArray(),
    listings.aggregate([
      { $group: { _id: "$categoryId", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 8 },
      { $lookup: { from: "categories", let: { categoryId: "$_id" }, pipeline: [
        { $addFields: { idHex: { $toString: "$_id" } } },
        { $match: { $expr: { $eq: ["$idHex", "$$categoryId"] } } },
        { $project: { name: 1 } },
      ], as: "category" } },
      { $project: { _id: 0, categoryId: "$_id", name: { $ifNull: [{ $first: "$category.name" }, "Unknown"] }, count: 1 } },
    ]).toArray(),
    applications.aggregate([
      { $match: { reviewedAt: { $type: "date" } } },
      { $group: { _id: { month: { $dateToString: { format: "%Y-%m", date: "$reviewedAt" } }, status: "$status" }, count: { $sum: 1 } } },
      { $group: { _id: "$_id.month", items: { $push: { status: "$_id.status", count: "$count" } } } },
      { $project: {
          _id: 0,
          month: "$_id",
          approved: { $let: { vars: { m: { $first: { $filter: { input: "$items", as: "i", cond: { $eq: ["$$i.status", "approved"] } } } } }, in: { $ifNull: ["$$m.count", 0] } } },
          rejected: { $let: { vars: { m: { $first: { $filter: { input: "$items", as: "i", cond: { $eq: ["$$i.status", "rejected"] } } } } }, in: { $ifNull: ["$$m.count", 0] } } },
        } },
      { $sort: { month: 1 } },
    ]).toArray(),
  ]);

  const sellerStatusMap = new Map(sellerCounts.map((s) => [String(s._id ?? "none"), Number(s.count ?? 0)]));
  const listingStatusMap = new Map(listingCounts.map((s) => [String(s._id ?? "unknown"), Number(s.count ?? 0)]));

  const pendingSellers = sellerStatusMap.get("pending") ?? 0;
  const approvedSellers = sellerStatusMap.get("approved") ?? 0;

  return {
    summary: {
      totalUsers: userCounts,
      totalSellers: pendingSellers + approvedSellers,
      pendingSellers,
      approvedSellers,
      rejectedSellers: sellerStatusMap.get("rejected") ?? 0,
      suspendedSellers: sellerStatusMap.get("suspended") ?? 0,
      totalListings: [...listingStatusMap.values()].reduce((a, b) => a + b, 0),
      activeListings: (listingStatusMap.get("active") ?? 0) + (listingStatusMap.get("approved") ?? 0),
      pendingListings: listingStatusMap.get("pending") ?? 0,
      soldListings: listingStatusMap.get("sold") ?? 0,
      totalOrders: orderCounts,
      totalRevenue: Number(revenueAgg[0]?.totalRevenue ?? 0),
      pendingApplications,
    },
    monthlyOrders,
    monthlyRevenue,
    monthlyListings,
    listingStatuses,
    popularCategories,
    approvalTrends,
  };
}

export async function listAdminUsers(query: {
  search?: string;
  role?: string;
  sellerStatus?: string;
    suspended?: boolean;

  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const filter: Record<string, unknown> = {};
  if (query.role && ["user", "seller", "admin"].includes(query.role)) filter.role = query.role;
  if (
  query.sellerStatus &&
  ["none", "pending", "approved", "rejected"].includes(query.sellerStatus)
) {
  filter.sellerStatus = query.sellerStatus;
}

if (query.suspended === true) {
  filter.suspendedUntil = { $gt: new Date() };
}
  if (query.search) {
    const regex = { $regex: escapeRegex(query.search), $options: "i" };
    filter.$or = [{ name: regex }, { email: regex }];
  }
  const users = db.collection("user");
  const [items, total] = await Promise.all([
    users.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    users.countDocuments(filter),
  ]);

  const ids = items.map((u) => String((u as { id?: string }).id ?? u._id ?? "")).filter(Boolean);
  const [orderAgg, listingAgg, spentAgg] = await Promise.all([
    ordersCollection.aggregate([{ $match: { buyerId: { $in: ids } } }, { $group: { _id: "$buyerId", count: { $sum: 1 } } }]).toArray(),
    db.collection("listings").aggregate([{ $match: { sellerId: { $in: ids } } }, { $group: { _id: "$sellerId", count: { $sum: 1 } } }]).toArray(),
    ordersCollection.aggregate([{ $match: { buyerId: { $in: ids }, paymentStatus: "paid", status: { $nin: ["cancelled", "refunded"] } } }, { $group: { _id: "$buyerId", total: { $sum: "$amount" } } }]).toArray(),
  ]);
  const orderMap = new Map(orderAgg.map((x) => [String(x._id), Number(x.count ?? 0)]));
  const listingMap = new Map(listingAgg.map((x) => [String(x._id), Number(x.count ?? 0)]));
  const spentMap = new Map(spentAgg.map((x) => [String(x._id), Number(x.total ?? 0)]));

  return {
    users: items.map((u) => mapUser(u as Record<string, unknown>, orderMap, listingMap, spentMap)),
    meta: pageMeta(total, page, limit),
  };
}

function mapUser(
  u: Record<string, unknown>,
  orderMap?: Map<string, number>,
  listingMap?: Map<string, number>,
  spentMap?: Map<string, number>,
) {
  const id = String(u.id ?? u._id ?? "");

  const suspendedUntil =
    u.suspendedUntil instanceof Date
      ? u.suspendedUntil.toISOString()
      : typeof u.suspendedUntil === "string"
        ? u.suspendedUntil
        : null;

  return {
    id,
    name: typeof u.name === "string" ? u.name : undefined,
    email: typeof u.email === "string" ? u.email : "",
    role: (u.role as "user" | "seller" | "admin") ?? "user",
    sellerStatus: (
      ["none", "pending", "approved", "rejected"].includes(
        String(u.sellerStatus),
      )
        ? u.sellerStatus
        : "none"
    ) as "none" | "pending" | "approved" | "rejected",
    suspendedUntil,
    image: typeof u.image === "string" ? u.image : undefined,
    phone: typeof u.phone === "string" ? u.phone : undefined,
    address: typeof u.address === "string" ? u.address : undefined,
    businessName:
      typeof u.businessName === "string" ? u.businessName : undefined,
    businessDescription:
      typeof u.businessDescription === "string"
        ? u.businessDescription
        : undefined,
    isBanned: Boolean(u.isBanned),
    createdAt:
      u.createdAt instanceof Date ? u.createdAt.toISOString() : undefined,
    totalOrders: orderMap?.get(id) ?? 0,
    totalListings: listingMap?.get(id) ?? 0,
    totalSpent: spentMap?.get(id) ?? 0,
  };
}

export async function updateAdminUser(
  targetId: string,
  actorId: string,
  patch: {
    role?: string;
    sellerStatus?: string;
    isBanned?: boolean;
    suspendForDays?: number;
    suspendedUntil?: null;
  },
) {
  const users = db.collection("user");

  const target = await users.findOne(userLookup(targetId) as never);

  if (!target) {
    throw new Error("User not found.");
  }

  if (targetId === actorId && patch.isBanned === true) {
    throw new Error("You cannot ban your own admin account.");
  }

  if (targetId === actorId && patch.role && patch.role !== "admin") {
    throw new Error("You cannot demote your own admin account.");
  }

  const update: Record<string, unknown> = {
    updatedAt: new Date(),
  };

  if (patch.role !== undefined) {
    if (!["user", "seller", "admin"].includes(patch.role)) {
      throw new Error("Invalid user role.");
    }

    update.role = patch.role;
  }

  if (patch.sellerStatus !== undefined) {
    if (
      !["none", "pending", "approved", "rejected"].includes(
        patch.sellerStatus,
      )
    ) {
      throw new Error("Invalid seller status.");
    }

    update.sellerStatus = patch.sellerStatus;
  }

  if (typeof patch.isBanned === "boolean") {
    update.isBanned = patch.isBanned;

    // Revoking existing Better Auth sessions on ban ensures an already-signed-in
    // account cannot keep using its cookie or JWT.
    if (patch.isBanned === true) {
      const targetIds = [String((target as { id?: unknown }).id ?? "")];
      const objectId = (target as { _id?: { toHexString?: () => string } })._id;
      if (objectId && typeof objectId.toHexString === "function") {
        targetIds.push(objectId.toHexString());
      }
      await db.collection("session").deleteMany({
        userId: { $in: targetIds.filter(Boolean) },
      } as never);
    }
  }

  // Suspend any role (user, seller, or admin) for exactly 15 days.
  // Suspension is independent of isBanned: login and sessions stay valid.
  if (patch.suspendForDays !== undefined) {
    if (patch.suspendForDays !== 15) {
      throw new Error("Account suspension must be 15 days.");
    }

    if (targetId === actorId) {
      throw new Error("You cannot suspend your own admin account.");
    }

    update.suspendedUntil = new Date(
      Date.now() + 15 * 24 * 60 * 60 * 1000,
    );
  }

  // Unsuspend immediately without touching any other restriction.
  if (patch.suspendedUntil === null) {
    update.suspendedUntil = null;
  }

  await users.updateOne(
    userLookup(targetId) as never,
    { $set: update } as never,
  );

  const updated = await users.findOne(userLookup(targetId) as never);

  return mapUser((updated ?? {}) as Record<string, unknown>);
}
export async function listAdminSellers(query: {
  search?: string;
  status?: string;
  page?: number;
  limit?: number;
}) {
  const status = query.status;

  if (
    status &&
    !["none", "pending", "approved", "rejected", "suspended"].includes(status)
  ) {
    throw new Error("Invalid seller status.");
  }

  const result = await listAdminUsers({
    search: query.search,
    role: "seller",
    sellerStatus:
      status && status !== "suspended" ? status : undefined,
    suspended: status === "suspended",
    page: query.page,
    limit: query.limit,
  });

  return {
    sellers: result.users,
    meta: result.meta,
  };
}

export async function getAdminUserDetails(userId: string) {
  const user = await db.collection("user").findOne(userLookup(userId) as never);
  if (!user) throw new Error("User not found.");
  const [orders, applications] = await Promise.all([
    ordersCollection.find({ $or: [{ buyerId: userId }, { sellerId: userId }] }).sort({ createdAt: -1 }).limit(100).toArray(),
    db.collection("sellerApplications").find({ userId }).sort({ createdAt: -1 }).limit(20).toArray(),
  ]);
  return {
    user: mapUser(user as Record<string, unknown>),
    orders: await attachOrderUserNames(orders),
    applications,
  };
}

export async function getAdminSellerDetails(userId: string) {
  const user = await db.collection("user").findOne({ ...userLookup(userId), role: "seller" } as never);
  if (!user) throw new Error("Seller not found.");
  const [listings, sales, application] = await Promise.all([
    listingsCollection.find({ sellerId: userId }).sort({ createdAt: -1 }).toArray(),
    ordersCollection.find({ sellerId: userId }).sort({ createdAt: -1 }).limit(100).toArray(),
    db.collection("sellerApplications").findOne({ userId }, { sort: { createdAt: -1 } }),
  ]);
  return {
    user: mapUser(user as Record<string, unknown>),
    listings,
    sales: await attachOrderUserNames(sales),
    application,
  };
}

type AdminOrder = Order & { buyerName?: string };

async function attachOrderUserNames(orders: Order[]): Promise<AdminOrder[]> {
  const userIds = [...new Set(orders.flatMap((o) => [o.buyerId, o.sellerId]).filter(Boolean))];
  if (userIds.length === 0) return orders;
  const objectIds = userIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
  const users = await db
    .collection("user")
    .find({ $or: [{ id: { $in: userIds } }, { _id: { $in: objectIds } }] })
    .project<{ _id: ObjectId; id?: string; name?: string }>({ id: 1, name: 1 })
    .toArray();
  const names = new Map<string, string | undefined>();
  for (const user of users) {
    names.set(String(user._id), user.name);
    if (user.id) names.set(user.id, user.name);
  }
  return orders.map((order) => ({
    ...order,
    buyerName: names.get(order.buyerId),
    sellerName: order.sellerName ?? names.get(order.sellerId),
  }));
}
export async function listAdminOrders(query: { search?: string; status?: string; paymentStatus?: string; from?: string; to?: string; page?: number; limit?: number }) {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(100, Math.max(1, query.limit ?? 20));
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.paymentStatus) filter.paymentStatus = query.paymentStatus;
  if (query.from || query.to) {
    const createdAt: Record<string, Date> = {};
    if (query.from) createdAt.$gte = new Date(query.from);
    if (query.to) { const end = new Date(query.to); end.setHours(23, 59, 59, 999); createdAt.$lte = end; }
    filter.createdAt = createdAt;
  }
  if (query.search) {
    const raw = query.search.trim();
    const regex = { $regex: escapeRegex(raw), $options: "i" };
    const ors: Record<string, unknown>[] = [
      { buyerId: regex },
      { sellerId: regex },
      { listingTitle: regex },
      { sellerName: regex },
      { listingId: regex },
    ];

    // Resolve name/email search to user ids so "search by user" also works when
    // the admin types a person's name or email instead of the opaque id.
    const matchingUsers = await db
      .collection<{ id?: string; _id: ObjectId }>("user")
      .find({ $or: [{ name: regex }, { email: regex }] } as never)
      .project({ id: 1, _id: 1 })
      .limit(100)
      .toArray();
    const userIds = matchingUsers.map((u) => String(u.id ?? u._id)).filter(Boolean);
    if (userIds.length) {
      ors.push({ buyerId: { $in: userIds } }, { sellerId: { $in: userIds } });
    }
    if (ObjectId.isValid(raw)) ors.push({ _id: new ObjectId(raw) });
    filter.$or = ors;
  }
  const [items, total] = await Promise.all([
    ordersCollection.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).toArray(),
    ordersCollection.countDocuments(filter),
  ]);
  return { orders: await attachOrderUserNames(items), meta: pageMeta(total, page, limit) };
}

export async function refundAdminOrder(orderId: string) {
  if (!ObjectId.isValid(orderId)) throw new Error("Invalid order id.");
  const order = await ordersCollection.findOne({ _id: new ObjectId(orderId) });
  if (!order) throw new Error("Order not found.");
  if (order.status === "refunded") return order;

  const now = new Date();
  await ordersCollection.updateOne(
    { _id: order._id },
    {
      $set: { status: "refunded", paymentStatus: "refunded", updatedAt: now },
      $push: { timeline: { status: "refunded", note: "Refund issued by admin.", at: now } },
    },
  );
  await refundPaymentForOrder(order._id.toHexString());
  await notifyUser({
    userId: order.buyerId,
    type: "payment",
    title: "Order refunded",
    message: `Your order for "${order.listingTitle}" was refunded by an admin.`,
    href: `/dashboard/user/orders/${order._id.toHexString()}`,
  });
  return ordersCollection.findOne({ _id: order._id });
}

export async function adminDeleteListing(id: string) {
  if (!ObjectId.isValid(id)) throw new Error("Invalid listing id.");
  const _id = new ObjectId(id);
  const listing = await listingsCollection.findOne({ _id });
  if (!listing) throw new Error("Listing not found.");

  const linkedOrders = await ordersCollection.countDocuments({ listingId: id });
  if (linkedOrders > 0) {
    throw new Error("This listing has orders and cannot be deleted because it is linked to order history.");
  }

  await listingsCollection.deleteOne({ _id });
  await notifyUser({
    userId: listing.sellerId,
    type: "listing",
    title: "Listing removed by admin",
    message: `"${listing.title}" was removed from Bechedaw for moderation.`,
    href: "/dashboard/seller/listings",
  }).catch(() => undefined);
  return { deleted: true };
}

export async function listAdminReviews() {
  const reviews = await db.collection("reviews").aggregate([
    { $sort: { createdAt: -1 } },
    { $limit: 500 },
    { $lookup: {
      from: "user",
      let: { reviewerId: "$reviewerId" },
      pipeline: [
        { $match: { $expr: { $or: [
          { $eq: ["$id", "$$reviewerId"] },
          { $eq: [{ $toString: "$_id" }, "$$reviewerId"] },
        ] } } },
        { $project: { name: 1, image: 1 } },
      ],
      as: "reviewer",
    } },
    { $addFields: { listingObjectId: { $convert: { input: "$listingId", to: "objectId", onError: null, onNull: null } } } },
    { $lookup: { from: "listings", localField: "listingObjectId", foreignField: "_id", as: "listing" } },
    { $project: {
      _id: 1, orderId: 1, reviewerId: 1, sellerId: 1, listingId: 1, rating: 1, comment: 1, createdAt: 1,
      reviewerName: { $ifNull: [{ $first: "$reviewer.name" }, "User"] },
      reviewerImage: { $first: "$reviewer.image" },
      listingTitle: { $ifNull: [{ $first: "$listing.title" }, "Listing"] },
    } },
  ]).toArray();
  return reviews;
}

export async function deleteAdminReview(id: string) {
  if (!ObjectId.isValid(id)) throw new Error("Invalid review id.");
  const result = await db.collection("reviews").deleteOne({ _id: new ObjectId(id) });
  if (result.deletedCount === 0) throw new Error("Review not found.");
  return { deleted: true };
}

export async function getUserOrdersAdmin(userId: string) {
  return ordersCollection.find({ $or: [{ buyerId: userId }, { sellerId: userId }] }).sort({ createdAt: -1 }).limit(100).toArray();
}
export async function getAdminOverview() {
  const users = db.collection("user");
  const listings = db.collection("listings");
  const since = new Date();
  since.setMonth(since.getMonth() - 11);
  since.setDate(1);
  since.setHours(0, 0, 0, 0);

  const [userAgg, sellerAgg, listingAgg, orderAgg, revenueAgg, paidPayments, mListings, mOrders, mRevenue] = await Promise.all([
    users.aggregate([{ $group: { _id: null, total: { $sum: 1 }, buyers: { $sum: { $cond: [{ $eq: ["$role", "user"] }, 1, 0] } }, banned: { $sum: { $cond: [{ $eq: ["$isBanned", true] }, 1, 0] } } } }]).toArray(),
    users.aggregate([{ $match: { role: "seller" } }, { $group: { _id: "$sellerStatus", count: { $sum: 1 } } }]).toArray(),
    listings.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
    ordersCollection.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
    ordersCollection.aggregate([{ $match: { paymentStatus: "paid", status: { $nin: ["cancelled", "refunded"] } } }, { $group: { _id: null, total: { $sum: "$amount" } } }]).toArray(),
    db.collection("payments").countDocuments({ status: "paid" }).catch(() => 0),
    listings.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, count: { $sum: 1 } } }]).toArray(),
    ordersCollection.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, count: { $sum: 1 } } }]).toArray(),
    ordersCollection.aggregate([{ $match: { createdAt: { $gte: since }, paymentStatus: "paid", status: { $nin: ["cancelled", "refunded"] } } }, { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } }, revenue: { $sum: "$amount" } } }]).toArray(),
  ]);

  const sellerMap = new Map(sellerAgg.map((s) => [String(s._id), Number(s.count ?? 0)]));
  const pendingSellers = sellerMap.get("pending") ?? 0;
  const approvedSellers = sellerMap.get("approved") ?? 0;
  const listingMap = new Map(listingAgg.map((s) => [String(s._id), Number(s.count ?? 0)]));
  const orderByStatus = Object.fromEntries(orderAgg.map((s) => [String(s._id), Number(s.count ?? 0)]));
  const u = (userAgg[0] ?? {}) as Record<string, unknown>;

  const monthMap = new Map<string, { month: string; listings: number; orders: number; revenue: number }>();
  for (let i = 11; i >= 0; i--) {
    const d = new Date();
    d.setMonth(d.getMonth() - i);
    const key = d.toISOString().slice(0, 7);
    monthMap.set(key, { month: key, listings: 0, orders: 0, revenue: 0 });
  }
  for (const r of mListings) { const k = String(r._id); const row = monthMap.get(k); if (row) row.listings = Number(r.count ?? 0); }
  for (const r of mOrders) { const k = String(r._id); const row = monthMap.get(k); if (row) row.orders = Number(r.count ?? 0); }
  for (const r of mRevenue) { const k = String(r._id); const row = monthMap.get(k); if (row) row.revenue = Number(r.revenue ?? 0); }

  return {
    users: { total: Number(u.total ?? 0), buyers: Number(u.buyers ?? 0), banned: Number(u.banned ?? 0) },
    sellers: { total: pendingSellers + approvedSellers, pending: pendingSellers, approved: approvedSellers, rejected: sellerMap.get("rejected") ?? 0, suspended: sellerMap.get("suspended") ?? 0 },
    listings: { total: [...listingMap.values()].reduce((a, b) => a + b, 0), active: (listingMap.get("active") ?? 0) + (listingMap.get("approved") ?? 0), pending: listingMap.get("pending") ?? 0, sold: listingMap.get("sold") ?? 0, rejected: listingMap.get("rejected") ?? 0 },
    orders: { total: Object.values(orderByStatus).reduce((a, b) => a + b, 0), byStatus: orderByStatus },
    revenue: { total: Number((revenueAgg[0] as Record<string, unknown> | undefined)?.total ?? 0), paidPayments },
    monthly: [...monthMap.values()],
    generatedAt: new Date().toISOString(),
  };
}
