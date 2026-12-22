import { ObjectId } from "mongodb";

import { db } from "../../config/db.js";
import type { AuthUser } from "../../middleware/auth.js";
import { sendUserEmail } from "../email/email.service.js";
import { notifyAdmins, notifyUser } from "../notifications/notifications.service.js";
import {
  sellerApplicationsCollection,
  type SellerApplication,
} from "./sellerApplications.model.js";

type CreateSellerApplicationInput = {
  businessName: string;
  description: string;
  documentUrl: string;
};

export async function findMySellerApplication(userId: string) {
  return sellerApplicationsCollection.findOne({ userId }, { sort: { createdAt: -1 } });
}

export async function updateMySellerProfile(
  user: AuthUser,
  input: { businessName: string; businessDescription: string },
) {
  if (user.role !== "seller" || user.sellerStatus !== "approved") {
    throw new Error("Only approved sellers can update seller profile details.");
  }

  const now = new Date();
  await db.collection("user").updateOne(
    { id: user.id } as never,
    {
      $set: {
        businessName: input.businessName,
        businessDescription: input.businessDescription,
        updatedAt: now,
      },
    } as never,
  );

  await sellerApplicationsCollection.updateOne(
    { userId: user.id, status: "approved" },
    {
      $set: {
        businessName: input.businessName,
        description: input.businessDescription,
        updatedAt: now,
      },
    },
  );

  return {
    businessName: input.businessName,
    businessDescription: input.businessDescription,
  };
}

export async function createSellerApplication(user: AuthUser, input: CreateSellerApplicationInput) {
  const existing = await sellerApplicationsCollection.findOne({
    userId: user.id,
    status: { $in: ["pending", "approved"] },
  });

  if (existing) {
    throw new Error(
      existing.status === "approved"
        ? "Your seller application is already approved."
        : "You already have a pending seller application.",
    );
  }

  const now = new Date();
  const doc: Omit<SellerApplication, "_id"> = {
    userId: user.id,
    userEmail: user.email,
    userName: user.name ?? user.email,
    businessName: input.businessName,
    description: input.description,
    documentUrl: input.documentUrl,
    status: "pending",
    createdAt: now,
    updatedAt: now,
  };

  const result = await sellerApplicationsCollection.insertOne(doc as SellerApplication);

  // If a previously registered seller account is still pending, keep status aligned.
  await db.collection("user").updateOne(
    { id: user.id, role: "seller", sellerStatus: { $ne: "approved" } } as never,
    { $set: { sellerStatus: "pending", updatedAt: now } } as never,
  );

  return sellerApplicationsCollection.findOne({ _id: result.insertedId });
}

export async function listSellerApplications(status?: "pending" | "approved" | "rejected") {
  const filter = status ? { status } : {};
  return sellerApplicationsCollection.find(filter).sort({ createdAt: -1 }).toArray();
}

export async function reviewSellerApplication(params: {
  applicationId: string;
  reviewer: AuthUser;
  decision: "approved" | "rejected";
  reviewNote?: string;
}) {
  const _id = new ObjectId(params.applicationId);
  const application = await sellerApplicationsCollection.findOne({ _id });
  if (!application) {
    throw new Error("Seller application not found.");
  }
  if (application.status !== "pending") {
    throw new Error("Only pending applications can be reviewed.");
  }

  const now = new Date();
  await sellerApplicationsCollection.updateOne(
    { _id },
    {
      $set: {
        status: params.decision,
        reviewNote: params.reviewNote,
        reviewedBy: params.reviewer.id,
        reviewedAt: now,
        updatedAt: now,
      },
    },
  );

  // Update Better Auth user record (Better Auth stores id as string field "id").
  await db.collection("user").updateOne(
    { id: application.userId } as never,
    {
      $set: {
        role: params.decision === "approved" ? "seller" : "user",
        sellerStatus: params.decision === "approved" ? "approved" : "rejected",
        updatedAt: now,
      },
    } as never,
  );

  const applicantMessage =
    params.decision === "approved"
      ? "Your seller application was approved. You can now access seller features."
      : `Your seller application was rejected.${params.reviewNote ? ` Reason: ${params.reviewNote}` : ""}`;

  // Best effort: a failed notification must not fail the application review.
  await Promise.all([
    notifyUser({
      userId: application.userId,
      type: params.decision === "approved" ? "application" : "application",
      title:
        params.decision === "approved"
          ? "Seller application approved"
          : "Seller application rejected",
      message: applicantMessage,
      href: "/dashboard/seller",
    }),
    notifyAdmins({
      type: "application",
      title: `Seller application ${params.decision}`,
      message: `${application.businessName} (${application.userName}) was ${params.decision} by ${params.reviewer.name ?? params.reviewer.email}.`,
      href: "/admin/sellers",
    }),
    sendUserEmail({
      userId: application.userId,
      category: "seller_application",
      subject: `Seller application ${params.decision}`,
      greeting: application.userName,
      lines: [applicantMessage],
      ctaLabel: "Go to seller dashboard",
      ctaHref: params.decision === "approved" ? "/dashboard/seller" : "/dashboard",
    }).catch(() => false),
  ]);

  return sellerApplicationsCollection.findOne({ _id });
}
