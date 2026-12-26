
import { Router } from "express";

import {
  requireAuth,
  requireActiveAccount,
} from "../../middleware/auth.js";

import {
  requireApprovedSeller,
  requireRole,
} from "../../middleware/rbac.js";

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

// Public routes
listingsRouter.get("/", getAllListings);

// Seller: view own listings
// IMPORTANT: Keep this BEFORE /:id
listingsRouter.get(
  "/mine",
  requireAuth,
  requireApprovedSeller,
  getMyListingsHandler,
);

// Admin routes
listingsRouter.get(
  "/admin/all",
  requireAuth,
  requireRole("admin"),
  adminListListingsHandler,
);

listingsRouter.patch(
  "/admin/:id/review",
  requireAuth,
  requireActiveAccount,
  requireRole("admin"),
  adminReviewListingHandler,
);

// Seller actions
listingsRouter.post(
  "/",
  requireAuth,
  requireActiveAccount,
  requireApprovedSeller,
  createListingHandler,
);

listingsRouter.patch(
  "/:id/promote",
  requireAuth,
  requireActiveAccount,
  requireApprovedSeller,
  promoteListingHandler,
);

listingsRouter.patch(
  "/:id",
  requireAuth,
  requireActiveAccount,
  requireApprovedSeller,
  updateListingHandler,
);

listingsRouter.delete(
  "/:id",
  requireAuth,
  requireActiveAccount,
  requireApprovedSeller,
  deleteListingHandler,
);

// Keep this LAST among GET routes
listingsRouter.get("/:id", getListingHandler);
