import type { Request, Response } from "express";
import { ObjectId } from "mongodb";
import { ZodError, z } from "zod";

import {
  createSellerApplication,
  findMySellerApplication,
  listSellerApplications,
  reviewSellerApplication,
  updateMySellerProfile,
} from "./sellerApplications.service.js";

const createSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  description: z.string().trim().min(10).max(2000),
  documentUrl: z
    .string()
    .trim()
    .min(1)
    .max(300_000)
    .refine(
      (value) => /^https?:\/\/.+/i.test(value) || /^data:(image\/(png|jpe?g|webp|gif)|application\/pdf);base64,[a-z0-9+/=\s]+$/i.test(value),
      "Document must be a valid URL or an uploaded image/PDF file.",
    ),
});

const reviewSchema = z.object({
  decision: z.enum(["approved", "rejected"]),
  reviewNote: z.string().trim().max(1000).optional(),
});

const profileSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  businessDescription: z.string().trim().min(10).max(2000),
});

function validationMessage(error: ZodError) {
  return error.issues[0]?.message ?? "Invalid request.";
}

export async function createSellerApplicationHandler(req: Request, res: Response) {
  try {
    const input = createSchema.parse(req.body);
    const application = await createSellerApplication(req.authUser!, input);
    return res.status(201).json({
      message: "Seller application submitted. An admin will review it.",
      application,
    });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ error: { message: validationMessage(error) } });
    }
    return res.status(400).json({
      error: { message: error instanceof Error ? error.message : "Could not submit application." },
    });
  }
}

export async function getMySellerApplicationHandler(req: Request, res: Response) {
  const application = await findMySellerApplication(req.authUser!.id);
  return res.json({ application });
}

export async function updateMySellerProfileHandler(req: Request, res: Response) {
  try {
    const input = profileSchema.parse(req.body);
    const profile = await updateMySellerProfile(req.authUser!, input);
    return res.json({ message: "Seller profile updated.", profile });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ error: { message: validationMessage(error) } });
    }
    const message = error instanceof Error ? error.message : "Could not update seller profile.";
    const status = message.includes("Only approved sellers") ? 403 : 400;
    return res.status(status).json({ error: { message } });
  }
}

export async function listSellerApplicationsHandler(req: Request, res: Response) {
  const status = req.query.status;
  const parsedStatus =
    status === "pending" || status === "approved" || status === "rejected" ? status : undefined;
  const applications = await listSellerApplications(parsedStatus);
  return res.json({ applications });
}

export async function reviewSellerApplicationHandler(req: Request, res: Response) {
  try {
    const applicationId = typeof req.params.id === "string" ? req.params.id : undefined;
    if (!applicationId || !ObjectId.isValid(applicationId)) {
      return res.status(400).json({ error: { message: "Invalid application id." } });
    }
    const { decision, reviewNote } = reviewSchema.parse(req.body);
    const application = await reviewSellerApplication({
      applicationId,
      reviewer: req.authUser!,
      decision,
      reviewNote,
    });
    return res.json({ message: `Application ${decision}.`, application });
  } catch (error) {
    if (error instanceof ZodError) {
      return res.status(400).json({ error: { message: validationMessage(error) } });
    }
    return res.status(400).json({
      error: { message: error instanceof Error ? error.message : "Could not review application." },
    });
  }
}
