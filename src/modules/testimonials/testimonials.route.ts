
import { Router } from "express";
import { db } from "../../config/db.js";

export const testimonialsRouter = Router();

testimonialsRouter.get("/", async (_req, res, next) => {
  try {
    const collection = db.collection("reviews");

    const totalReviews = await collection.countDocuments({});

    const sampleReviews = await collection
      .find(
        {},
        {
          projection: {
            rating: 1,
            comment: 1,
            createdAt: 1,
          },
        },
      )
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray();

    res.json({
      database: db.databaseName,
      collection: "reviews",
      totalReviews,
      sampleReviews: sampleReviews.map((review) => ({
        rating: review.rating,
        ratingType: typeof review.rating,
        hasComment:
          typeof review.comment === "string" &&
          review.comment.trim().length > 0,
        createdAt: review.createdAt,
      })),
    });
  } catch (error) {
    next(error);
  }
});
