import { ObjectId } from "mongodb";

import { listingsCollection } from "../listings/listings.model.js";
import { categoriesCollection, type Category } from "./categories.model.js";

export type CategoryInput = {
  name: string;
  description: string;
  image: string;
  isActive?: boolean;
};

export async function listCategories(activeOnly: boolean) {
  const filter = activeOnly ? { isActive: true } : {};
  const [categories, counts] = await Promise.all([
    categoriesCollection.find(filter).sort({ name: 1 }).toArray(),
    listingsCollection.aggregate<{ _id: string; count: number }>([
      { $group: { _id: "$categoryId", count: { $sum: 1 } } },
    ]).toArray(),
  ]);
  const countMap = new Map(counts.map((c) => [String(c._id), Number(c.count ?? 0)]));
  return categories.map((category) => ({
    ...category,
    listingCount: countMap.get(category._id.toHexString()) ?? 0,
  }));
}

export async function createCategory(input: CategoryInput) {
  const existing = await categoriesCollection.findOne({
    name: { $regex: `^${escapeRegex(input.name)}$`, $options: "i" },
  });
  if (existing) {
    throw new Error("A category with this name already exists.");
  }

  const doc: Omit<Category, "_id"> = {
    name: input.name,
    description: input.description,
    image: input.image,
    isActive: input.isActive ?? true,
    createdAt: new Date(),
  };

  const result = await categoriesCollection.insertOne(doc as Category);
  return categoriesCollection.findOne({ _id: result.insertedId });
}

export async function updateCategory(id: string, input: Partial<CategoryInput>) {
  if (!ObjectId.isValid(id)) throw new Error("Invalid category id.");
  const _id = new ObjectId(id);

  const current = await categoriesCollection.findOne({ _id });
  if (!current) throw new Error("Category not found.");

  if (input.name) {
    const conflict = await categoriesCollection.findOne({
      _id: { $ne: _id },
      name: { $regex: `^${escapeRegex(input.name)}$`, $options: "i" },
    });
    if (conflict) throw new Error("A category with this name already exists.");
  }

  await categoriesCollection.updateOne({ _id }, { $set: input });
  return categoriesCollection.findOne({ _id });
}

export async function deleteCategory(id: string) {
  if (!ObjectId.isValid(id)) throw new Error("Invalid category id.");
  const _id = new ObjectId(id);

  const attached = await listingsCollection.countDocuments({ categoryId: id });
  if (attached > 0) {
    throw new Error("This category has listings attached and cannot be deleted.");
  }

  const result = await categoriesCollection.deleteOne({ _id });
  if (result.deletedCount === 0) throw new Error("Category not found.");
  return { deleted: true };
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
