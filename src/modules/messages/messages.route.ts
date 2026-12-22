import { Router } from "express";

import { requireAuth } from "../../middleware/auth.js";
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
messagesRouter.post("/open", openConversationHandler);
messagesRouter.get("/stream", streamMessagesHandler);
messagesRouter.get("/:conversationId/messages", listMessagesHandler);
messagesRouter.post("/:conversationId/messages", sendMessageHandler);
