import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import { requireRole } from "../../middleware/rbac.js";
import {
  adminPaymentsHandler,
  createCheckoutHandler,
  myPaymentsHandler,
  verifyPaymentHandler,
} from "./payments.controller.js";

export const paymentsRouter = Router();

paymentsRouter.post("/checkout", requireAuth, createCheckoutHandler);
paymentsRouter.post("/verify", requireAuth, verifyPaymentHandler);
paymentsRouter.get("/my", requireAuth, myPaymentsHandler);
paymentsRouter.get("/admin", requireAuth, requireRole("admin"), adminPaymentsHandler);
