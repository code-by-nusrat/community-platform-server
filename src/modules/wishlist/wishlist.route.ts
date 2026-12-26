import { Router } from "express";

import { requireActiveAccount, requireAuth } from "../../middleware/auth.js";
import {
  addWishlistHandler,
  getWishlistHandler,
  removeWishlistHandler,
} from "./wishlist.controller.js";

export const wishlistRouter = Router();

wishlistRouter.use(requireAuth);

wishlistRouter.get("/", getWishlistHandler);
wishlistRouter.post("/", requireActiveAccount, addWishlistHandler);
wishlistRouter.delete("/:listingId", requireActiveAccount, removeWishlistHandler);
