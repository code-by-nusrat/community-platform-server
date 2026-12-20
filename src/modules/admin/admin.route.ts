import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import { requireRole } from "../../middleware/rbac.js";
import {
  analyticsHandler,
  deleteReviewHandler,
  ordersHandler,
  overviewHandler,
  refundOrderHandler,
  reviewsHandler,
  sellersHandler,
  transactionsHandler,
  updateUserHandler,
  userOrdersHandler,
  usersHandler,
} from "./admin.controller.js";

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole("admin"));

adminRouter.get("/overview", overviewHandler);
adminRouter.get("/analytics", analyticsHandler);
adminRouter.get("/users", usersHandler);
adminRouter.patch("/users/:id", updateUserHandler);
adminRouter.get("/users/:id/orders", userOrdersHandler);
adminRouter.get("/sellers", sellersHandler);
adminRouter.get("/orders", ordersHandler);
adminRouter.patch("/orders/:id/refund", refundOrderHandler);
adminRouter.get("/reviews", reviewsHandler);
adminRouter.delete("/reviews/:id", deleteReviewHandler);
adminRouter.get("/transactions", transactionsHandler);
