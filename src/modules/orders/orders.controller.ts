import type { Request, Response } from "express";
import { MongoServerError } from "mongodb";
import { ZodError, z } from "zod";

import { ForbiddenError } from "../../middleware/rbac.js";
import {
  createOrder,
  findMyOrder,
  getOrderReceipt,
  getOrderSummary,
  getSellerSummary,
  listMyOrders,
  listSellerSales,
  markOrderDelivered,
  markOrderShipped,
} from "./orders.service.js";
import { getInvoiceMetadata, streamOrderInvoicePdf } from "./invoice.service.js";

const createSchema = z.object({
  listingId: z.string().trim().min(1),
  shippingAddress: z.string().trim().min(5).max(500),
});

function fail(res: Response, error: unknown, fallback: string) {
  if (error instanceof ZodError) {
    return res.status(400).json({ error: { message: error.issues[0]?.message ?? "Invalid request." } });
  }
  if (error instanceof ForbiddenError) {
    return res.status(403).json({ error: { message: error.message } });
  }
  if (error instanceof MongoServerError && error.code === 11000) {
    return res.status(409).json({ error: { message: "This listing is no longer available for purchase." } });
  }
  const message = error instanceof Error ? error.message : fallback;
  const status = message.includes("not found")
    ? 404
    : message.includes("Invalid")
      ? 400
      : message.includes("do not have access")
        ? 403
        : message.includes("cannot") || message.includes("already") || message.includes("Only") || message.includes("available")
          ? 409
          : 500;
  const safeMessage = status >= 500 ? fallback : message;
  if (status >= 500) console.error("[orders]", message);
  return res.status(status).json({ error: { message: safeMessage } });
}

function idFromParams(req: Request) {
  return typeof req.params.id === "string" ? req.params.id : undefined;
}

export async function createOrderHandler(req: Request, res: Response) {
  console.log("🔥 CREATE ORDER ROUTE HIT", {
    method: req.method,
    url: req.originalUrl,
    body: req.body,
    user: req.authUser?.id,
  });

  try {
    const input = createSchema.parse(req.body);

    console.log("✅ ORDER INPUT VALIDATED", input);

    const order = await createOrder(req.authUser!, input);

    console.log("✅ ORDER CREATED", order._id);

    return res.status(201).json({ message: "Order placed.", order });
  } catch (error) {
    console.error("❌ CREATE ORDER ERROR:", error);
    return fail(res, error, "Could not place the order.");
  }
}

export async function listMyOrdersHandler(req: Request, res: Response) {
  try {
    const orders = await listMyOrders(req.authUser!.id);
    return res.json({ orders });
  } catch (error) {
    return fail(res, error, "Could not load orders.");
  }
}

export async function listSellerSalesHandler(req: Request, res: Response) {
  try {
    const orders = await listSellerSales(req.authUser!.id);
    return res.json({ orders });
  } catch (error) {
    return fail(res, error, "Could not load sales.");
  }
}

export async function getSellerSummaryHandler(req: Request, res: Response) {
  try {
    const summary = await getSellerSummary(req.authUser!.id);
    return res.json({ summary });
  } catch (error) {
    return fail(res, error, "Could not load seller summary.");
  }
}

export async function getOrderSummaryHandler(req: Request, res: Response) {
  try {
    const summary = await getOrderSummary(req.authUser!.id);
    return res.json({ summary });
  } catch (error) {
    return fail(res, error, "Could not load the dashboard summary.");
  }
}

export async function getOrderHandler(req: Request, res: Response) {
  try {
    const id = idFromParams(req);
    if (!id) return res.status(400).json({ error: { message: "Invalid order id." } });
    const order = await findMyOrder(req.authUser!.id, id);
    return res.json({ order });
  } catch (error) {
    return fail(res, error, "Could not load the order.");
  }
}


export async function markOrderShippedHandler(req: Request, res: Response) {
  try {
    const id = idFromParams(req);
    if (!id) return res.status(400).json({ error: { message: "Invalid order id." } });
    const order = await markOrderShipped(req.authUser!, id);
    return res.json({ message: "Order marked as shipped.", order });
  } catch (error) {
    return fail(res, error, "Could not update the order.");
  }
}

export async function markOrderDeliveredHandler(req: Request, res: Response) {
  try {
    const id = idFromParams(req);
    if (!id) return res.status(400).json({ error: { message: "Invalid order id." } });
    const order = await markOrderDelivered(req.authUser!.id, id);
    return res.json({ message: "Order marked as delivered.", order });
  } catch (error) {
    return fail(res, error, "Could not update the order.");
  }
}

export async function getOrderReceiptHandler(req: Request, res: Response) {
  try {
    const id = idFromParams(req);
    if (!id) return res.status(400).json({ error: { message: "Invalid order id." } });
    const receipt = await getOrderReceipt(req.authUser!.id, id);
    return res.json({ receipt });
  } catch (error) {
    return fail(res, error, "Could not create the receipt.");
  }
}

export async function getOrderInvoicePdfHandler(req: Request, res: Response) {
  try {
    const id = idFromParams(req);
    if (!id) return res.status(400).json({ error: { message: "Invalid order id." } });
    await streamOrderInvoicePdf(req.authUser!.id, id, res);
  } catch (error) {
    return fail(res, error, "Could not generate the PDF invoice.");
  }
}

export async function getOrderInvoiceMetaHandler(req: Request, res: Response) {
  try {
    const id = idFromParams(req);
    if (!id) return res.status(400).json({ error: { message: "Invalid order id." } });
    return res.json({ invoice: await getInvoiceMetadata(req.authUser!.id, id) });
  } catch (error) {
    return fail(res, error, "Could not load invoice details.");
  }
}
