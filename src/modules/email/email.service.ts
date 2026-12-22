import { ObjectId } from "mongodb";
import nodemailer from "nodemailer";

import { db } from "../../config/db.js";

export type EmailCategory =
  | "order_confirmation"
  | "payment_success"
  | "listing_approval"
  | "seller_application"
  | "price_drop"
  | "message";

export type EmailPreferences = {
  order_confirmation: boolean;
  payment_success: boolean;
  listing_approval: boolean;
  seller_application: boolean;
  price_drop: boolean;
  message: boolean;
};

export const DEFAULT_EMAIL_PREFERENCES: EmailPreferences = {
  order_confirmation: true,
  payment_success: true,
  listing_approval: true,
  seller_application: true,
  price_drop: true,
  message: true,
};

type UserEmailDoc = {
  id?: string;
  email?: string;
  name?: string;
  emailPreferences?: Partial<EmailPreferences>;
};

/** Better Auth accounts use `id`; older accounts still only have Mongo `_id`. */
function userLookup(userId: string) {
  const or: Record<string, unknown>[] = [{ id: userId }];
  if (ObjectId.isValid(userId)) or.push({ _id: new ObjectId(userId) });
  return { $or: or };
}

type SendEmailInput = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function emailTransport() {
  const host = process.env.SMTP_HOST;
  if (!host) return null;
  return nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === "true" || Number(process.env.SMTP_PORT) === 465,
    ...(process.env.SMTP_USER
      ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || "" } }
      : {}),
  });
}

export function isEmailDeliveryConfigured() {
  return Boolean(process.env.SMTP_HOST);
}

/**
 * Best-effort outbound email. When SMTP_HOST is not configured, the message is
 * logged to the server console so local development still shows notifications.
 */
export async function sendEmail(input: SendEmailInput): Promise<{ delivered: boolean; mode: "smtp" | "console" }> {
  const transport = emailTransport();
  if (!transport) {
    console.info(`[Bechedaw email:console] To: ${input.to} | Subject: ${input.subject}\n${input.text}`);
    return { delivered: true, mode: "console" };
  }

  try {
    await transport.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER || "Bechedaw <no-reply@bechedaw.com>",
      to: input.to,
      subject: input.subject,
      text: input.text,
      ...(input.html ? { html: input.html } : {}),
    });
    return { delivered: true, mode: "smtp" };
  } catch (error) {
    console.error("[Bechedaw email] SMTP delivery failed:", error instanceof Error ? error.message : error);
    return { delivered: false, mode: "smtp" };
  }
}

export async function getEmailPreferences(userId: string): Promise<EmailPreferences> {
  const user = await db.collection<UserEmailDoc>("user").findOne(userLookup(userId) as never);
  return { ...DEFAULT_EMAIL_PREFERENCES, ...(user?.emailPreferences ?? {}) };
}

export async function updateEmailPreferences(
  userId: string,
  patch: Partial<EmailPreferences>,
): Promise<EmailPreferences> {
  const clean: Record<string, boolean> = {};
  for (const key of Object.keys(DEFAULT_EMAIL_PREFERENCES) as EmailCategory[]) {
    if (typeof patch[key] === "boolean") clean[key] = patch[key];
  }
  if (Object.keys(clean).length > 0) {
    const current = await getEmailPreferences(userId);
    await db.collection<UserEmailDoc>("user").updateOne(
      userLookup(userId) as never,
      { $set: { emailPreferences: { ...current, ...clean } } } as never,
    );
  }
  return getEmailPreferences(userId);
}

/** Looks up a user's email and sends a formatted message only if their preferences allow that category. */
export async function sendUserEmail(params: {
  userId: string;
  category: EmailCategory;
  subject: string;
  greeting?: string;
  lines: string[];
  ctaLabel?: string;
  ctaHref?: string;
}): Promise<boolean> {
  try {
    if (!params.userId) return false;
    const user = await db.collection<UserEmailDoc>("user").findOne(userLookup(params.userId) as never);
    const email = user?.email;
    if (!email) return false;

    const preferences = { ...DEFAULT_EMAIL_PREFERENCES, ...(user?.emailPreferences ?? {}) };
    if (preferences[params.category] === false) return false;

    const appUrl = (process.env.CLIENT_ORIGIN || "http://localhost:3000").replace(/\/$/, "");
    const ctaUrl = params.ctaHref ? `${appUrl}${params.ctaHref.startsWith("/") ? "" : "/"}${params.ctaHref}` : undefined;
    const text = [
      params.greeting ? `Hello ${params.greeting},` : "Hello,",
      "",
      ...params.lines,
      ...(ctaUrl ? ["", `Open in Bechedaw: ${ctaUrl}`] : []),
      "",
      "Thank you for using Bechedaw.",
    ].join("\n");

    const htmlBody = [
      `<p>Hello ${escapeHtml(params.greeting || "there")},</p>`,
      ...params.lines.map((line) => `<p>${escapeHtml(line)}</p>`),
      ...(ctaUrl
        ? [`<p><a href="${escapeHtml(ctaUrl)}">${escapeHtml(params.ctaLabel || "View in Bechedaw")}</a></p>`]
        : []),
      "<p>Thank you for using Bechedaw.</p>",
    ].join("\n");

    const result = await sendEmail({
      to: email,
      subject: params.subject,
      text,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#1f2937">${htmlBody}</div>`,
    });
    return result.delivered;
  } catch (error) {
    console.error("[Bechedaw email] Could not send user email:", error instanceof Error ? error.message : error);
    return false;
  }
}
