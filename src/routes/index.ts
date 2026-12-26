import { Router } from "express";

import accountRouter from "../modules/account/account.route.js";
import adminRouter from "../modules/admin/admin.route.js";
import { aiRouter } from "../modules/ai/ai.route.js";
import { categoriesRouter } from "../modules/categories/categories.route.js";
import { emailRouter } from "../modules/email/email.route.js";
import { listingsRouter } from "../modules/listings/listings.route.js";
import { messagesRouter } from "../modules/messages/messages.route.js";
import { notificationsRouter } from "../modules/notifications/notifications.route.js";
import { ordersRouter } from "../modules/orders/orders.route.js";
import { paymentsRouter } from "../modules/payments/payments.route.js";
import { reviewsRouter } from "../modules/reviews/reviews.route.js";
import { sellerApplicationsRouter } from "../modules/sellerApplications/sellerApplications.route.js";
import { testimonialsRouter } from "../modules/testimonials/testimonials.route.js";
import { wishlistRouter } from "../modules/wishlist/wishlist.route.js";

const router = Router();

router.use("/account", accountRouter);
router.use("/admin", adminRouter);
router.use("/ai", aiRouter);
router.use("/categories", categoriesRouter);
router.use("/email", emailRouter);
router.use("/listings", listingsRouter);
router.use("/messages", messagesRouter);
router.use("/orders", ordersRouter);
router.use("/payments", paymentsRouter);
router.use("/reviews", reviewsRouter);
router.use("/seller-applications", sellerApplicationsRouter);
router.use("/notifications", notificationsRouter);
router.use("/testimonials", testimonialsRouter);
router.use("/wishlist", wishlistRouter);

export default router;
