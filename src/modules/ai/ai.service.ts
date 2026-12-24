
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";

import { getGeminiKey } from "../../config/env.js";
import { db } from "../../config/db.js";
import type {
  ChatIntent,
  ChatReply,
  ChatTurn,
  SafeListing,
  SearchFilters,
} from "./ai.model.js";
import type { ListingCondition } from "../listings/listings.model.js";

const { gemini_api_key, gemini_model } = getGeminiKey();

let client: GoogleGenAI | null = null;

function getClient() {
  if (!gemini_api_key) return null;

  client ??= new GoogleGenAI({ apiKey: gemini_api_key });

  return client;
}

function candidateModels() {
  const configured = [gemini_model, process.env.GEMINI_MODEL].filter(
    (value): value is string => Boolean(value?.trim()),
  );

  const backup =
    process.env.GEMINI_FALLBACK_MODEL?.trim() ||
    "gemini-3.5-flash-lite";

  return [...new Set([...configured, backup])];
}

/* -------------------------------------------------------------------------- */
/* Gemini instructions                                                       */
/* -------------------------------------------------------------------------- */

const INTENT_SYSTEM = [
  "You are the shopping search interpreter for Bechedaw, a Bangladesh community marketplace.",
  "Understand the meaning of the user's complete message, not just individual words.",
  'Return ONLY valid JSON using this shape: {"intent":"search"|"faq","filters":{"search":"string","searchTerms":["string"],"minPrice":number|null,"maxPrice":number|null,"condition":"new"|"like-new"|"used"|"refurbished"|null,"location":"string|null","category":"string|null"}}.',
  "",
  "SEARCH INTERPRETATION RULES:",
  "- Use search for requests to find, browse, compare, recommend, or check product availability.",
  "- Identify the actual product or product type the user wants.",
  "- Search should be a concise description of the requested product.",
  "- searchTerms should contain alternative names, common spellings, and closely equivalent product terms.",
  "- Do not put unrelated words or the entire user's sentence in searchTerms.",
  "- Understand product intent even when the user describes its purpose instead of naming it directly.",
  "- For example, something to ride to college may indicate a bicycle if the context supports that interpretation.",
  "- Do not invent a specific product when the user's meaning is genuinely ambiguous.",
  "- Extract budget, location, condition, and category only when supported by the message or conversation context.",
  "- Interpret under, below, less than, and up to as maxPrice.",
  "- Interpret above, over, and more than as minPrice.",
  "- Prices are in BDT unless another currency is clearly specified.",
  "- Preserve meaningful product model numbers.",
  "- If the user asks whether a product exists, use search intent.",
  "- Use FAQ intent for questions about registration, accounts, seller applications, approvals, payments, orders, delivery, and reviews.",
  "- Never invent listing IDs, seller details, actual listing prices, or availability.",
  "- If a follow-up changes only the budget, preserve the previous product and relevant filters.",
  "- If a follow-up changes the product, replace the previous product search.",
].join("\n");

const FAQ_SYSTEM = [
  "You are Bechedaw Assistant for the Bechedaw.com community buy-and-sell marketplace.",
  "Answer in friendly, concise English (maximum 120 words). Do not use markdown headings.",
  "Only use these platform rules:",
  "- Anyone can register as a user ('user' role) and log in with email and password.",
  "- A user can apply to become a seller with a business name, description and document link; the account becomes a pending seller until an admin approves it.",
  "- Only approved sellers can create listings. New listings start as pending and appear publicly only after admin approval; rejected listings do not appear.",
  "- Users browse approved listings, open a listing detail page and place an order with a shipping address.",
  "- Payments are completed at Bechedaw checkout through the configured payment provider.",
  "- The seller marks an order shipped; the user marks it delivered; delivered orders can receive one review/rating from that user.",
  "- Reviews are tied to real delivered orders.",
  "Never invent listings, prices, sellers, availability, payment status or private user details.",
  "If the user asks for products instead of a platform question, explain that you can search approved marketplace listings.",
].join("\n");

