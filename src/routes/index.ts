import { Router } from "express";

import { listingsRouter } from "../modules/listings/listings.route.js";
import { notificationsRouter } from "../modules/notifications/notifications.route.js";
import { ordersRouter } from "../modules/orders/orders.route.js";
import { reviewsRouter } from "../modules/reviews/reviews.route.js";
import { sellerApplicationsRouter } from "../modules/sellerApplications/sellerApplications.route.js";

const router = Router();

router.use("/listings", listingsRouter);
router.use("/orders", ordersRouter);
router.use("/reviews", reviewsRouter);
router.use("/seller-applications", sellerApplicationsRouter);
router.use("/notifications", notificationsRouter);

export default router;
