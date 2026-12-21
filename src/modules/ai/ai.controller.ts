import type { Request, Response } from "express";
import { ZodError, z } from "zod";

import { chatWithAssistant } from "./ai.service.js";

const bodySchema = z.object({
  message: z.string().trim().min(1, "Message is required.").max(1000, "Message is too long."),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(1000),
      }),
    )
    .max(12, "Conversation history is too long.")
    .optional(),
});

export async function chatHandler(req: Request, res: Response) {
  try {
    const input = bodySchema.parse(req.body);
    const result = await chatWithAssistant(input.message, input.history ?? []);
    return res.json(result);
  } catch (error) {
    if (error instanceof ZodError) {
      return res
        .status(400)
        .json({ error: { message: error.issues[0]?.message ?? "Invalid request." } });
    }
    console.error("Assistant chat failed:", error);
    return res.status(502).json({
      error: { message: "The assistant is unavailable right now. Please try again." },
    });
  }
}