/* -------------------------------------------------------------------------- */
/* Validation                                                                 */
/* -------------------------------------------------------------------------- */

const intentSchema = z.object({
  intent: z.enum(["search", "faq"]),

  filters: z
    .object({
      search: z.string().trim().max(200).optional().nullable(),

      searchTerms: z
        .array(z.string().trim().min(1).max(60))
        .max(16)
        .optional()
        .nullable(),

      maxPrice: z
        .number()
        .positive()
        .max(100_000_000)
        .optional()
        .nullable(),

      minPrice: z
        .number()
        .positive()
        .max(100_000_000)
        .optional()
        .nullable(),

      condition: z
        .enum(["new", "like-new", "used", "refurbished"])
        .optional()
        .nullable(),

      location: z.string().trim().max(100).optional().nullable(),

      category: z.string().trim().max(100).optional().nullable(),
    })
    .optional()
    .nullable()
    .default({}),
});

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function idString(value: unknown) {
  if (typeof value === "string") return value;

  const objectId = value as
    | { toHexString?: () => string }
    | null;

  return objectId?.toHexString?.() ?? String(value ?? "");
}

/* -------------------------------------------------------------------------- */
/* Search normalization                                                      */
/* -------------------------------------------------------------------------- */

const CITY_NAMES = [
  "dhaka",
  "chattogram",
  "chittagong",
  "sylhet",
  "rajshahi",
  "khulna",
  "barishal",
  "rangpur",
  "mymensingh",
];

const SEARCH_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "around",
  "at",
  "available",
  "any",
  "best",
  "below",
  "bdt",
  "budget",
  "buy",
  "can",
  "cheap",
  "cheapest",
  "compare",
  "cost",
  "do",
  "does",
  "find",
  "for",
  "from",
  "good",
  "have",
  "having",
  "how",
  "i",
  "in",
  "is",
  "it",
  "less",
  "looking",
  "max",
  "me",
  "my",
  "need",
  "of",
  "on",
  "or",
  "please",
  "price",
  "recommend",
  "show",
  "some",
  "than",
  "the",
  "there",
  "this",
  "that",
  "what",
  "which",
  "something",
  "anything",
  "tk",
  "taka",
  "to",
  "up",
  "want",
  "with",
  "you",
  ...CITY_NAMES,
  "new",
  "used",
  "refurbished",
  "like-new",
]);

/**
 * Normalize Gemini-generated keywords or a fallback user message.
 *
 * The list is bounded to protect database query size.
 * Product alternatives are supplied by Gemini rather than a fixed
 * application-maintained synonym dictionary.
 */
function normalizeTerms(values: Array<string | undefined>) {
  const normalized = values
    .filter((value): value is string => Boolean(value))
    .flatMap((value) =>
      value
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, " ")
        .split(/\s+/),
    )
    .map((term) => term.replace(/^-+|-+$/g, ""))
    .filter(
      (term) =>
        term.length > 1 &&
        !SEARCH_STOP_WORDS.has(term) &&
        !/^\d+$/.test(term),
    )
    .map((term) =>
      term.endsWith("s") && term.length > 3
        ? term.slice(0, -1)
        : term,
    );

  return [...new Set(normalized)].slice(0, 16);
}

function regexForTerms(term: string) {
  return [new RegExp(escapeRegex(term), "i")];
}

/* -------------------------------------------------------------------------- */
/* Gemini response parsing                                                    */
/* -------------------------------------------------------------------------- */

function extractJson(text: string) {
  const cleaned = text
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");

  if (start < 0 || end <= start) return null;

  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as unknown;
  } catch {
    return null;
  }
}

