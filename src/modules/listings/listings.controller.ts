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
  const status = message.includes("not found") ? 404 : message.includes("Invalid") ? 400 : message.includes("access") ? 403 : 409;
  const known = status < 500;
  if (!known) console.error("[listings]", message);
  return res.status(status).json({ error: { message: known ? message : fallback } });
}

function parseString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parsePositiveNumber(name: string, value: unknown, options?: { integer?: boolean; min?: number; max?: number }) {
  const raw = parseString(value);
  if (raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num) || (options?.integer && !Number.isInteger(num)) || num < (options?.min ?? 0) || (options?.max !== undefined && num > options.max)) {
    throw new Error(`Invalid ${name}.`);
  }
  return num;
}

function parseSort(value: unknown) {
  const raw = parseString(value);
  if (raw === undefined) return "newest" as const;
  if (raw === "price_asc" || raw === "price_desc" || raw === "popular" || raw === "newest") return raw;
  throw new Error("Invalid sort value.");
}

function parseCondition(value: unknown) {
  const raw = parseString(value);
  if (raw === undefined) return undefined;
  if (raw === "new" || raw === "like-new" || raw === "used" || raw === "refurbished") return raw;
  throw new Error("Invalid condition.");
}

export async function getAllListings(req: Request, res: Response) {
  try {
    const minPrice = parsePositiveNumber("minPrice", req.query.minPrice, { min: 0 });
    const maxPrice = parsePositiveNumber("maxPrice", req.query.maxPrice, { min: 0 });
    if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
      return res.status(400).json({ error: { message: "minPrice cannot be greater than maxPrice." } });
    }

    const page = parsePositiveNumber("page", req.query.page, { integer: true, min: 1 });
    const limit = parsePositiveNumber("limit", req.query.limit, { integer: true, min: 1, max: 50 });
    const result = await queryListings({
      search: parseString(req.query.search),
      categoryId: parseString(req.query.categoryId),
      minPrice,
      maxPrice,
      condition: parseCondition(req.query.condition),
      location: parseString(req.query.location),
      sort: parseSort(req.query.sort),
      page,
      limit,
      featured: req.query.featured === "true" ? true : req.query.featured === "false" ? false : undefined,
    });
    return res.json({
      data: result.items,
      meta: {
        ...result.meta,
        currentPage: result.meta.page,
        totalItems: result.meta.total,
        totalPages: result.meta.totalPages,
      },
    });
  } catch (error) {
    return fail(res, error, "Could not load listings.");
  }
}

export async function getListingHandler(req: Request, res: Response) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    const viewerKey = req.authUser?.id || req.ip || req.socket.remoteAddress || "anonymous";
    const listing = await getPublicListing(id, viewerKey);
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
      search: parseString(req.query.search),
      status:
        req.query.status === "pending" ||
        req.query.status === "approved" ||
        req.query.status === "rejected" ||
        req.query.status === "sold" ||
        req.query.status === "active"
          ? req.query.status
          : undefined,
      categoryId: parseString(req.query.categoryId),
      sellerId: parseString(req.query.sellerId),
      featured: req.query.featured === "true" ? true : req.query.featured === "false" ? false : undefined,
      page: parsePositiveNumber("page", req.query.page, { integer: true, min: 1 }),
      limit: parsePositiveNumber("limit", req.query.limit, { integer: true, min: 1, max: 50 }),
      sort: parseSort(req.query.sort),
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
