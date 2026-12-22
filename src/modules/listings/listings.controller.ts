import type { Request, Response } from "express";
import { ZodError, z } from "zod";

import {
  adminListListings,
  adminReviewListing,
  createListing,
  deleteListing,
  getPublicListing,
  listSellerListings,
  promoteListing,
  queryListings,
  updateListing,
} from "./listings.service.js";

const listingSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(4000),
  images: z.array(z.string().url()).min(1).max(10),
  price: z.coerce.number().positive(),
  categoryId: z.string().trim().min(1),
  condition: z.enum(["new", "like-new", "used", "refurbished"]),
  location: z.string().trim().min(2).max(120),
});

const adminReviewSchema = z.object({
  status: z.enum(["pending", "approved", "rejected", "sold", "active"]).optional(),
  isFeatured: z.boolean().optional(),
});

function fail(res: Response, error: unknown, fallback = "Request failed.") {
  if (error instanceof ZodError) {
    return res.status(400).json({ error: { message: error.issues[0]?.message ?? "Invalid listing." } });
  }
  const message = error instanceof Error ? error.message : fallback;
  const status = message.includes("not found") ? 404 : message.includes("Invalid") ? 400 : 409;
  return res.status(status).json({ error: { message } });
}

function queryNum(value: unknown) {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}
function querySort(value: unknown) {
  return value === "price_asc" || value === "price_desc" || value === "popular" || value === "newest"
    ? value
    : "newest";
}

export async function getAllListings(req: Request, res: Response) {
  try {
    const result = await queryListings({
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      categoryId: typeof req.query.categoryId === "string" ? req.query.categoryId : undefined,
      minPrice: queryNum(req.query.minPrice),
      maxPrice: queryNum(req.query.maxPrice),
      condition:
        req.query.condition === "new" ||
        req.query.condition === "like-new" ||
        req.query.condition === "used" ||
        req.query.condition === "refurbished"
          ? req.query.condition
          : undefined,
      location: typeof req.query.location === "string" ? req.query.location : undefined,
      sort:
        req.query.sort === "price_asc" ||
        req.query.sort === "price_desc" ||
        req.query.sort === "popular" ||
        req.query.sort === "newest"
          ? req.query.sort
          : "newest",
      page: queryNum(req.query.page),
      limit: queryNum(req.query.limit),
      featured: req.query.featured === "true" ? true : req.query.featured === "false" ? false : undefined,
    });
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return fail(res, error, "Could not load listings.");
  }
}

export async function getListingHandler(req: Request, res: Response) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    const listing = await getPublicListing(id);
    return res.json({ data: listing });
  } catch (error) {
    return fail(res, error, "Could not load the listing.");
  }
}

export async function createListingHandler(req: Request, res: Response) {
  try {
    const input = listingSchema.parse(req.body);
    const listing = await createListing(req.authUser!.id, input);
    return res.status(201).json({ data: listing, message: "Listing submitted for review." });
  } catch (error) {
    return fail(res, error, "Could not create listing.");
  }
}

export async function getMyListingsHandler(req: Request, res: Response) {
  try {
    const listings = await listSellerListings(req.authUser!.id);
    return res.json({ data: listings });
  } catch (error) {
    return fail(res, error, "Could not load your listings.");
  }
}

export async function updateListingHandler(req: Request, res: Response) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    const input = listingSchema.partial().parse(req.body);
    const listing = await updateListing(req.authUser!.id, id, input);
    return res.json({ data: listing, message: "Listing updated." });
  } catch (error) {
    return fail(res, error, "Could not update listing.");
  }
}

export async function promoteListingHandler(req: Request, res: Response) {
  try {
    const isFeatured = req.body?.isFeatured === true;
    const listing = await promoteListing(req.authUser!, String(req.params.id ?? ""), isFeatured);
    return res.json({
      data: listing,
      message: isFeatured ? "Listing promoted to featured." : "Featured promotion removed.",
    });
  } catch (error) {
    return fail(res, error, "Could not update featured status.");
  }
}

export async function deleteListingHandler(req: Request, res: Response) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    await deleteListing(req.authUser!.id, id);
    return res.json({ message: "Listing deleted." });
  } catch (error) {
    return fail(res, error, "Could not delete listing.");
  }
}

export async function adminListListingsHandler(req: Request, res: Response) {
  try {
    const result = await adminListListings({
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      status:
        req.query.status === "pending" ||
        req.query.status === "approved" ||
        req.query.status === "rejected" ||
        req.query.status === "sold" ||
        req.query.status === "active"
          ? req.query.status
          : undefined,
      categoryId: typeof req.query.categoryId === "string" ? req.query.categoryId : undefined,
      sellerId: typeof req.query.sellerId === "string" ? req.query.sellerId : undefined,
      featured: req.query.featured === "true" ? true : req.query.featured === "false" ? false : undefined,
      page: queryNum(req.query.page),
      limit: queryNum(req.query.limit),
      sort: querySort(req.query.sort),
    });
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return fail(res, error, "Could not load listings.");
  }
}

export async function adminReviewListingHandler(req: Request, res: Response) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    const patch = adminReviewSchema.parse(req.body);
    const listing = await adminReviewListing(id, patch);
    return res.json({ data: listing, message: "Listing updated." });
  } catch (error) {
    return fail(res, error, "Could not review listing.");
  }
}
