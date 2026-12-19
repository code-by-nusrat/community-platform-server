import type { Request, Response } from "express";
import { ZodError, z } from "zod";

import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from "./categories.service.js";

const categorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().min(2).max(500),
  image: z.string().trim().url().max(2000),
  isActive: z.boolean().optional(),
});

function fail(res: Response, error: unknown) {
  if (error instanceof ZodError) {
    return res.status(400).json({ error: { message: error.issues[0]?.message ?? "Invalid category." } });
  }
  const message = error instanceof Error ? error.message : "Request failed.";
  const status = message.includes("not found") ? 404 : message.includes("Invalid") ? 400 : 409;
  return res.status(status).json({ error: { message } });
}

export async function listCategoriesHandler(req: Request, res: Response) {
  const includeInactive = req.query.includeInactive === "true";
  const isAdmin = req.authUser?.role === "admin";
  const categories = await listCategories(!(isAdmin && includeInactive));
  return res.json({ categories });
}

export async function createCategoryHandler(req: Request, res: Response) {
  try {
    const input = categorySchema.parse(req.body);
    const category = await createCategory(input);
    return res.status(201).json({ message: "Category created.", category });
  } catch (error) {
    return fail(res, error);
  }
}

export async function updateCategoryHandler(req: Request, res: Response) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    const input = categorySchema.partial().parse(req.body);
    const category = await updateCategory(id, input);
    return res.json({ message: "Category updated.", category });
  } catch (error) {
    return fail(res, error);
  }
}

export async function deleteCategoryHandler(req: Request, res: Response) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    await deleteCategory(id);
    return res.json({ message: "Category deleted." });
  } catch (error) {
    return fail(res, error);
  }
}