async function askGemini(
  systemInstruction: string,
  history: ChatTurn[],
  message: string,
  expectJson: boolean,
) {
  const ai = getClient();

  if (!ai) return null;

  const contents: Array<{
    role: "user" | "model";
    parts: Array<{ text: string }>;
  }> = [
    ...history.slice(-8).map((turn) => ({
      role:
        turn.role === "assistant"
          ? ("model" as const)
          : ("user" as const),
      parts: [{ text: turn.content.slice(0, 2000) }],
    })),
    {
      role: "user" as const,
      parts: [{ text: message.slice(0, 2000) }],
    },
  ];

  let lastError: unknown;

  for (const model of candidateModels()) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents,
        config: {
          systemInstruction,
          temperature: 0.2,
          maxOutputTokens: expectJson ? 700 : 600,

          ...(expectJson && model.startsWith("gemini")
            ? { responseMimeType: "application/json" }
            : {}),
        },
      });

      const text = response.text?.trim();

      if (text) return text;
    } catch (error) {
      lastError = error;
    }
  }

  console.warn(
    "Gemini request failed; using the deterministic assistant fallback.",
    lastError instanceof Error
      ? lastError.message
      : lastError,
  );

  return null;
}

function parseIntent(raw: string): ChatIntent | null {
  const parsed = intentSchema.safeParse(extractJson(raw));

  if (!parsed.success) return null;

  const source = parsed.data.filters ?? {};
  const filters: SearchFilters = {};

  if (source.search) {
    filters.search = source.search;
  }

  if (source.searchTerms?.length) {
    filters.searchTerms = normalizeTerms(source.searchTerms);
  }

  if (source.maxPrice != null) {
    filters.maxPrice = source.maxPrice;
  }

  if (source.minPrice != null) {
    filters.minPrice = source.minPrice;
  }

  if (source.condition) {
    filters.condition = source.condition;
  }

  if (source.location) {
    filters.location = source.location;
  }

  if (source.category) {
    filters.category = source.category;
  }

  return {
    intent: parsed.data.intent,
    filters,
  };
}

/* -------------------------------------------------------------------------- */
/* Deterministic fallback                                                    */
/* -------------------------------------------------------------------------- */

function fallbackIntent(message: string): ChatIntent {
  const query = message.toLowerCase();

  const faq =
    /register|sign up|login|log in|become a seller|seller approval|listing approval|payment|pay|checkout|order|deliver|ship|review|rating|how does|how can i/.test(
      query,
    );

  if (
    faq &&
    !/find|show|recommend|under|below|available|looking for|want to buy|any/.test(
      query,
    )
  ) {
    return {
      intent: "faq",
      filters: {},
    };
  }

  const filters: SearchFilters = {};

  const price = query.match(
    /(?:under|below|less than|max|up to)\s*([\d,]+)/,
  );

  if (price?.[1]) {
    filters.maxPrice = Number(price[1].replace(/,/g, ""));
  }

  const minimumPrice = query.match(
    /(?:above|over|more than|at least)\s*([\d,]+)/,
  );

  if (minimumPrice?.[1]) {
    filters.minPrice = Number(
      minimumPrice[1].replace(/,/g, ""),
    );
  }

  const city = CITY_NAMES.find((name) =>
    query.includes(name),
  );

  if (city) {
    filters.location =
      city === "chittagong" ? "chattogram" : city;
  }

  const condition = (
    ["like-new", "new", "used", "refurbished"] as ListingCondition[]
  ).find((value) => query.includes(value));

  if (condition) {
    filters.condition = condition;
  }

  filters.search = message.slice(0, 200);
  filters.searchTerms = normalizeTerms([message]);

  return {
    intent: "search",
    filters,
  };
}

/* -------------------------------------------------------------------------- */
/* MongoDB listing search                                                     */
/* -------------------------------------------------------------------------- */

/**
 * MongoDB is the only source of listing recommendations.
 *
 * Only approved and active listings are exposed.
 * Gemini cannot supply listing IDs, prices, or seller details.
 */
