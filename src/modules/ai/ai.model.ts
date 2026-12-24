import type { ListingCondition } from "../listings/listings.model.js";

/** Public, minimal listing projection returned by the assistant. No seller/user private data. */
export interface SafeListing {
  id: string;
  title: string;
  price: number;
  condition: ListingCondition;
  location: string;
  image?: string;
  categoryName: string;
}

export interface SearchFilters {
  search?: string;
  maxPrice?: number;
  minPrice?: number;
  condition?: ListingCondition;
  location?: string;
  category?: string;
  searchTerms?: string[];
}

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

export type ChatIntent = {
  intent: "search" | "faq";
  filters: SearchFilters;
};

export type ChatReply = {
  reply: string;
  listings: SafeListing[];
  intent: "search" | "faq";
  provider: "gemini" | "fallback";
};
