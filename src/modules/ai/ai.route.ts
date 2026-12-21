import { Router } from "express";

import { optionalAuth } from "../../middleware/auth.js";
import { chatRateLimit } from "../../middleware/rateLimit.js";
import { chatHandler } from "./ai.controller.js";

export const aiRouter = Router();

aiRouter.post("/chat", optionalAuth, chatRateLimit, chatHandler);
