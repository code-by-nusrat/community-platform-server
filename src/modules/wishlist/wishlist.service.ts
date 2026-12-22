import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";
import { sendUserEmail } from "../email/email.service.js";
import { listingsCollection, type IListing } from "../listings/listings.model.js";
import { notifyUser } from "../notifications/notifications.service.js";

export interface WishlistItem {
  _id: ObjectId;
  userId: string;
  listingId: string;
  priceAtSave: number;
  title: string;
  createdAt: Date;
}

export const wishlistCollection = db.collection<WishlistItem>("wishlist");

let indexesReady: Promise<unknown> | null = null;

function ensureIndexes() {
  indexesReady ??= Promise.all([
    wishlistCollection.createIndex({ userId: 1, listingId: 1 }, { unique: true }),
    wishlistCollection.createIndex({ userId: 1, createdAt: -1 }),
  ]).catch(() => undefined);
  return indexesReady;
}

function toObjectId(id: string) {
  if (!ObjectId.isValid(id)) throw new Error("Invalid listing id.");
  return new ObjectId(id);
}

async function publicListing(id: string) {
  return listingsCollection.findOne({
    _id: toObjectId(id),
    status: { $in: ["approved", "active", "sold"] },
  });
}

export async function listWishlist(userId: string) {
  await ensureIndexes();
  const items = await wishlistCollection.find({ userId }).sort({ createdAt: -1 }).toArray();
  const ids = items.map((i) => i.listingId).filter(ObjectId.isValid).map((id) => new ObjectId(id));
  const listings = ids.length
    ? await listingsCollection.find({ _id: { $in: ids } }).toArray()
    : [];
  const byId = new Map(listings.map((l) => [l._id.toHexString(), l]));

  return items
    .map((item) => {
      const listing = byId.get(item.listingId);
      if (!listing) return null;
      return {
        ...item,
        listing,
        currentPrice: listing.price,
        priceDrop: Math.max(0, item.priceAtSave - listing.price),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
}

export async function addToWishlist(userId: string, listingId: string) {
  await ensureIndexes();
  const listing = await publicListing(listingId);
  if (!listing) throw new Error("Listing not found.");

  await wishlistCollection.updateOne(
    { userId, listingId },
    {
      $setOnInsert: {
        _id: new ObjectId(),
        userId,
        listingId,
        priceAtSave: listing.price,
        title: listing.title,
        createdAt: new Date(),
      },
    },
    { upsert: true },
  );

  return { saved: true, listingId };
}

export async function removeFromWishlist(userId: string, listingId: string) {
  await ensureIndexes();
  await wishlistCollection.deleteOne({ userId, listingId });
  return { saved: false, listingId };
}

export async function getWishlistListingIds(userId: string) {
  await ensureIndexes();
  const items = await wishlistCollection.find({ userId }).project({ listingId: 1, _id: 0 }).toArray();
  return items.map((i) => i.listingId);
}

/** Called whenever a seller edits a listing; alerts every user who saved it before the price drop. */
export async function notifyWishlistPriceDrops(listing: IListing, previousPrice: number) {
  if (listing.price >= previousPrice) return;
  const watchers = await wishlistCollection.find({ listingId: listing._id.toHexString() }).toArray();
  if (watchers.length === 0) return;

  const drop = previousPrice - listing.price;
  const priceText = (n: number) => `BDT ${n.toLocaleString("en-BD")}`;

  await Promise.all(
    watchers.flatMap((watcher) => [
      notifyUser({
        userId: watcher.userId,
        type: "system",
        title: "Price drop on your wishlist",
        message: `"${listing.title}" dropped from ${priceText(previousPrice)} to ${priceText(listing.price)}.`,
        href: `/listings/${listing._id.toHexString()}`,
      }).catch(() => false),
      sendUserEmail({
        userId: watcher.userId,
        category: "price_drop",
        subject: `Price drop: ${listing.title}`,
        lines: [
          `Good news! "${listing.title}" on your Bechedaw wishlist dropped by ${priceText(drop)}.`,
          `Previous price: ${priceText(previousPrice)}. New price: ${priceText(listing.price)}.`,
          "View the listing before someone else grabs it.",
        ],
        ctaLabel: "View listing",
        ctaHref: `/listings/${listing._id.toHexString()}`,
      }).catch(() => false),
    ]),
  );
}
