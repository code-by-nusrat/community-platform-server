import { Router } from "express";

import { requireActiveAccount, requireAuth } from "../../middleware/auth.js";
import { requireRole } from "../../middleware/rbac.js";
import { sellerApplicationIpLimit, sellerApplicationLimit } from "../../middleware/rateLimit.js";
import {
  createSellerApplicationHandler,
  getMySellerApplicationHandler,
  listSellerApplicationsHandler,
  reviewSellerApplicationHandler,
  updateMySellerProfileHandler,
} from "./sellerApplications.controller.js";

export const sellerApplicationsRouter = Router();

sellerApplicationsRouter.post("/", requireAuth, requireActiveAccount, sellerApplicationIpLimit, sellerApplicationLimit, createSellerApplicationHandler);
sellerApplicationsRouter.get("/me", requireAuth, getMySellerApplicationHandler);
sellerApplicationsRouter.patch("/profile", requireAuth, requireActiveAccount, updateMySellerProfileHandler);
sellerApplicationsRouter.get("/", requireAuth, requireRole("admin"), listSellerApplicationsHandler);
sellerApplicationsRouter.patch(
  "/:id/review",
  requireAuth,
  requireActiveAccount,
  requireRole("admin"),
  reviewSellerApplicationHandler,
);
