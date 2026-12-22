import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
import {
  getMyEmailPreferencesHandler,
  updateMyEmailPreferencesHandler,
} from "./email.controller.js";

export const emailRouter = Router();

emailRouter.use(requireAuth);

emailRouter.get("/preferences", getMyEmailPreferencesHandler);
emailRouter.patch("/preferences", updateMyEmailPreferencesHandler);
