import { ObjectId } from "mongodb";
import Stripe from "stripe";

import { db } from "../../config/db.js";
import type { AuthUser } from "../../middleware/auth.js";
import { sendUserEmail } from "../email/email.service.js";
import { notifyUser } from "../notifications/notifications.service.js";
import { ordersCollection, type Order } from "../orders/orders.model.js";
import { ensurePaymentIndexes, paymentsCollection, type Payment } from "./payments.model.js";

type CheckoutResult = {
  mode: "stripe" | "demo";
  checkoutUrl?: string;
  message: string;
  payment: Payment;
  order: Order;
};

function getStripe() {
  const key = process.env.STRIPE_SECRET_KEY || process.env.NEXT_SECRET_KEY;
  if (!key) return null;
  return new Stripe(key);
}

function clientOrigin() {
  return process.env.CLIENT_ORIGIN || "http://localhost:3000";
}

function toHex(id: unknown) {
  return id instanceof ObjectId ? id.toHexString() : String(id);
}

async function findOwnedOrder(buyerId: string, orderId: string) {
  if (!ObjectId.isValid(orderId)) throw new Error("Invalid order id.");
  const order = await ordersCollection.findOne({ _id: new ObjectId(orderId), buyerId });
  if (!order) throw new Error("Order not found.");
  return order;
}

async function markOrderPaidInternal(order: Order, note: string) {
  if (order.paymentStatus === "paid") return order;
  const now = new Date();
  await ordersCollection.updateOne(
    { _id: order._id, paymentStatus: { $ne: "paid" } },
    {
      $set: { paymentStatus: "paid", status: "confirmed", updatedAt: now },
      $push: { timeline: { status: "confirmed", note, at: now } },
    },
  );
  return (await ordersCollection.findOne({ _id: order._id })) ?? order;
}

async function notifyPaymentSuccess(order: Order, transactionId: string) {
  const receiptUrl = `/dashboard/user/orders/${toHex(order._id)}`;
  await Promise.all([
    notifyUser({
      userId: order.buyerId,
      type: "payment",
      title: "Payment confirmed",
      message: `Payment for "${order.listingTitle}" was successful. Transaction: ${transactionId}.`,
      href: receiptUrl,
    }),
    notifyUser({
      userId: order.sellerId,
      type: "order",
      title: "New paid order",
      message: `A buyer paid for "${order.listingTitle}". Please prepare it for shipment.`,
      href: "/dashboard/seller/sales",
    }),
    sendUserEmail({
      userId: order.buyerId,
      category: "payment_success",
      subject: `Payment confirmed for ${order.listingTitle}`,
      lines: [
        `Your payment of BDT ${order.amount.toLocaleString("en-BD")} for "${order.listingTitle}" was successful.`,
        `Transaction reference: ${transactionId}.`,
        "You can download your PDF invoice/receipt from your order details at any time.",
      ],
      ctaLabel: "Download PDF receipt",
      ctaHref: receiptUrl,
    }).catch(() => false),
    sendUserEmail({
      userId: order.sellerId,
      category: "payment_success",
      subject: `Order paid: ${order.listingTitle}`,
      lines: [
        `A buyer completed payment of BDT ${order.amount.toLocaleString("en-BD")} for "${order.listingTitle}".`,
        `Transaction reference: ${transactionId}. Please prepare the item for shipment.`,
      ],
      ctaLabel: "View sales",
      ctaHref: "/dashboard/seller/sales",
    }).catch(() => false),
  ]);
}

