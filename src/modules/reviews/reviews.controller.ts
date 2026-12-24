import type { Request, Response } from "express";
import { ZodError, z } from "zod";

import { createReview, findReviewForOrder, listMyReviews } from "./reviews.service.js";

const createSchema = z.object({
  orderId: z.string().trim().min(1),
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().min(3).max(2000),
});

function fail(res: Response, error: unknown, fallback: string) {
  if (error instanceof ZodError) {
    return res.status(400).json({ error: { message: error.issues[0]?.message ?? "Invalid review." } });
  }
  const message = error instanceof Error ? error.message : fallback;
  const status = message.includes("already reviewed") || message.includes("Only delivered")
    ? 409
    : message.includes("not found") || message.includes("Invalid")
      ? 404
      : 400;
  const known = status < 500;
  if (!known) console.error("[reviews]", message);
  return res.status(status).json({ error: { message: known ? message : fallback } });
}

export async function createReviewHandler(req: Request, res: Response) {
  try {
    const input = createSchema.parse(req.body);
    const review = await createReview(req.authUser!, input);
    return res.status(201).json({ message: "Review submitted.", review });
  } catch (error) {
    return fail(res, error, "Could not submit the review.");
  }
}

export async function listMyReviewsHandler(req: Request, res: Response) {
  try {
    const reviews = await listMyReviews(req.authUser!.id);
    return res.json({ reviews });
  } catch (error) {
    return fail(res, error, "Could not load reviews.");
  }
}

export async function getReviewForOrderHandler(req: Request, res: Response) {
  try {
    const orderId = typeof req.params.orderId === "string" ? req.params.orderId : undefined;
    if (!orderId) {
      return res.status(400).json({ error: { message: "Invalid order id." } });
    }
    const review = await findReviewForOrder(req.authUser!.id, orderId);
    return res.json({ review });
  } catch (error) {
    return fail(res, error, "Could not check the review.");
  }
}
