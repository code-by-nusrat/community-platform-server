import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import { requireApprovedSeller } from "../../middleware/rbac.js";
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
  markOrderPaidHandler,
  markOrderShippedHandler,
} from "./orders.controller.js";

export const ordersRouter = Router();

ordersRouter.use(requireAuth);

ordersRouter.get("/summary", getOrderSummaryHandler);
ordersRouter.get("/seller-summary", requireApprovedSeller, getSellerSummaryHandler);
ordersRouter.get("/sales", requireApprovedSeller, listSellerSalesHandler);
ordersRouter.post("/", createOrderHandler);
ordersRouter.get("/", listMyOrdersHandler);
ordersRouter.get("/:id/receipt", getOrderReceiptHandler);
ordersRouter.get("/:id/invoice.pdf", getOrderInvoicePdfHandler);
ordersRouter.get("/:id/invoice", getOrderInvoiceMetaHandler);
ordersRouter.patch("/:id/pay", markOrderPaidHandler);
ordersRouter.patch("/:id/ship", requireApprovedSeller, markOrderShippedHandler);
ordersRouter.patch("/:id/deliver", markOrderDeliveredHandler);
ordersRouter.get("/:id", getOrderHandler);
