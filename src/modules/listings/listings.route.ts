import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import { requireApprovedSeller } from "../../middleware/rbac.js";
import listingsController from "./listings.controller.js";

export const listingsRouter = Router();

listingsRouter.get("/", listingsController.getAllListings);
listingsRouter.post("/", requireAuth, requireApprovedSeller, listingsController.createListing);