export async function searchApprovedListings(
  filters: SearchFilters,
): Promise<SafeListing[]> {
  const match: Record<string, unknown> = {
    status: {
      $in: ["approved", "active"],
    },
  };

  if (
    filters.minPrice != null ||
    filters.maxPrice != null
  ) {
    const price: Record<string, number> = {};

    if (filters.minPrice != null) {
      price.$gte = filters.minPrice;
    }

    if (filters.maxPrice != null) {
      price.$lte = filters.maxPrice;
    }

    match.price = price;
  }

  if (filters.condition) {
    match.condition = filters.condition;
  }

  if (filters.location) {
    match.location = new RegExp(
      escapeRegex(filters.location),
      "i",
    );
  }

  const categoryRows = await db
    .collection("categories")
    .find({
      isActive: { $ne: false },
    })
    .project({
      _id: 1,
      name: 1,
    })
    .toArray();

  const categoryEntries = categoryRows.map((category) => ({
    id: idString(category._id),
    name: String(category.name ?? ""),
  }));

  const categoryNames = new Map(
    categoryEntries.map((category) => [
      category.id,
      category.name,
    ]),
  );

  const andClauses: Record<string, unknown>[] = [];

  const terms = normalizeTerms(
    filters.searchTerms?.length
      ? filters.searchTerms
      : [filters.search],
  );

  if (terms.length) {
    const clauses: Record<string, unknown>[] = [];

    const matchingCategoryIds = categoryEntries
      .filter((category) =>
        terms.some((term) =>
          regexForTerms(term).some((regex) =>
            regex.test(category.name),
          ),
        ),
      )
      .map((category) => category.id);

    if (matchingCategoryIds.length) {
      clauses.push({
        categoryId: {
          $in: matchingCategoryIds,
        },
      });
    }

    for (const term of terms) {
      for (const regex of regexForTerms(term)) {
        clauses.push(
          { title: regex },
          { description: regex },
        );
      }
    }

    if (clauses.length) {
      andClauses.push({
        $or: clauses,
      });
    }
  }

  if (filters.category) {
    const categoryTerms = normalizeTerms([
      filters.category,
    ]);

    const regexes = categoryTerms.length
      ? categoryTerms.flatMap(regexForTerms)
      : [
          new RegExp(
            escapeRegex(filters.category),
            "i",
          ),
        ];

    const clauses: Record<string, unknown>[] =
      regexes.flatMap((regex) => [
        { title: regex },
        { description: regex },
        { categoryId: regex },
      ]);

    const matchingCategoryIds = categoryEntries
      .filter((category) =>
        regexes.some((regex) =>
          regex.test(category.name),
        ),
      )
      .map((category) => category.id);

    if (matchingCategoryIds.length) {
      clauses.push({
        categoryId: {
          $in: matchingCategoryIds,
        },
      });
    }

    if (clauses.length) {
      andClauses.push({
        $or: clauses,
      });
    }
  }

  if (andClauses.length) {
    match.$and = andClauses;
  }

  const rows = await db
    .collection("listings")
    .find(match)
    .sort({
      isFeatured: -1,
      views: -1,
      createdAt: -1,
    })
    .limit(4)
    .toArray();

  return rows.map((row) => ({
    id: idString(row._id),
    title: String(row.title ?? "Untitled listing"),
    price: Number(row.price ?? 0),
    condition: (row.condition ?? "used") as ListingCondition,
    location: String(row.location ?? ""),
    image:
      Array.isArray(row.images) && row.images.length
        ? String(row.images[0])
        : undefined,
    categoryName:
      categoryNames.get(idString(row.categoryId)) ??
      "Marketplace",
  }));
}

/* -------------------------------------------------------------------------- */
/* Search response                                                            */
/* -------------------------------------------------------------------------- */

