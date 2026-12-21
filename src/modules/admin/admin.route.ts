import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import { requireRole } from "../../middleware/rbac.js";
import {
  analyticsHandler,
  deleteListingHandler,
  deleteReviewHandler,
  ordersHandler,
  overviewHandler,
  refundOrderHandler,
  reviewsHandler,
  sellerDetailHandler,
  sellersHandler,
  transactionsHandler,
  updateUserHandler,
  userDetailHandler,
  userOrdersHandler,
  usersHandler,
} from "./admin.controller.js";

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole("admin"));

adminRouter.get("/overview", overviewHandler);
adminRouter.get("/analytics", analyticsHandler);
adminRouter.get("/users", usersHandler);
adminRouter.get("/users/:id/orders", userOrdersHandler);
adminRouter.get("/users/:id", userDetailHandler);
adminRouter.patch("/users/:id", updateUserHandler);
adminRouter.get("/sellers", sellersHandler);
adminRouter.get("/sellers/:id/details", sellerDetailHandler);
adminRouter.delete("/listings/:id", deleteListingHandler);
adminRouter.get("/orders", ordersHandler);
adminRouter.patch("/orders/:id/refund", refundOrderHandler);
adminRouter.get("/reviews", reviewsHandler);
adminRouter.delete("/reviews/:id", deleteReviewHandler);
adminRouter.get("/transactions", transactionsHandler);
