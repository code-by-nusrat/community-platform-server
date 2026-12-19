import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import { requireRole } from "../../middleware/rbac.js";
import {
  createSellerApplicationHandler,
  getMySellerApplicationHandler,
  listSellerApplicationsHandler,
  reviewSellerApplicationHandler,
} from "./sellerApplications.controller.js";

export const sellerApplicationsRouter = Router();

sellerApplicationsRouter.post("/", requireAuth, createSellerApplicationHandler);
sellerApplicationsRouter.get("/me", requireAuth, getMySellerApplicationHandler);
sellerApplicationsRouter.get("/", requireAuth, requireRole("admin"), listSellerApplicationsHandler);
sellerApplicationsRouter.patch(
  "/:id/review",
  requireAuth,
  requireRole("admin"),
  reviewSellerApplicationHandler,
);
