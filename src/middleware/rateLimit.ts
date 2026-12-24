import type { NextFunction, Request, Response } from "express";

type Bucket = { count: number; resetAt: number };

type LimitStore = Map<string, Bucket>;

const stores = new Map<string, LimitStore>();

function getStore(name: string) {
  let store = stores.get(name);
  if (!store) {
    store = new Map<string, Bucket>();
    stores.set(name, store);
  }
  return store;
}

function cleanup(store: LimitStore, now: number) {
  if (store.size < 1000) return;
  for (const [key, value] of store) {
    if (now >= value.resetAt) store.delete(key);
  }
}

function getClientIp(req: Request) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0]!.trim();
  }
  return req.ip || req.socket.remoteAddress || "unknown";
}

export type RateLimitOptions = {
  name: string;
  windowMs: number;
  max: number;
  key: "ip" | "user" | "userOrIp";
  message?: string;
};

export function createRateLimit(options: RateLimitOptions) {
  const store = getStore(options.name);
  const message = options.message ?? "Too many requests. Please wait a moment and try again.";

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    cleanup(store, now);

    const userId = req.authUser?.id;
    const ip = getClientIp(req);
    const key =
      options.key === "user"
        ? (userId ? `user:${userId}` : `ip:${ip}`)
        : options.key === "ip"
          ? `ip:${ip}`
          : userId
            ? `user:${userId}`
            : `ip:${ip}`;

    let bucket = store.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      store.set(key, bucket);
    }

    if (bucket.count >= options.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      return res.status(429).json({ error: { message } });
    }

    bucket.count += 1;
    return next();
  };
}

// In-memory SSE connection tracking (single-instance). For multi-instance deployments,
// use a shared store (e.g. Redis) to coordinate limits across processes.
const sseConnections = new Map<string, number>();

export function createSseConnectionLimit(options: { name: string; maxPerUser: number; message?: string }) {
  return (req: Request, res: Response, next: NextFunction) => {
    const userId = req.authUser?.id;
    if (!userId) return next();
    const key = `${options.name}:user:${userId}`;
    const current = sseConnections.get(key) ?? 0;
    if (current >= options.maxPerUser) {
      return res.status(429).json({ error: { message: options.message ?? "Too many active connections. Please close other tabs and try again." } });
    }
    sseConnections.set(key, current + 1);
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      const nextCount = (sseConnections.get(key) ?? 1) - 1;
      if (nextCount <= 0) sseConnections.delete(key);
      else sseConnections.set(key, nextCount);
    };
    res.on("close", release);
    res.on("finish", release);
    return next();
  };
}

const AI_WINDOW_MS = 60_000;
const AI_MAX_REQUESTS = 20;
const aiBuckets = getStore("ai-chat");

/** Lightweight per-user (or per-IP for guests) limiter for the assistant endpoint. */
export function chatRateLimit(req: Request, res: Response, next: NextFunction) {
  const key = req.authUser?.id ?? getClientIp(req) ?? "anonymous";
  const now = Date.now();
  let bucket = aiBuckets.get(key);

  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + AI_WINDOW_MS };
    aiBuckets.set(key, bucket);
  }

  cleanup(aiBuckets, now);

  if (bucket.count >= AI_MAX_REQUESTS) {
    res.setHeader("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
    return res.status(429).json({
      error: { message: "Too many assistant requests. Please wait a moment and try again." },
    });
  }

  bucket.count += 1;
  return next();
}

// Preconfigured limiters (in-memory, single-instance). Multi-instance production should use a shared store.
export const orderCreateLimit = createRateLimit({ name: "order-create", windowMs: 60_000, max: 10, key: "user", message: "Too many order attempts. Please wait and try again." });
export const orderCreateIpLimit = createRateLimit({ name: "order-create-ip", windowMs: 60_000, max: 30, key: "ip", message: "Too many order attempts. Please wait and try again." });
export const paymentCheckoutLimit = createRateLimit({ name: "payment-checkout", windowMs: 60_000, max: 10, key: "user", message: "Too many payment attempts. Please wait and try again." });
export const paymentCheckoutIpLimit = createRateLimit({ name: "payment-checkout-ip", windowMs: 60_000, max: 30, key: "ip", message: "Too many payment attempts. Please wait and try again." });
export const paymentVerifyLimit = createRateLimit({ name: "payment-verify", windowMs: 60_000, max: 20, key: "user", message: "Too many payment verification attempts. Please wait and try again." });
export const paymentVerifyIpLimit = createRateLimit({ name: "payment-verify-ip", windowMs: 60_000, max: 40, key: "ip", message: "Too many payment verification attempts. Please wait and try again." });
export const messageSendLimit = createRateLimit({ name: "message-send", windowMs: 60_000, max: 20, key: "user", message: "You are sending messages too quickly. Please wait a moment." });
export const messageSendIpLimit = createRateLimit({ name: "message-send-ip", windowMs: 60_000, max: 40, key: "ip", message: "You are sending messages too quickly. Please wait a moment." });
export const sellerApplicationLimit = createRateLimit({ name: "seller-application", windowMs: 60 * 60_000, max: 5, key: "user", message: "Too many seller application requests. Please try again later." });
export const sellerApplicationIpLimit = createRateLimit({ name: "seller-application-ip", windowMs: 60 * 60_000, max: 10, key: "ip", message: "Too many seller application requests. Please try again later." });
export const reviewCreateLimit = createRateLimit({ name: "review-create", windowMs: 60 * 60_000, max: 10, key: "user", message: "Too many review submissions. Please try again later." });
export const reviewCreateIpLimit = createRateLimit({ name: "review-create-ip", windowMs: 60 * 60_000, max: 20, key: "ip", message: "Too many review submissions. Please try again later." });
export const notificationMutationLimit = createRateLimit({ name: "notification-mutation", windowMs: 60_000, max: 60, key: "user", message: "Too many notification requests. Please wait a moment." });
export const adminMutationLimit = createRateLimit({ name: "admin-mutation", windowMs: 60_000, max: 60, key: "user", message: "Too many admin requests. Please slow down." });
export const adminMutationIpLimit = createRateLimit({ name: "admin-mutation-ip", windowMs: 60_000, max: 120, key: "ip", message: "Too many admin requests. Please slow down." });
export const sseConnectionLimit = createSseConnectionLimit({ name: "messages-sse", maxPerUser: 3 });
