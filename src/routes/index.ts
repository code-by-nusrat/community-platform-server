import { Router } from "express";

import { adminRouter } from "../modules/admin/admin.route.js";
import { assistantRouter } from "../modules/assistant/assistant.route.js";
import { categoriesRouter } from "../modules/categories/categories.route.js";
import { listingsRouter } from "../modules/listings/listings.route.js";
import { notificationsRouter } from "../modules/notifications/notifications.route.js";
import { ordersRouter } from "../modules/orders/orders.route.js";
import { paymentsRouter } from "../modules/payments/payments.route.js";
import { reviewsRouter } from "../modules/reviews/reviews.route.js";
import { sellerApplicationsRouter } from "../modules/sellerApplications/sellerApplications.route.js";
import { testimonialsRouter } from "../modules/testimonials/testimonials.route.js";

const router = Router();

router.use("/admin", adminRouter);
router.use("/assistant", assistantRouter);
router.use("/categories", categoriesRouter);
router.use("/listings", listingsRouter);
router.use("/orders", ordersRouter);
router.use("/payments", paymentsRouter);
router.use("/reviews", reviewsRouter);
router.use("/seller-applications", sellerApplicationsRouter);
router.use("/notifications", notificationsRouter);
router.use("/testimonials", testimonialsRouter);

export default router;
