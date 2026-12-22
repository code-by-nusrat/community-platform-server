import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import {
  addWishlistHandler,
  getWishlistHandler,
  removeWishlistHandler,
} from "./wishlist.controller.js";

export const wishlistRouter = Router();

wishlistRouter.use(requireAuth);

wishlistRouter.get("/", getWishlistHandler);
wishlistRouter.post("/", addWishlistHandler);
wishlistRouter.delete("/:listingId", removeWishlistHandler);
