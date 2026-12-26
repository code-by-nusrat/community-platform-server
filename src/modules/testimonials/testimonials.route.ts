
// import { Router } from "express";
// import { db } from "../../config/db.js";

// export const testimonialsRouter = Router();

// testimonialsRouter.get("/", async (_req, res, next) => {
//   try {
//     const testimonials = await db
//       .collection("reviews")
//       .aggregate([
//         {
//           $match: {
//             rating: { $gte: 1, $lte: 5 },
//             comment: { $type: "string", $ne: "" },
//           },
//         },
//         { $sort: { createdAt: -1 } },
//         { $limit: 12 },
//         {
//           $lookup: {
//             from: "user",
//             localField: "reviewerId",
//             foreignField: "id",
//             as: "reviewer",
//           },
//         },
//         {
//           $addFields: {
//             listingObjectId: {
//               $convert: {
//                 input: "$listingId",
//                 to: "objectId",
//                 onError: null,
//                 onNull: null,
//               },
//             },
//           },
//         },
//         {
//           $lookup: {
//             from: "listings",
//             localField: "listingObjectId",
//             foreignField: "_id",
//             as: "listing",
//           },
//         },
//         {
//           $project: {
//             _id: 1,
//             rating: 1,
//             comment: 1,
//             createdAt: 1,
//             reviewerName: {
//               $ifNull: [
//                 { $first: "$reviewer.name" },
//                 "Bechedaw user",
//               ],
//             },
//             reviewerImage: { $first: "$reviewer.image" },
//             listingTitle: { $first: "$listing.title" },
//           },
//         },
//       ])
//       .toArray();

//     res.json({ testimonials });
//   } catch (error) {
//     next(error);
//   }
// });


import { Router } from "express";
import { db } from "../../config/db.js";

export const testimonialsRouter = Router();

testimonialsRouter.get("/", async (_req, res, next) => {
  try {
    const reviews = await db
      .collection("reviews")
      .find({
        rating: { $gte: 1, $lte: 5 },
        comment: { $type: "string", $ne: "" },
      })
      .sort({ createdAt: -1 })
      .limit(12)
      .toArray();

    const testimonials = await Promise.all(
      reviews.map(async (review) => {
        const reviewerId = String(review.reviewerId ?? "");

        const reviewer = await db.collection("user").findOne({
          $or: [
            { id: reviewerId },
            ...( /^[a-f\d]{24}$/i.test(reviewerId)
              ? [{ _id: new (await import("mongodb")).ObjectId(reviewerId) }]
              : []),
          ],
        });

        const listingId = String(review.listingId ?? "");
        const listing = /^[a-f\d]{24}$/i.test(listingId)
          ? await db.collection("listings").findOne({
              _id: new (await import("mongodb")).ObjectId(listingId),
            })
          : null;

        return {
          _id: review._id,
          rating: review.rating,
          comment: review.comment,
          createdAt: review.createdAt,
          reviewerName: reviewer?.name || "Bechedaw member",
          reviewerImage: reviewer?.image || null,
          listingTitle: listing?.title || "",
        };
      })
    );

    res.json({ testimonials });
  } catch (error) {
    next(error);
  }
});
