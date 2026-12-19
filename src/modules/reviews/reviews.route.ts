import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import {
  createReviewHandler,
  getReviewForOrderHandler,
  listMyReviewsHandler,
} from "./reviews.controller.js";

export const reviewsRouter = Router();

reviewsRouter.use(requireAuth);

reviewsRouter.get("/me", listMyReviewsHandler);
reviewsRouter.get("/order/:orderId", getReviewForOrderHandler);
reviewsRouter.post("/", createReviewHandler);
