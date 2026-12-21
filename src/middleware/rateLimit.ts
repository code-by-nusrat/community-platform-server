import type { NextFunction, Request, Response } from "express";

type Bucket = { count: number; resetAt: number };

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 20;
const buckets = new Map<string, Bucket>();

/** Lightweight per-user (or per-IP for guests) limiter for the assistant endpoint. */
export function chatRateLimit(req: Request, res: Response, next: NextFunction) {
  const key = req.authUser?.id ?? req.ip ?? "anonymous";
  const now = Date.now();
  let bucket = buckets.get(key);

  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + WINDOW_MS };
    buckets.set(key, bucket);
  }

  if (buckets.size > 500) {
    for (const [bucketKey, value] of buckets) {
      if (now >= value.resetAt) buckets.delete(bucketKey);
    }
  }

  if (bucket.count >= MAX_REQUESTS) {
    res.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
    return res.status(429).json({
      error: { message: "Too many assistant requests. Please wait a moment and try again." },
    });
  }

  bucket.count += 1;
  return next();
}
