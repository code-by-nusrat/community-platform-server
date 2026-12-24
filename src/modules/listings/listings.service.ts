import { ObjectId, type Document, type Filter, type Sort } from "mongodb";

import { db } from "../../config/db.js";
import type { AuthUser } from "../../middleware/auth.js";
import { sendUserEmail } from "../email/email.service.js";
import { ordersCollection } from "../orders/orders.model.js";
import { notifyWishlistPriceDrops } from "../wishlist/wishlist.service.js";
import {
  listingsCollection,
  type IListing,
  type ListingCondition,
  type ListingStatus,
} from "./listings.model.js";

export type CreateListingInput = {
  title: string;
  description: string;
  images: string[];
  price: number;
  categoryId: string;
  condition: ListingCondition;
  location: string;
};

export type UpdateListingInput = Partial<CreateListingInput>;

export type ListingQuery = {
  search?: string;
  categoryId?: string;
  minPrice?: number;
  maxPrice?: number;
  condition?: ListingCondition;
  location?: string;
  sort?: "newest" | "price_asc" | "price_desc" | "popular";
  page?: number;
  limit?: number;
  status?: ListingStatus;
  sellerId?: string;
  featuredOnly?: boolean;
  featured?: boolean;
  includeAllStatuses?: boolean;
};

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toObjectId(id: string) {
  if (!ObjectId.isValid(id)) throw new Error("Invalid listing id.");
  return new ObjectId(id);
}

