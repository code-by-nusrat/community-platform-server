import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import { requireApprovedSeller, requireRole } from "../../middleware/rbac.js";
import {
  adminListListingsHandler,
  adminReviewListingHandler,
  createListingHandler,
  deleteListingHandler,
  getAllListings,
  getListingHandler,
  getMyListingsHandler,
  promoteListingHandler,
  updateListingHandler,
} from "./listings.controller.js";

export const listingsRouter = Router();

listingsRouter.get("/", getAllListings);
listingsRouter.get("/mine", requireAuth, requireApprovedSeller, getMyListingsHandler);
listingsRouter.get("/admin/all", requireAuth, requireRole("admin"), adminListListingsHandler);
listingsRouter.patch(
  "/admin/:id/review",
  requireAuth,
  requireRole("admin"),
  adminReviewListingHandler,
);
listingsRouter.get("/:id", getListingHandler);
listingsRouter.post("/", requireAuth, requireApprovedSeller, createListingHandler);
listingsRouter.patch("/:id", requireAuth, requireApprovedSeller, updateListingHandler);
listingsRouter.patch("/:id/promote", requireAuth, promoteListingHandler);
listingsRouter.delete("/:id", requireAuth, requireApprovedSeller, deleteListingHandler);
