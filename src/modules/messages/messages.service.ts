import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";
import { sendUserEmail } from "../email/email.service.js";
import { listingsCollection } from "../listings/listings.model.js";
import { notifyUser } from "../notifications/notifications.service.js";

export interface Conversation {
  _id: ObjectId;
  listingId: string;
  listingTitle: string;
  listingImage?: string;
  buyerId: string;
  sellerId: string;
  lastMessage: string;
  lastSenderId: string;
  lastMessageAt: Date;
  buyerUnread: number;
  sellerUnread: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface Message {
  _id: ObjectId;
  conversationId: ObjectId;
  senderId: string;
  recipientId: string;
  body: string;
  readAt: Date | null;
  createdAt: Date;
}

export const conversationsCollection = db.collection<Conversation>("conversations");
export const messagesCollection = db.collection<Message>("messages");

let indexesReady: Promise<unknown> | null = null;

function ensureIndexes() {
  indexesReady ??= Promise.all([
    conversationsCollection.createIndex({ listingId: 1, buyerId: 1 }, { unique: true }),
    conversationsCollection.createIndex({ buyerId: 1, updatedAt: -1 }),
    conversationsCollection.createIndex({ sellerId: 1, updatedAt: -1 }),
    messagesCollection.createIndex({ conversationId: 1, createdAt: 1 }),
  ]).catch(() => undefined);
  return indexesReady;
}

function toObjectId(id: string) {
  if (!ObjectId.isValid(id)) throw new Error("Invalid id.");
  return new ObjectId(id);
}

function userLookup(userId: string) {
  const or: Record<string, unknown>[] = [{ id: userId }];
  if (ObjectId.isValid(userId)) or.push({ _id: new ObjectId(userId) });
  return { $or: or };
}

async function userDisplayName(userId: string) {
  const user = await db.collection<{ name?: string; email?: string }>("user").findOne(
    userLookup(userId) as never,
  );
  return user?.name || user?.email || "Bechedaw member";
}

export async function listConversations(userId: string) {
  await ensureIndexes();
  const items = await conversationsCollection
    .find({ $or: [{ buyerId: userId }, { sellerId: userId }] } as never)
    .sort({ lastMessageAt: -1 })
    .limit(100)
    .toArray();
  const userIds = [...new Set(items.flatMap((c) => [c.buyerId, c.sellerId]))];
  const objectIds = userIds.filter(ObjectId.isValid).map((id) => new ObjectId(id));
  const users = userIds.length
    ? await db
        .collection<{ _id: ObjectId; id?: string; name?: string; image?: string }>("user")
        .find({
          $or: [{ id: { $in: userIds } }, ...(objectIds.length ? [{ _id: { $in: objectIds } }] : [])],
        } as never)
        .project({ id: 1, name: 1, image: 1 })
        .toArray()
    : [];
  const byId = new Map<string, (typeof users)[number]>();
  for (const u of users) {
    if (u.id) byId.set(u.id, u);
    byId.set(u._id.toHexString(), u);
  }
  return items.map((c) => {
    const otherId = c.buyerId === userId ? c.sellerId : c.buyerId;
    const other = byId.get(otherId);
    return {
      ...c,
      role: c.buyerId === userId ? "buyer" : "seller",
      unread: c.buyerId === userId ? c.buyerUnread : c.sellerUnread,
      otherParty: {
        id: otherId,
        name: other?.name || "Bechedaw member",
        image: other?.image,
      },
    };
  });
}

export async function getOrCreateConversation(userId: string, listingId: string) {
  await ensureIndexes();
  const listing = await listingsCollection.findOne({
    _id: toObjectId(listingId),
    status: { $in: ["approved", "active", "sold"] },
  });
  if (!listing) throw new Error("Listing not found.");
  if (listing.sellerId === userId) throw new Error("You cannot message yourself on your own listing.");

  const buyerId = userId;
  const sellerId = listing.sellerId;
  const now = new Date();
  const result = await conversationsCollection.findOneAndUpdate(
    { listingId, buyerId },
    {
      $setOnInsert: {
        _id: new ObjectId(),
        listingId,
        listingTitle: listing.title,
        listingImage: listing.images?.[0],
        buyerId,
        sellerId,
        lastMessage: "",
        lastSenderId: "",
        lastMessageAt: now,
        buyerUnread: 0,
        sellerUnread: 0,
        createdAt: now,
        updatedAt: now,
      },
    },
    { upsert: true, returnDocument: "after" },
  );
  return result as Conversation;
}

export async function assertConversationParticipant(userId: string, conversationId: string) {
  await ensureIndexes();
  const conversation = await conversationsCollection.findOne({ _id: toObjectId(conversationId) });
  if (!conversation) throw new Error("Conversation not found.");
  if (conversation.buyerId !== userId && conversation.sellerId !== userId) {
    throw new Error("You do not have access to this conversation.");
  }
  return conversation;
}

export async function sendMessage(userId: string, conversationId: string, body: string) {
  const conversation = await assertConversationParticipant(userId, conversationId);
  const recipientId = conversation.buyerId === userId ? conversation.sellerId : conversation.buyerId;
  const now = new Date();
  const message: Omit<Message, "_id"> = {
    conversationId: conversation._id,
    senderId: userId,
    recipientId,
    body,
    readAt: null,
    createdAt: now,
  };
  const result = await messagesCollection.insertOne(message as Message);
  const created = await messagesCollection.findOne({ _id: result.insertedId });

  await conversationsCollection.updateOne(
    { _id: conversation._id },
    {
      $set: {
        lastMessage: body,
        lastSenderId: userId,
        lastMessageAt: now,
        updatedAt: now,
      },
      $inc: recipientId === conversation.buyerId ? { buyerUnread: 1 } : { sellerUnread: 1 },
    },
  );

  const senderName = await userDisplayName(userId);
  await Promise.all([
    notifyUser({
      userId: recipientId,
      type: "system",
      title: `New message from ${senderName}`,
      message: body.slice(0, 140),
     href: `/dashboard/user/messages?conversation=${conversation._id.toHexString()}`,
    }).catch(() => false),
    sendUserEmail({
      userId: recipientId,
      category: "message",
      subject: `New message about ${conversation.listingTitle}`,
      lines: [
        `${senderName} sent you a message on Bechedaw about "${conversation.listingTitle}".`,
        `"${body.slice(0, 220)}"`,
        "Reply in your Bechedaw inbox to keep the conversation going.",
      ],
      ctaLabel: "Open conversation",
      ctaHref: `/dashboard/user/messages?conversation=${conversation._id.toHexString()}`,
    }).catch(() => false),
  ]);

  return created;
}

export async function listMessages(userId: string, conversationId: string) {
  const conversation = await assertConversationParticipant(userId, conversationId);
  const unreadField = conversation.buyerId === userId ? "buyerUnread" : "sellerUnread";
  await Promise.all([
    messagesCollection.updateMany(
      { conversationId: conversation._id, recipientId: userId, readAt: null },
      { $set: { readAt: new Date() } },
    ),
    conversationsCollection.updateOne({ _id: conversation._id }, { $set: { [unreadField]: 0 } }),
  ]);
  const items = await messagesCollection
    .find({ conversationId: conversation._id })
    .sort({ createdAt: 1 })
    .limit(500)
    .toArray();
  return { conversation, messages: items };
}
