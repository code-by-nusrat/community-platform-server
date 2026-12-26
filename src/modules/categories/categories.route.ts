import { Router } from "express";

import { optionalAuth, requireActiveAccount, requireAuth } from "../../middleware/auth.js";
import { requireRole } from "../../middleware/rbac.js";
import {
  createCategoryHandler,
  deleteCategoryHandler,
  listCategoriesHandler,
  updateCategoryHandler,
} from "./categories.controller.js";

export const categoriesRouter = Router();

categoriesRouter.get("/", optionalAuth, listCategoriesHandler);
categoriesRouter.post("/", requireAuth, requireActiveAccount, requireRole("admin"), createCategoryHandler);
categoriesRouter.patch("/:id", requireAuth, requireActiveAccount, requireRole("admin"), updateCategoryHandler);
categoriesRouter.delete("/:id", requireAuth, requireActiveAccount, requireRole("admin"), deleteCategoryHandler);
