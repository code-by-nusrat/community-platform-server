import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import { requireApprovedSeller } from "../../middleware/rbac.js";
import {
  createOrderHandler,
  getOrderHandler,
  getOrderReceiptHandler,
  getOrderSummaryHandler,
  listMyOrdersHandler,
  markOrderDeliveredHandler,
  markOrderPaidHandler,
  markOrderShippedHandler,
} from "./orders.controller.js";

export const ordersRouter = Router();

ordersRouter.use(requireAuth);

ordersRouter.get("/summary", getOrderSummaryHandler);
ordersRouter.post("/", createOrderHandler);
ordersRouter.get("/", listMyOrdersHandler);
ordersRouter.get("/:id/receipt", getOrderReceiptHandler);
ordersRouter.patch("/:id/pay", markOrderPaidHandler);
ordersRouter.patch("/:id/ship", requireApprovedSeller, markOrderShippedHandler);
ordersRouter.patch("/:id/deliver", markOrderDeliveredHandler);
ordersRouter.get("/:id", getOrderHandler);
