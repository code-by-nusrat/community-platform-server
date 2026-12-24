import type { Request, Response } from "express";

import {
  adminDeleteListing,
  deleteAdminReview,
  getAdminAnalytics,
  getAdminOverview,
  getAdminSellerDetails,
  getAdminUserDetails,
  getUserOrdersAdmin,
  listAdminOrders,
  listAdminReviews,
  listAdminSellers,
  listAdminUsers,
  refundAdminOrder,
  updateAdminUser,
} from "./admin.service.js";
import { listAllPayments } from "../payments/payments.service.js";

function q(value: unknown) { return typeof value === "string" ? value : undefined; }
function qNum(value: unknown) { if (typeof value !== "string" || !value) return undefined; const n = Number(value); return Number.isFinite(n) ? n : undefined; }
function fail(res: Response, error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : fallback;
  const status = message.includes("not found") ? 404 : message.includes("Invalid") || message.includes("cannot") ? 400 : 500;
  if (status >= 500) console.error("[admin]", message);
  return res.status(status).json({ error: { message: status >= 500 ? fallback : message } });
}

export async function overviewHandler(_req: Request, res: Response) {
  try { return res.json(await getAdminOverview()); } catch (e) { return fail(res, e, "Could not load overview."); }
}
export async function analyticsHandler(_req: Request, res: Response) {
  try { return res.json(await getAdminAnalytics()); } catch (e) { return fail(res, e, "Could not load analytics."); }
}
export async function usersHandler(req: Request, res: Response) {
  try { return res.json(await listAdminUsers({ search: q(req.query.search), role: q(req.query.role), sellerStatus: q(req.query.sellerStatus), page: qNum(req.query.page), limit: qNum(req.query.limit) })); }
  catch (e) { return fail(res, e, "Could not load users."); }
}
export async function updateUserHandler(req: Request, res: Response) {
  try {
    const id = typeof req.params.id === "string" ? req.params.id : "";
    const user = await updateAdminUser(id, req.authUser!.id, req.body ?? {});
    return res.json({ message: "User updated.", user });
  } catch (e) { return fail(res, e, "Could not update user."); }
}
export async function userOrdersHandler(req: Request, res: Response) {
  try { const id = typeof req.params.id === "string" ? req.params.id : ""; return res.json({ orders: await getUserOrdersAdmin(id) }); }
  catch (e) { return fail(res, e, "Could not load user orders."); }
}
export async function userDetailHandler(req: Request, res: Response) {
  try { return res.json(await getAdminUserDetails(String(req.params.id ?? ""))); }
  catch (e) { return fail(res, e, "Could not load user details."); }
}
export async function sellersHandler(req: Request, res: Response) {
  try { return res.json(await listAdminSellers({ search: q(req.query.search), status: q(req.query.status), page: qNum(req.query.page), limit: qNum(req.query.limit) })); }
  catch (e) { return fail(res, e, "Could not load sellers."); }
}
export async function sellerDetailHandler(req: Request, res: Response) {
  try { return res.json(await getAdminSellerDetails(String(req.params.id ?? ""))); }
  catch (e) { return fail(res, e, "Could not load seller details."); }
}
export async function deleteListingHandler(req: Request, res: Response) {
  try { return res.json({ message: "Listing removed.", ...(await adminDeleteListing(String(req.params.id ?? ""))) }); }
  catch (e) { return fail(res, e, "Could not remove listing."); }
}
export async function ordersHandler(req: Request, res: Response) {
  try { return res.json(await listAdminOrders({ search: q(req.query.search), status: q(req.query.status), paymentStatus: q(req.query.paymentStatus), from: q(req.query.from), to: q(req.query.to), page: qNum(req.query.page), limit: qNum(req.query.limit) })); }
  catch (e) { return fail(res, e, "Could not load orders."); }
}
export async function refundOrderHandler(req: Request, res: Response) {
  try { const id = typeof req.params.id === "string" ? req.params.id : ""; return res.json({ message: "Order refunded.", order: await refundAdminOrder(id) }); }
  catch (e) { return fail(res, e, "Could not refund order."); }
}
export async function reviewsHandler(_req: Request, res: Response) {
  try { return res.json({ reviews: await listAdminReviews() }); } catch (e) { return fail(res, e, "Could not load reviews."); }
}
export async function deleteReviewHandler(req: Request, res: Response) {
  try { const id = typeof req.params.id === "string" ? req.params.id : ""; await deleteAdminReview(id); return res.json({ message: "Review deleted." }); }
  catch (e) { return fail(res, e, "Could not delete review."); }
}
export async function transactionsHandler(_req: Request, res: Response) {
  try { return res.json({ payments: await listAllPayments() }); } catch (e) { return fail(res, e, "Could not load transactions."); }
}
