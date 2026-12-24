import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import { notificationMutationLimit } from "../../middleware/rateLimit.js";
import {
  listNotificationsHandler,
  markAllNotificationsReadHandler,
  markNotificationReadHandler,
} from "./notifications.controller.js";

export const notificationsRouter = Router();

notificationsRouter.use(requireAuth);

notificationsRouter.get("/", listNotificationsHandler);
notificationsRouter.patch("/read-all", notificationMutationLimit, markAllNotificationsReadHandler);
notificationsRouter.patch("/:id/read", notificationMutationLimit, markNotificationReadHandler);
