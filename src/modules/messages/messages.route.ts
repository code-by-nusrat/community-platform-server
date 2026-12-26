import { Router } from "express";

import { requireActiveAccount, requireAuth } from "../../middleware/auth.js";
import { messageSendIpLimit, messageSendLimit, sseConnectionLimit } from "../../middleware/rateLimit.js";
import {
  listConversationsHandler,
  listMessagesHandler,
  openConversationHandler,
  sendMessageHandler,
  streamMessagesHandler,
} from "./messages.controller.js";

export const messagesRouter = Router();

messagesRouter.use(requireAuth);

messagesRouter.get("/", listConversationsHandler);
messagesRouter.post("/open", requireActiveAccount, messageSendIpLimit, messageSendLimit, openConversationHandler);
messagesRouter.get("/stream", sseConnectionLimit, streamMessagesHandler);
messagesRouter.get("/:conversationId/messages", listMessagesHandler);
messagesRouter.post("/:conversationId/messages", requireActiveAccount, messageSendIpLimit, messageSendLimit, sendMessageHandler);
