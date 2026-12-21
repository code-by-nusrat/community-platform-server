import { ObjectId, type Filter, type Sort } from "mongodb";

import type { AuthUser } from "../../middleware/auth.js";
import { ordersCollection } from "../orders/orders.model.js";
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
    filter.status = { $in: ["approved", "active"] };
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
      ? { price: 1, createdAt: -1 }
      : query.sort === "price_desc"
        ? { price: -1, createdAt: -1 }
        : query.sort === "popular"
          ? { views: -1, createdAt: -1 }
          : { createdAt: -1 };

  const [items, total] = await Promise.all([
    listingsCollection
      .find(filter)
      .sort(sort)
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),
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

export async function getPublicListing(id: string) {
  const _id = toObjectId(id);
  const listing = await listingsCollection.findOne({
    _id,
    status: { $in: ["approved", "active", "sold"] },
  });
  if (!listing) throw new Error("Listing not found.");

  await listingsCollection.updateOne({ _id }, { $inc: { views: 1 } });
  return { ...listing, views: listing.views + 1 };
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
  return listingsCollection.findOne({ _id });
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
