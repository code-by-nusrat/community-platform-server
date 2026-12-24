import type { Request, Response } from "express";

import {
  conversationsCollection,
  getOrCreateConversation,
  listConversations,
  listMessages,
  sendMessage,
} from "./messages.service.js";

function fail(res: Response, error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  const status = message.includes("not found") ? 404 : message.includes("access") ? 403 : 400;
  const known = status < 500;
  if (!known) console.error("[messages]", message);
  return res.status(status).json({ error: { message: known ? message : fallback } });
}

export async function listConversationsHandler(req: Request, res: Response) {
  try {
    return res.json({ conversations: await listConversations(req.authUser!.id) });
  } catch (error) {
    return fail(res, error, "Could not load conversations.");
  }
}

export async function openConversationHandler(req: Request, res: Response) {
  try {
    const listingId = typeof req.body?.listingId === "string" ? req.body.listingId : "";
    const conversation = await getOrCreateConversation(req.authUser!.id, listingId);
    return res.json({ conversation, message: "Conversation ready." });
  } catch (error) {
    return fail(res, error, "Could not open conversation.");
  }
}

export async function listMessagesHandler(req: Request, res: Response) {
  try {
    const result = await listMessages(req.authUser!.id, String(req.params.conversationId ?? ""));
    return res.json(result);
  } catch (error) {
    return fail(res, error, "Could not load messages.");
  }
}

export async function sendMessageHandler(req: Request, res: Response) {
  try {
    const body = typeof req.body?.body === "string" ? req.body.body.trim() : "";
    if (!body) return res.status(400).json({ error: { message: "Message cannot be empty." } });
    if (body.length > 2000) return res.status(400).json({ error: { message: "Message is too long (max 2000 characters)." } });
    const message = await sendMessage(req.authUser!.id, String(req.params.conversationId ?? ""), body);
    return res.status(201).json({ message });
  } catch (error) {
    return fail(res, error, "Could not send message.");
  }
}

/**
 * Server-Sent Events stream for near-real-time updates on conversations the user belongs to.
 * Polls MongoDB every 1.5s, emits an event on new messages/unread changes, and cleans up on disconnect.
 */
export async function streamMessagesHandler(req: Request, res: Response) {
  const userId = req.authUser!.id;
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();
  res.write(`event: ready\ndata: ${JSON.stringify({ userId })}\n\n`);

  let lastSignature = "";
  let closed = false;
  const poll = async () => {
    if (closed) return;
    try {
      const items = await conversationsCollection
        .find({ $or: [{ buyerId: userId }, { sellerId: userId }] } as never)
        .sort({ lastMessageAt: -1 })
        .limit(100)
        .toArray();
      const signature = items
        .map((c) => `${c._id.toHexString()}:${c.lastMessageAt.getTime()}:${c.buyerUnread}:${c.sellerUnread}`)
        .join("|");
      if (signature !== lastSignature) {
        if (lastSignature !== "") {
          res.write(`event: update\ndata: ${JSON.stringify({ conversations: items })}\n\n`);
        }
        lastSignature = signature;
      } else {
        res.write(": ping\n\n");
      }
    } catch {
      // Transient DB hiccup: keep the stream alive for the next poll.
    }
  };

  await poll();
  const interval = setInterval(() => void poll(), 5000);
  const heartbeat = setInterval(() => {
    if (!closed) res.write(": keepalive\n\n");
  }, 25000);

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(interval);
    clearInterval(heartbeat);
    if (!res.writableEnded) res.end();
  };

  req.on("close", cleanup);
  res.on("close", cleanup);
}