export async function createCheckout(buyer: AuthUser, orderId: string): Promise<CheckoutResult> {
  await ensurePaymentIndexes();
  const order = await findOwnedOrder(buyer.id, orderId);

  if (order.paymentStatus === "paid") throw new Error("This order has already been paid.");
  if (["cancelled", "refunded"].includes(order.status)) {
    throw new Error("Cancelled or refunded orders cannot be paid.");
  }
  if (order.amount <= 0) throw new Error("Invalid order amount.");

  const existingPaid = await paymentsCollection.findOne({ orderId: toHex(order._id), status: "paid" });
  if (existingPaid) {
    const synced = await markOrderPaidInternal(order, "Payment already confirmed.");
    return { mode: existingPaid.method === "stripe" ? "stripe" : "demo", message: "Payment already confirmed.", payment: existingPaid, order: synced };
  }

  const stripe = getStripe();
  const now = new Date();

  if (!stripe) {
    const transactionId = `BCK-DEMO-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    const paymentDoc: Omit<Payment, "_id"> = {
      orderId: toHex(order._id),
      transactionId,
      amount: order.amount,
      method: "demo",
      status: "paid",
      gatewayResponse: { simulated: true, provider: "demo", note: "No Stripe key configured; demo payment recorded." },
      createdAt: now,
      updatedAt: now,
    };

    let insertedId: ObjectId;
    try {
      const result = await paymentsCollection.insertOne(paymentDoc as Payment);
      insertedId = result.insertedId;
    } catch (error) {
      // Unique partial index means a paid payment already exists.
      const paid = await paymentsCollection.findOne({ orderId: toHex(order._id), status: "paid" });
      if (paid) {
        const synced = await markOrderPaidInternal(order, "Payment already confirmed.");
        return { mode: "demo", message: "Payment already confirmed.", payment: paid, order: synced };
      }
      throw error;
    }

    const payment = (await paymentsCollection.findOne({ _id: insertedId }))!;
    const confirmedOrder = await markOrderPaidInternal(order, "Demo payment received. Order confirmed.");
    await notifyPaymentSuccess(confirmedOrder, transactionId);
    return {
      mode: "demo",
      message: "Demo payment completed successfully.",
      payment,
      order: confirmedOrder,
    };
  }

  const transactionId = `BCK-PAY-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const pending: Omit<Payment, "_id"> = {
    orderId: toHex(order._id),
    transactionId,
    amount: order.amount,
    method: "stripe",
    status: "pending",
    gatewayResponse: { provider: "stripe", stage: "checkout_created" },
    createdAt: now,
    updatedAt: now,
  };
  const result = await paymentsCollection.insertOne(pending as Payment);
  const paymentId = result.insertedId;

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    success_url: `${clientOrigin()}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${clientOrigin()}/payment/success?payment=cancelled`,
    customer_email: buyer.email,
    client_reference_id: toHex(order._id),
    metadata: {
      orderId: toHex(order._id),
      paymentId: paymentId.toHexString(),
      transactionId,
      buyerId: buyer.id,
      sellerId: order.sellerId,
    },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "bdt",
          unit_amount: Math.round(order.amount * 100),
          product_data: {
            name: order.listingTitle.slice(0, 120) || "Bechedaw order",
            description: "Bechedaw marketplace order payment",
            ...(order.listingImage ? { images: [order.listingImage] } : {}),
          },
        },
      },
    ],
  });

  await paymentsCollection.updateOne(
    { _id: paymentId },
    { $set: { transactionId: session.id, "gatewayResponse.sessionId": session.id, "gatewayResponse.stage": "checkout_created", updatedAt: new Date() } },
  );

  const payment = (await paymentsCollection.findOne({ _id: paymentId }))!;
  return {
    mode: "stripe",
    checkoutUrl: session.url ?? undefined,
    message: "Stripe checkout session created.",
    payment,
    order,
  };
}

export async function verifyCheckoutSession(buyer: AuthUser, sessionId: string) {
  await ensurePaymentIndexes();
  const stripe = getStripe();
  if (!stripe) {
    // Demo mode: treat sessionId as transactionId for local/testing convenience.
    const payment = await paymentsCollection.findOne({ transactionId: sessionId });
    if (!payment) throw new Error("Payment not found.");
    const order = await ordersCollection.findOne({ _id: new ObjectId(payment.orderId), buyerId: buyer.id });
    if (!order) throw new Error("Order not found.");
    return { message: "Payment verified.", payment, order };
  }

  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const orderId = session.metadata?.orderId || session.client_reference_id;
  if (!orderId || !ObjectId.isValid(orderId)) throw new Error("Payment session is missing order information.");
  const order = await ordersCollection.findOne({ _id: new ObjectId(orderId), buyerId: buyer.id });
  if (!order) throw new Error("Order not found.");

  const payment = await paymentsCollection.findOne({ transactionId: session.id });
  if (!payment) throw new Error("Payment record not found.");

  if (session.payment_status !== "paid") {
    await paymentsCollection.updateOne({ _id: payment._id }, { $set: { status: "failed", updatedAt: new Date(), gatewayResponse: { ...(payment.gatewayResponse ?? {}), paymentStatus: session.payment_status } } });
    throw new Error("Payment has not been completed.");
  }

  const updatedPayment = await confirmPaidPayment(payment, {
    verifiedBy: "client",
    sessionId: session.id,
    paymentIntent: typeof session.payment_intent === "string" ? session.payment_intent : undefined,
  });
  const confirmedOrder = await markOrderPaidInternal(order, "Stripe payment verified. Order confirmed.");
  await notifyPaymentSuccess(confirmedOrder, updatedPayment.transactionId);
  return { message: "Payment verified successfully.", payment: updatedPayment, order: confirmedOrder };
}