export async function queryListings(query: ListingQuery) {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(50, Math.max(1, query.limit ?? 12));
  const filter: Filter<IListing> = {};

  if (query.includeAllStatuses) {
    if (query.status) filter.status = query.status;
  } else {
    // Sold listings remain visible in the marketplace, sorted after available ones.
    filter.status = { $in: ["approved", "active", "sold"] };
  }

  if (query.sellerId) filter.sellerId = query.sellerId;
  if (query.categoryId) filter.categoryId = query.categoryId;
  if (query.condition) filter.condition = query.condition;
  if (query.featuredOnly) filter.isFeatured = true;
  else if (typeof query.featured === "boolean") filter.isFeatured = query.featured;

  if (query.location) {
    filter.location = { $regex: escapeRegex(query.location), $options: "i" };
  }

  if (query.search) {
    const regex = { $regex: escapeRegex(query.search), $options: "i" };
    filter.$or = [{ title: regex }, { description: regex }];
  }

  if (query.minPrice !== undefined || query.maxPrice !== undefined) {
    filter.price = {};
    if (query.minPrice !== undefined) filter.price.$gte = query.minPrice;
    if (query.maxPrice !== undefined) filter.price.$lte = query.maxPrice;
  }

  const sort: Sort =
    query.sort === "price_asc"
      ? { isFeatured: -1, price: 1, createdAt: -1 }
      : query.sort === "price_desc"
        ? { isFeatured: -1, price: -1, createdAt: -1 }
        : query.sort === "popular"
          ? { isFeatured: -1, views: -1, createdAt: -1 }
          : { isFeatured: -1, createdAt: -1 };

  const pipeline: Document[] = [
    { $match: filter },
    { $addFields: { isSold: { $eq: ["$status", "sold"] } } },
    { $sort: { isSold: 1, ...sort } },
    { $skip: (page - 1) * limit },
    { $limit: limit },
    { $project: { isSold: 0 } },
  ];

  const [items, total] = await Promise.all([
    listingsCollection.aggregate<IListing>(pipeline).toArray(),
    listingsCollection.countDocuments(filter),
  ]);

  return {
    items,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

const listingViewHits = new Map<string, number>();

function shouldCountListingView(listingId: string, viewerKey: string) {
  const now = Date.now();
  const key = `${viewerKey}:${listingId}`;
  const last = listingViewHits.get(key) ?? 0;
  if (now - last < 10 * 60 * 1000) return false;
  listingViewHits.set(key, now);
  if (listingViewHits.size > 5000) {
    for (const [k, ts] of listingViewHits) {
      if (now - ts > 10 * 60 * 1000) listingViewHits.delete(k);
    }
  }
  return true;
}

export async function getPublicListing(id: string, viewerKey = "anonymous") {
  const _id = toObjectId(id);
  const listing = await listingsCollection.findOne({
    _id,
    status: { $in: ["approved", "active", "sold"] },
  });
  if (!listing) throw new Error("Listing not found.");

  if (shouldCountListingView(id, viewerKey)) {
    await listingsCollection.updateOne({ _id }, { $inc: { views: 1 } });
    return { ...listing, views: listing.views + 1 };
  }
  return listing;
}

export async function createListing(sellerId: string, input: CreateListingInput) {
  const now = new Date();
  const doc: Omit<IListing, "_id"> = {
    ...input,
    sellerId,
    status: "pending",
    isFeatured: false,
    views: 0,
    createdAt: now,
    updatedAt: now,
  };

  const result = await listingsCollection.insertOne(doc as IListing);
  return listingsCollection.findOne({ _id: result.insertedId });
}

export async function listSellerListings(sellerId: string) {
  return listingsCollection.find({ sellerId }).sort({ createdAt: -1 }).toArray();
}

export async function updateListing(sellerId: string, id: string, input: UpdateListingInput) {
  const _id = toObjectId(id);
  const listing = await listingsCollection.findOne({ _id, sellerId });
  if (!listing) throw new Error("Listing not found.");

  // A listing that already sold or has active orders should not be rewritten destructively.
  if (listing.status === "sold") {
    throw new Error("Sold listings cannot be edited.");
  }

  await listingsCollection.updateOne(
    { _id, sellerId },
    { $set: { ...input, updatedAt: new Date() } },
  );
  const updated = await listingsCollection.findOne({ _id });

  if (typeof input.price === "number" && input.price !== listing.price && updated) {
    await notifyWishlistPriceDrops(updated, listing.price).catch(() => undefined);
  }
  return updated;
}

/**
 * Seller promotion: toggles the featured flag on an approved/active listing.
 * JWT roles can be stale, so the user's current seller status is re-checked in MongoDB.
 */
export async function promoteListing(user: AuthUser, id: string, isFeatured: boolean) {
  const _id = toObjectId(id);
  const listing = await listingsCollection.findOne({ _id });
  if (!listing) throw new Error("Listing not found.");

  const isAdmin = user.role === "admin";
  if (!isAdmin) {
    if (listing.sellerId !== user.id) throw new Error("You do not have access to this listing.");
    const or: Record<string, unknown>[] = [{ id: user.id }];
    if (ObjectId.isValid(user.id)) or.push({ _id: new ObjectId(user.id) });
    const account = await db.collection<{ role?: string; sellerStatus?: string }>("user").findOne(
      { $or: or } as never,
    );
    if (account?.role !== "seller" || account?.sellerStatus !== "approved") {
      throw new Error("Only approved sellers can promote listings.");
    }
  }

  if (isFeatured && !["approved", "active"].includes(listing.status)) {
    throw new Error("Only approved listings can be promoted to featured.");
  }

  await listingsCollection.updateOne(
    { _id },
    { $set: { isFeatured, featuredAt: isFeatured ? new Date() : null, updatedAt: new Date() } },
  );
  return listingsCollection.findOne({ _id });
}

export async function deleteListing(sellerId: string, id: string) {
  const _id = toObjectId(id);
  const listing = await listingsCollection.findOne({ _id, sellerId });
  if (!listing) throw new Error("Listing not found.");

  const linkedOrders = await ordersCollection.countDocuments({ listingId: id });
  if (linkedOrders > 0) {
    throw new Error("This listing has orders and cannot be deleted. You can mark it as sold instead.");
  }

  await listingsCollection.deleteOne({ _id, sellerId });
  return { deleted: true };
}

export async function adminListListings(query: ListingQuery) {
  return queryListings({ ...query, includeAllStatuses: true });
}

export async function adminReviewListing(
  id: string,
  patch: { status?: ListingStatus; isFeatured?: boolean },
) {
  const _id = toObjectId(id);
  const listing = await listingsCollection.findOne({ _id });
  if (!listing) throw new Error("Listing not found.");

  await listingsCollection.updateOne(
    { _id },
    { $set: { ...patch, updatedAt: new Date() } },
  );
  const updated = await listingsCollection.findOne({ _id });

  if (patch.status && patch.status !== listing.status) {
    await sendUserEmail({
      userId: listing.sellerId,
      category: "listing_approval",
      subject:
        patch.status === "approved" || patch.status === "active"
          ? `Your listing "${listing.title}" was approved`
          : `Listing status updated: ${listing.title}`,
      lines: [
        `Your listing "${listing.title}" is now "${patch.status}".`,
        patch.status === "approved" || patch.status === "active"
          ? "It is live on Bechedaw and visible to users. You can also promote it as a featured listing from your seller dashboard."
          : patch.status === "rejected"
            ? "Please review your listing details and resubmit if needed."
            : "You can view the current status in your seller dashboard.",
      ],
      ctaLabel: "Manage listings",
      ctaHref: "/dashboard/seller/listings",
    }).catch(() => false);
  }

  return updated;
}

export async function assertCanManageListing(user: AuthUser, id: string) {
  const _id = toObjectId(id);
  const listing = await listingsCollection.findOne({ _id });
  if (!listing) throw new Error("Listing not found.");
  if (user.role !== "admin" && listing.sellerId !== user.id) {
    throw new Error("You do not have access to this listing.");
  }
  return listing;
}
