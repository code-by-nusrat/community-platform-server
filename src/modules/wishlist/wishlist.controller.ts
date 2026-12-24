import type { Request, Response } from "express";

import { addToWishlist, listWishlist, removeFromWishlist } from "./wishlist.service.js";

function fail(res: Response, error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  const status = message.includes("not found") ? 404 : message.includes("Invalid") ? 400 : 500;
  if (status >= 500) console.error("[wishlist]", message);
  return res.status(status).json({ error: { message: status >= 500 ? fallback : message } });
}

export async function getWishlistHandler(req: Request, res: Response) {
  try {
    const items = await listWishlist(req.authUser!.id);
    return res.json({ items });
  } catch (error) {
    return fail(res, error, "Could not load your wishlist.");
  }
}

export async function addWishlistHandler(req: Request, res: Response) {
  try {
    const listingId = typeof req.body?.listingId === "string" ? req.body.listingId : "";
    const result = await addToWishlist(req.authUser!.id, listingId);
    return res.json({ ...result, message: "Saved to wishlist." });
  } catch (error) {
    return fail(res, error, "Could not save listing.");
  }
}

export async function removeWishlistHandler(req: Request, res: Response) {
  try {
    const result = await removeFromWishlist(req.authUser!.id, String(req.params.listingId ?? ""));
    return res.json({ ...result, message: "Removed from wishlist." });
  } catch (error) {
    return fail(res, error, "Could not remove listing.");
  }
}
