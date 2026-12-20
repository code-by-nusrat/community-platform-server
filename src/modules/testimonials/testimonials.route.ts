import { Router } from "express";

import { db } from "../../config/db.js";

export const testimonialsRouter = Router();

testimonialsRouter.get("/", async (_req, res) => {
  const testimonials = await db.collection("reviews").aggregate([
    { $match: { rating: { $gte: 4 }, comment: { $type: "string", $ne: "" } } },
    { $sort: { createdAt: -1 } },
    { $limit: 12 },
    { $lookup: { from: "user", localField: "reviewerId", foreignField: "id", as: "reviewer" } },
    { $addFields: { listingObjectId: { $convert: { input: "$listingId", to: "objectId", onError: null, onNull: null } } } },
    { $lookup: { from: "listings", localField: "listingObjectId", foreignField: "_id", as: "listing" } },
    { $project: {
      _id: 1,
      rating: 1,
      comment: 1,
      createdAt: 1,
      reviewerName: { $ifNull: [{ $first: "$reviewer.name" }, "Bechedaw buyer"] },
      reviewerImage: { $first: "$reviewer.image" },
      listingTitle: { $first: "$listing.title" },
    } },
  ]).toArray();

  res.json({ testimonials });
});
