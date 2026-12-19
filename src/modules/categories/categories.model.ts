import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";

export interface Category {
  _id: ObjectId;
  name: string;
  description: string;
  image: string;
  isActive: boolean;
  createdAt: Date;
}

export const categoriesCollection = db.collection<Category>("categories");
