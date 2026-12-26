
import { Router } from "express";

import {
  requireAuth,
  requireActiveAccount,
} from "../../middleware/auth.js";

import {
  requireApprovedSeller,
  requireBuyer,
} from "../../middleware/rbac.js";

import {
  orderCreateIpLimit,
  orderCreateLimit,
} from "../../middleware/rateLimit.js";

import {
  createOrderHandler,
  getOrderHandler,
  getOrderInvoiceMetaHandler,
  getOrderInvoicePdfHandler,
  getOrderReceiptHandler,
  getOrderSummaryHandler,
  getSellerSummaryHandler,
  listMyOrdersHandler,
  listSellerSalesHandler,
  markOrderDeliveredHandler,
  markOrderShippedHandler,
} from "./orders.controller.js";

export const ordersRouter = Router();

ordersRouter.use(requireAuth);

// Read-only routes: suspended users can still view their history.
ordersRouter.get("/summary", getOrderSummaryHandler);
ordersRouter.get(
  "/seller-summary",
  requireApprovedSeller,
  getSellerSummaryHandler,
);
ordersRouter.get(
  "/sales",
  requireApprovedSeller,
  listSellerSalesHandler,
);
ordersRouter.get("/", listMyOrdersHandler);
ordersRouter.get("/:id/receipt", getOrderReceiptHandler);
ordersRouter.get("/:id/invoice.pdf", getOrderInvoicePdfHandler);
ordersRouter.get("/:id/invoice", getOrderInvoiceMetaHandler);
ordersRouter.get("/:id", getOrderHandler);

// Purchase: suspended users cannot buy.
ordersRouter.post(
  "/",
  requireActiveAccount,
  requireBuyer,
  orderCreateIpLimit,
  orderCreateLimit,
  createOrderHandler,
);

// Order-changing actions: account must be active.
ordersRouter.patch(
  "/:id/ship",
  requireActiveAccount,
  requireApprovedSeller,
  markOrderShippedHandler,
);

ordersRouter.patch(
  "/:id/deliver",
  requireActiveAccount,
  markOrderDeliveredHandler,
);
