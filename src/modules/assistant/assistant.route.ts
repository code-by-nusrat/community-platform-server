import { Router } from "express";
import { ZodError, z } from "zod";

import { db } from "../../config/db.js";

export const assistantRouter = Router();

const bodySchema = z.object({
  message: z.string().trim().min(1).max(1000),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().max(1000) })).max(10).optional(),
});

type CatalogListing = {
  _id: string;
  title: string;
  description: string;
  price: number;
  categoryName: string;
  condition: string;
  location: string;
  sellerName: string;
  image?: string;
};

async function loadCatalog(): Promise<CatalogListing[]> {
  const rows = await db.collection("listings").aggregate([
    { $match: { status: { $in: ["approved", "active"] } } },
    { $sort: { isFeatured: -1, views: -1, createdAt: -1 } },
    { $limit: 40 },
    { $addFields: { categoryObjectId: { $convert: { input: "$categoryId", to: "objectId", onError: null, onNull: null } } } },
    { $lookup: { from: "categories", localField: "categoryObjectId", foreignField: "_id", as: "category" } },
    { $lookup: { from: "user", localField: "sellerId", foreignField: "id", as: "seller" } },
    { $project: {
      _id: { $toString: "$_id" },
      title: 1,
      description: { $substrCP: [{ $ifNull: ["$description", ""] }, 0, 220] },
      price: 1,
      categoryName: { $ifNull: [{ $first: "$category.name" }, "Other"] },
      condition: 1,
      location: 1,
      sellerName: { $ifNull: [{ $first: "$seller.name" }, "Verified seller"] },
      image: { $first: "$images" },
    } },
  ]).toArray();
  return rows as unknown as CatalogListing[];
}

function buildCatalogReply(message: string, catalog: CatalogListing[]) {
  const q = message.toLowerCase();
  const wantsHow = /how|buy|sell|payment|review|safe|ship|deliver|account|register/.test(q);
  const priceMatch = q.match(/(?:under|below|max|upto|up to)\s*(\d[\d,]*)/);
  const maxPrice = priceMatch?.[1] ? Number(priceMatch[1].replace(/,/g, "")) : undefined;
  const location = ["dhaka", "chattogram", "chittagong", "sylhet", "rajshahi", "khulna", "barishal", "rangpur", "mymensingh"].find((city) => q.includes(city));
  const category = ["electronics", "furniture", "vehicles", "books", "fashion", "home", "appliance"].find((c) => q.includes(c));
  const tokens = q.split(/[^a-z0-9]+/).filter((t) => t.length >= 3);

  const scored = catalog.map((item) => {
    const hay = `${item.title} ${item.description} ${item.categoryName} ${item.condition} ${item.location}`.toLowerCase();
    let score = 0;
    for (const token of tokens) if (hay.includes(token)) score += 2;
    if (category && hay.includes(category)) score += 4;
    if (location && item.location.toLowerCase().includes(location)) score += 4;
    if (maxPrice !== undefined && item.price <= maxPrice) score += 4;
    if (maxPrice !== undefined && item.price > maxPrice) score -= 6;
    if (item.condition && q.includes(item.condition.toLowerCase())) score += 2;
    return { item, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.item.price - b.item.price);

  const picks = (scored.length ? scored : catalog.map((item) => ({ item, score: 0 }))).slice(0, 3).map((x) => x.item);

  let reply = "";
  if (wantsHow && !scored.length) {
    reply = "On Bechedaw, you can browse approved listings, place an order, and pay securely. Sellers must be admin-approved before listing. After payment is confirmed, the seller ships the item, you mark it delivered, then you can leave one review for that delivered order. If you tell me what product, budget, and location you want, I can suggest matching listings from the live catalog.";
  } else if (picks.length) {
    reply = `I found ${picks.length} live listing${picks.length === 1 ? "" : "s"} that may fit your request. ${maxPrice !== undefined ? `I prioritized items at or under ${maxPrice} BDT.` : ""} ${location ? `I also looked for listings near ${location}.` : ""} You can open a listing to see full details and buy it securely.`.trim();
  } else {
    reply = "I couldn't find a matching live listing right now. Try a category like Electronics, Furniture, Books, Fashion, Vehicles, or Home Appliances, and include a budget or location so I can narrow it down.";
  }

  return { reply, listings: picks, provider: "catalog" as const };
}

async function askGemini(message: string, history: Array<{ role: "user" | "assistant"; content: string }>, catalog: CatalogListing[]) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
  const safeCatalog = catalog.map(({ image, ...rest }) => rest);
  const system = [
    "You are Bechedaw Assistant for the Bechedaw.com community marketplace.",
    "Only answer using the provided catalog JSON and general Bechedaw platform rules.",
    "Never invent listings, prices, sellers, availability, or payment status.",
    "If no catalog item matches, say so clearly and suggest categories/filters.",
    "Platform facts: users can register as buyer or seller; seller accounts need admin approval before listing; listings need admin approval before appearing publicly; buyers pay through Bechedaw checkout; seller ships after paid confirmation; buyer marks delivered; buyer can review only delivered orders once.",
    "Return STRICT JSON only with shape: {\"reply\": string, \"listingIds\": string[]}.",
    "listingIds must contain only IDs from the provided catalog and at most 3 IDs.",
  ].join(" ");

  const contents = [
    ...history.slice(-6).map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    { role: "user", parts: [{ text: `Catalog JSON:\n${JSON.stringify(safeCatalog)}\n\nUser message:\n${message}` }] },
  ];

  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents,
      generationConfig: { temperature: 0.3, maxOutputTokens: 500, responseMimeType: "application/json" },
    }),
  });

  if (!response.ok) return null;
  const data = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
  if (!text) return null;

  try {
    const parsed = JSON.parse(text) as { reply?: unknown; listingIds?: unknown };
    const reply = typeof parsed.reply === "string" && parsed.reply.trim() ? parsed.reply.trim() : null;
    const ids = Array.isArray(parsed.listingIds) ? parsed.listingIds.filter((id): id is string => typeof id === "string") : [];
    if (!reply) return null;
    const listings = ids.map((id) => catalog.find((item) => item._id === id)).filter((item): item is CatalogListing => Boolean(item)).slice(0, 3);
    return { reply, listings, provider: "gemini" as const };
  } catch {
    return null;
  }
}

assistantRouter.post("/chat", async (req, res) => {
  try {
    const { message, history } = bodySchema.parse(req.body);
    const catalog = await loadCatalog();
    const ai = await askGemini(message, history ?? [], catalog).catch(() => null);
    if (ai) return res.json(ai);
    return res.json(buildCatalogReply(message, catalog));
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ error: { message: error.issues[0]?.message ?? "Invalid message." } });
    }
    return res.status(500).json({ error: { message: "Could not answer right now." } });
  }
});

