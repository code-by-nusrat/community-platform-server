import { ObjectId } from "mongodb";
import PDFDocument from "pdfkit";
import type { Response } from "express";

import { db } from "../../config/db.js";
import { paymentsCollection, type Payment } from "../payments/payments.model.js";
import { findMyOrder, getOrderReceipt } from "./orders.service.js";

type InvoiceData = Awaited<ReturnType<typeof getOrderReceipt>> & {
  payment: Payment | null;
  seller: { name?: string; email?: string } | null;
};

async function buildInvoiceData(buyerId: string, orderId: string): Promise<InvoiceData> {
  const receipt = await getOrderReceipt(buyerId, orderId);
  const sellerOr: Record<string, unknown>[] = [{ id: receipt.order.sellerId }];
  if (ObjectId.isValid(receipt.order.sellerId)) {
    sellerOr.push({ _id: new ObjectId(receipt.order.sellerId) });
  }
  const [payment, seller] = await Promise.all([
    paymentsCollection.findOne({ orderId: receipt.order._id.toHexString(), status: "paid" }, { sort: { createdAt: -1 } }),
    db.collection<{ name?: string; email?: string }>("user").findOne(
      { $or: sellerOr } as never,
    ),
  ]);
  return { ...receipt, payment, seller };
}

function money(amount: number) {
  return `BDT ${Number(amount || 0).toLocaleString("en-BD", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(value: Date | string | undefined) {
  if (!value) return "-";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString("en-GB", { timeZone: "UTC" }) + " UTC";
}

function clean(value: unknown, fallback = "-") {
  const text = typeof value === "string" ? value.trim() : "";
  return text || fallback;
}

export async function streamOrderInvoicePdf(buyerId: string, orderId: string, res: Response) {
  const invoice = await buildInvoiceData(buyerId, orderId);
  const { order, receiptNumber, issuedAt, payment, seller } = invoice;
  const filename = `Bechedaw-Invoice-${receiptNumber}.pdf`;

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
  res.setHeader("Cache-Control", "private, no-store");

  const doc = new PDFDocument({ size: "A4", margin: 50, info: { Title: filename, Author: "Bechedaw" } });
  doc.pipe(res);

  const left = 50;
  const right = 545;

  // Header
  doc.rect(0, 0, 595, 92).fill("#0f172a");
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(22).text("BECHEDAW", left, 28);
  doc.font("Helvetica").fontSize(10).fillColor("#cbd5e1").text("Community Marketplace", left, 56);
  doc.font("Helvetica-Bold").fontSize(14).fillColor("#ffffff").text("PAYMENT RECEIPT", right - 150, 30, { align: "right", width: 150 });
  doc.font("Helvetica").fontSize(9).fillColor("#cbd5e1").text(`Invoice #${receiptNumber}`, right - 150, 52, { align: "right", width: 150 });

  // Meta
  let y = 118;
  doc.fillColor("#334155").font("Helvetica-Bold").fontSize(10).text("ISSUED TO", left, y);
  doc.text("SOLD BY", 320, y);
  y += 18;
  doc.font("Helvetica").fontSize(10).fillColor("#0f172a");
  doc.text(clean(order.buyerName, "Buyer"), left, y, { width: 240 });
  doc.text(clean(seller?.name ?? order.sellerName, "Seller"), 320, y, { width: 225 });
  y += 15;
  doc.fillColor("#475569").text(clean(order.buyerEmail), left, y, { width: 240 });
  doc.text(clean(seller?.email), 320, y, { width: 225 });
  y += 15;
  doc.fontSize(8);
  doc.text(`Buyer ID: ${order.buyerId}`, left, y, { width: 240 });
  doc.text(`Seller ID: ${order.sellerId}`, 320, y, { width: 225 });
  doc.fontSize(10);

  y += 34;
  doc.moveTo(left, y).lineTo(right, y).strokeColor("#e2e8f0").stroke();
  y += 18;

  // Details grid
  const details: Array<[string, string]> = [
    ["Order ID", order._id.toHexString()],
    ["Order date", formatDate(order.createdAt)],
    ["Payment status", "PAID"],
    ["Order status", clean(order.status)],
    ["Transaction reference", clean(payment?.transactionId, "Not recorded")],
    ["Payment method", clean(payment?.method, "Not recorded")],
    ["Paid at", formatDate(payment?.updatedAt ?? order.updatedAt)],
    ["Shipping address", clean(order.shippingAddress)],
  ];
  for (const [label, value] of details) {
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#64748b").text(label.toUpperCase(), left, y, { width: 150 });
    doc.font("Helvetica").fontSize(10).fillColor("#0f172a").text(value, 200, y - 1, { width: 345 });
    y += 22;
  }

  y += 12;
  doc.moveTo(left, y).lineTo(right, y).strokeColor("#e2e8f0").stroke();
  y += 18;

  // Line items table
  doc.rect(left, y, right - left, 28).fill("#f1f5f9");
  doc.font("Helvetica-Bold").fontSize(9).fillColor("#334155");
  doc.text("ITEM", left + 10, y + 9, { width: 300 });
  doc.text("QTY", left + 320, y + 9, { width: 40, align: "right" });
  doc.text("AMOUNT", left + 370, y + 9, { width: 115, align: "right" });
  y += 28;

  doc.font("Helvetica").fontSize(10).fillColor("#0f172a");
  doc.text(clean(order.listingTitle), left + 10, y + 10, { width: 300 });
  doc.text("1", left + 320, y + 10, { width: 40, align: "right" });
  doc.text(money(order.amount), left + 370, y + 10, { width: 115, align: "right" });
  y += 34;
  doc.moveTo(left, y).lineTo(right, y).strokeColor("#e2e8f0").stroke();
  y += 12;

  doc.font("Helvetica-Bold").fontSize(11).fillColor("#0f172a");
  doc.text("TOTAL PAID", left + 300, y, { width: 185, align: "right" });
  doc.font("Helvetica-Bold").fontSize(14).text(money(order.amount), left + 300, y + 18, { width: 185, align: "right" });

  y += 70;
  doc.moveTo(left, y).lineTo(right, y).strokeColor("#e2e8f0").stroke();
  y += 18;
  doc.font("Helvetica").fontSize(8).fillColor("#64748b").text(
    `This receipt confirms that payment was received for order ${order._id.toHexString()} on Bechedaw. Issued ${formatDate(issuedAt)}.`,
    left,
    y,
    { width: right - left, align: "center" },
  );

  doc.end();
}

export async function getInvoiceMetadata(buyerId: string, orderId: string) {
  const order = await findMyOrder(buyerId, orderId);
  const receipt = await getOrderReceipt(buyerId, orderId);
  return {
    orderId: order._id.toHexString(),
    receiptNumber: receipt.receiptNumber,
    filename: `Bechedaw-Invoice-${receipt.receiptNumber}.pdf`,
    downloadUrl: `/api/v1/orders/${order._id.toHexString()}/invoice.pdf`,
  };
}
