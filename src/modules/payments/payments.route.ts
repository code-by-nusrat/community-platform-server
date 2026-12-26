import { Router } from "express";

import { requireActiveAccount, requireAuth } from "../../middleware/auth.js";
import { requireBuyer, requireRole } from "../../middleware/rbac.js";
import {
  paymentCheckoutIpLimit,
  paymentCheckoutLimit,
  paymentVerifyIpLimit,
  paymentVerifyLimit,
} from "../../middleware/rateLimit.js";
import {
  adminPaymentsHandler,
  createCheckoutHandler,
  myPaymentsHandler,
  verifyPaymentHandler,
} from "./payments.controller.js";

export const paymentsRouter = Router();

paymentsRouter.post("/checkout", requireAuth, requireActiveAccount, requireBuyer, paymentCheckoutIpLimit, paymentCheckoutLimit, createCheckoutHandler);
paymentsRouter.post("/verify", requireAuth, requireActiveAccount, requireBuyer, paymentVerifyIpLimit, paymentVerifyLimit, verifyPaymentHandler);
paymentsRouter.get("/my", requireAuth, myPaymentsHandler);
paymentsRouter.get("/admin", requireAuth, requireRole("admin"), adminPaymentsHandler);
