import type { Request, Response } from "express";
import { ZodError, z } from "zod";

import listingsService from "./listings.service.js";

const createListingSchema = z.object({
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().min(10).max(4000),
  images: z.array(z.string().url()).min(1).max(10),
  price: z.number().positive(),
  categoryId: z.string().trim().min(1),
  condition: z.enum(["new", "like-new", "used", "refurbished"]),
  location: z.string().trim().min(2).max(120),
});

const getAllListings = async (_req: Request, res: Response) => {
  const listings = await listingsService.loadAllListings();
  res.json({ data: listings });
};

const createListing = async (req: Request, res: Response) => {
  try {
    const input = createListingSchema.parse(req.body);
    const listing = await listingsService.createListing({
      ...input,
      sellerId: req.authUser!.id,
    });
    return res.status(201).json({ data: listing, message: "Listing created." });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ error: { message: error.issues[0]?.message ?? "Invalid listing." } });
    }
    return res.status(500).json({ error: { message: "Could not create listing." } });
  }
};

export default {
  getAllListings,
  createListing,
};
