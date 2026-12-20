import type { Request, Response } from "express";
import { ZodError, z } from "zod";

import {
  createCheckout,
  handleStripeWebhook,
  listAllPayments,
  listMyPayments,
  verifyCheckoutSession,
} from "./payments.service.js";

const checkoutSchema = z.object({ orderId: z.string().trim().min(1) });
const verifySchema = z.object({ sessionId: z.string().trim().min(1) });

function fail(res: Response, error: unknown, fallback: string) {
  if (error instanceof ZodError) {
    return res.status(400).json({ error: { message: error.issues[0]?.message ?? "Invalid request." } });
  }
  const message = error instanceof Error ? error.message : fallback;
  const status = message.includes("not found")
    ? 404
    : message.includes("Invalid")
      ? 400
      : message.includes("already")
        ? 409
        : message.includes("cannot be paid") || message.includes("not been completed")
          ? 409
          : 500;
  return res.status(status).json({ error: { message } });
}

export async function createCheckoutHandler(req: Request, res: Response) {
  try {
    const { orderId } = checkoutSchema.parse(req.body);
    const result = await createCheckout(req.authUser!, orderId);
    return res.status(result.mode === "demo" ? 200 : 201).json(result);
  } catch (error) {
    return fail(res, error, "Could not start payment.");
  }
}

export async function verifyPaymentHandler(req: Request, res: Response) {
  try {
    const { sessionId } = verifySchema.parse(req.body);
    const result = await verifyCheckoutSession(req.authUser!, sessionId);
    return res.json(result);
  } catch (error) {
    return fail(res, error, "Could not verify payment.");
  }
}

export async function stripeWebhookHandler(req: Request, res: Response) {
  try {
    const signature = req.headers["stripe-signature"];
    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body ?? {}));
    const result = await handleStripeWebhook(rawBody, typeof signature === "string" ? signature : undefined);
    return res.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Webhook error.";
    return res.status(400).json({ error: { message } });
  }
}

export async function myPaymentsHandler(req: Request, res: Response) {
  try {
    const payments = await listMyPayments(req.authUser!.id);
    return res.json({ payments });
  } catch (error) {
    return fail(res, error, "Could not load payments.");
  }
}

export async function adminPaymentsHandler(_req: Request, res: Response) {
  try {
    const payments = await listAllPayments();
    return res.json({ payments });
  } catch (error) {
    return fail(res, error, "Could not load transactions.");
  }
}
