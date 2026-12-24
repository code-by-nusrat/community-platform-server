
import { Router } from "express";

import {
  overviewHandler,
  analyticsHandler,
  usersHandler,
  updateUserHandler,
  userOrdersHandler,
  userDetailHandler,
  sellersHandler,
  sellerDetailHandler,
  deleteListingHandler,
  ordersHandler,
  refundOrderHandler,
  reviewsHandler,
  deleteReviewHandler,
  transactionsHandler,
} from "./admin.controller.js";

import { requireAuth } from "../../middleware/auth.js";
import { requireRole } from "../../middleware/rbac.js";
import { adminMutationIpLimit, adminMutationLimit } from "../../middleware/rateLimit.js";

const router = Router();

// Protect every admin endpoint
router.use(requireAuth, requireRole("admin"));

router.get("/overview", overviewHandler);
router.get("/analytics", analyticsHandler);

router.get("/users", usersHandler);
router.patch("/users/:id", adminMutationIpLimit, adminMutationLimit, updateUserHandler);
router.get("/users/:id/orders", userOrdersHandler);
router.get("/users/:id", userDetailHandler);

router.get("/sellers", sellersHandler);
router.get("/sellers/:id", sellerDetailHandler);

router.delete("/listings/:id", adminMutationIpLimit, adminMutationLimit, deleteListingHandler);

router.get("/orders", ordersHandler);
router.patch("/orders/:id/refund", adminMutationIpLimit, adminMutationLimit, refundOrderHandler);

router.get("/reviews", reviewsHandler);
router.delete("/reviews/:id", adminMutationIpLimit, adminMutationLimit, deleteReviewHandler);

router.get("/transactions", transactionsHandler);

export default router;