function buildSearchReply(
  listings: SafeListing[],
  filters: SearchFilters,
) {
  if (!listings.length) {
    const searchedFor =
      filters.search ||
      filters.searchTerms?.join(", ") ||
      "your requested product";

    return `I couldn't find an approved, available listing matching ${searchedFor} in Bechedaw's catalog. You can try a different product name or relax your budget, condition, or location filters.`;
  }

  const notes = [
    `I found ${listings.length} live listing${listings.length === 1 ? "" : "s"} from Bechedaw's approved catalog that match your request.`,
  ];

  if (filters.maxPrice != null) {
    notes.push(
      `I applied your maximum budget of ${filters.maxPrice} BDT.`,
    );
  }

  if (filters.minPrice != null) {
    notes.push(
      `I applied your minimum budget of ${filters.minPrice} BDT.`,
    );
  }

  if (filters.location) {
    notes.push(
      `I looked around ${filters.location}.`,
    );
  }

  if (filters.condition) {
    notes.push(
      `I searched for ${filters.condition} condition products.`,
    );
  }

  notes.push(
    "Open a recommendation below to see its full details and buy securely.",
  );

  return notes.join(" ");
}

/* -------------------------------------------------------------------------- */
/* FAQ fallback                                                               */
/* -------------------------------------------------------------------------- */

const FAQ_FALLBACKS: Array<{
  test: RegExp;
  answer: string;
}> = [
  {
    test: /seller|business|apply/,
    answer:
      "To become a seller, register an account, apply with your business name, description and a document link, then wait for admin approval. Only approved sellers can create listings.",
  },
  {
    test: /approv|pending|rejected/,
    answer:
      "Seller accounts and new listings both need admin approval. Pending listings are not public; rejected listings are not shown in the marketplace.",
  },
  {
    test: /pay|checkout|payment|stripe|ssl/,
    answer:
      "Payments are completed through Bechedaw checkout using the configured payment provider. An order is shipped by the seller after payment is confirmed.",
  },
  {
    test: /order|deliver|ship|track/,
    answer:
      "After you place an order and pay, the seller marks it shipped and you mark it delivered when it arrives. Your order page shows the current status.",
  },
  {
    test: /review|rating|feedback/,
    answer:
      "Users can leave one review and rating for an order after it has been marked delivered, so reviews stay tied to real purchases.",
  },
  {
    test: /register|sign up|login|log in|account/,
    answer:
      "Register with your name, email and password, then log in with the same credentials. Users can browse and order immediately; selling requires approval.",
  },
  {
    test: /buy|purchase|how do i/,
    answer:
      "Browse approved listings, open a product you like and place an order with your shipping address, then complete payment at checkout.",
  },
];

function fallbackFaq(message: string) {
  const match = FAQ_FALLBACKS.find((entry) =>
    entry.test.test(message.toLowerCase()),
  );

  return (
    match?.answer ??
    "I can help with buying, selling, seller approval, payments, orders, delivery and reviews on Bechedaw. Tell me what you would like to know."
  );
}

/* -------------------------------------------------------------------------- */
/* Main assistant                                                             */
/* -------------------------------------------------------------------------- */

export async function chatWithAssistant(
  message: string,
  history: ChatTurn[],
): Promise<ChatReply> {
  let provider: ChatReply["provider"] = "fallback";

  let intent: ChatIntent;

  try {
    const raw = await askGemini(
      INTENT_SYSTEM,
      history,
      message,
      true,
    );

    const parsed = raw ? parseIntent(raw) : null;

    if (parsed) {
      intent = parsed;
      provider = "gemini";
    } else {
      if (raw) {
        console.warn(
          "Gemini intent could not be parsed; using deterministic filters.",
          raw.slice(0, 300),
        );
      }

      intent = fallbackIntent(message);
    }
  } catch {
    intent = fallbackIntent(message);
  }

  if (intent.intent === "search") {
    const listings = await searchApprovedListings(
      intent.filters,
    );

    return {
      reply: buildSearchReply(
        listings,
        intent.filters,
      ),
      listings,
      intent: "search",
      provider,
    };
  }

  let reply = fallbackFaq(message);

  try {
    const generated = await askGemini(
      FAQ_SYSTEM,
      history,
      message,
      false,
    );

    if (generated) {
      reply = generated.slice(0, 1200);
      provider = "gemini";
    }
  } catch {
    // Keep the deterministic FAQ response if Gemini is unavailable.
  }

  return {
    reply,
    listings: [],
    intent: "faq",
    provider,
  };
}