async function confirmPaidPayment(payment: Payment, gatewayResponse: Record<string, unknown>) {
  const now = new Date();
  await paymentsCollection.updateOne(
    { _id: payment._id, status: { $ne: "paid" } },
    { $set: { status: "paid", updatedAt: now, gatewayResponse: { ...(payment.gatewayResponse ?? {}), ...gatewayResponse } } },
  );
  return (await paymentsCollection.findOne({ _id: payment._id })) ?? payment;
}

export async function handleStripeWebhook(rawBody: Buffer, signature: string | undefined) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !secret) {
    throw new Error("Stripe webhook is not configured.");
  }
  if (!signature) throw new Error("Missing Stripe signature.");

  const event = stripe.webhooks.constructEvent(rawBody, signature, secret);

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.payment_status !== "paid") return { received: true, ignored: true };
    const payment = await paymentsCollection.findOne({ transactionId: session.id });
    if (!payment) return { received: true, ignored: true };

    const updated = await confirmPaidPayment(payment, {
      webhookEvent: event.type,
      sessionId: session.id,
      paymentIntent: typeof session.payment_intent === "string" ? session.payment_intent : undefined,
    });

    const order = await ordersCollection.findOne({ _id: new ObjectId(payment.orderId) });
    if (order) {
      const confirmed = await markOrderPaidInternal(order, "Stripe webhook confirmed payment.");
      if (updated.status === "paid") await notifyPaymentSuccess(confirmed, updated.transactionId);
    }
    return { received: true };
  }

  if (event.type === "checkout.session.async_payment_failed" || event.type === "checkout.session.expired") {
    const session = event.data.object as Stripe.Checkout.Session;
    await paymentsCollection.updateOne(
      { transactionId: session.id, status: { $ne: "paid" } },
      { $set: { status: "failed", updatedAt: new Date(), gatewayResponse: { webhookEvent: event.type, sessionId: session.id } } },
    );
  }

  return { received: true };
}

export async function listMyPayments(buyerId: string) {
  await ensurePaymentIndexes();
  const orders = await ordersCollection.find({ buyerId }).project({ _id: 1 }).toArray();
  const orderIds = orders.map((o) => o._id.toHexString());
  if (orderIds.length === 0) return [] as Array<Payment & { buyerId?: string; sellerId?: string }>;
  const payments = await paymentsCollection.find({ orderId: { $in: orderIds } }).sort({ createdAt: -1 }).toArray();
  return attachNames(payments);
}

export async function listAllPayments() {
  await ensurePaymentIndexes();
  const payments = await paymentsCollection.find().sort({ createdAt: -1 }).limit(500).toArray();
  return attachNames(payments);
}

async function attachNames(payments: Payment[]) {
  const orderIds = [...new Set(payments.map((p) => p.orderId))].filter(ObjectId.isValid).map((id) => new ObjectId(id));
  const orders = await ordersCollection
    .find({ _id: { $in: orderIds } })
    .project({ _id: 1, buyerId: 1, sellerId: 1, sellerName: 1, listingTitle: 1 })
    .toArray();
  const orderMap = new Map(orders.map((o) => [o._id.toHexString(), o]));
  const userIds = [...new Set(orders.flatMap((o) => [o.buyerId, o.sellerId]).filter(Boolean))];
  const users = userIds.length
    ? await db.collection<{ id: string; name?: string }>("user").find({ id: { $in: userIds } } as never).project({ id: 1, name: 1, _id: 0 }).toArray()
    : [];
  const userMap = new Map(users.map((u) => [u.id, u.name]));

  return payments.map((payment) => {
    const order = orderMap.get(payment.orderId);
    return {
      ...payment,
      buyerId: order?.buyerId,
      buyerName: order?.buyerId ? userMap.get(order.buyerId) : undefined,
      sellerId: order?.sellerId,
      sellerName: order?.sellerName ?? (order?.sellerId ? userMap.get(order.sellerId) : undefined),
    };
  });
}

export async function refundPaymentForOrder(orderId: string) {
  await ensurePaymentIndexes();
  const now = new Date();
  await paymentsCollection.updateMany(
    { orderId, status: "paid" },
    { $set: { status: "refunded", updatedAt: now, "gatewayResponse.refundedAt": now.toISOString() } },
  );
}