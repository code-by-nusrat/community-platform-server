import { ObjectId } from "mongodb";
import Stripe from "stripe";

import { db } from "../../config/db.js";
import type { AuthUser } from "../../middleware/auth.js";
import { listingsCollection } from "../listings/listings.model.js";
import { sendUserEmail } from "../email/email.service.js";
import { notifyUser } from "../notifications/notifications.service.js";
import { ordersCollection, type Order } from "../orders/orders.model.js";
import {
  assertCanBuyerPurchase,
  cancelPendingOrderForFailedPayment,
  PENDING_ORDER_TTL_MS,
  releaseStaleOrdersForListing,
} from "../orders/orders.service.js";
import {
  ensurePaymentIndexes,
  paymentsCollection,
  type Payment,
} from "./payments.model.js";

type StripeWebhookEventRecord = {
  _id: ObjectId;
  eventId: string;
  type: string;
  status: "processing" | "processed" | "failed";
  createdAt: Date;
  updatedAt: Date;
  processedAt?: Date;
  errorMessage?: string;
};

const stripeWebhookEventsCollection =
  db.collection<StripeWebhookEventRecord>("stripeWebhookEvents");
type StripeCustomerRecord = {
  _id: ObjectId;
  userId: string;
  stripeCustomerId: string;
  createdAt: Date;
  updatedAt: Date;
};

const stripeCustomersCollection =
  db.collection<StripeCustomerRecord>("stripeCustomers");

let stripeCustomerIndexesReady: Promise<unknown> | null = null;

async function ensureStripeCustomerIndexes() {
  stripeCustomerIndexesReady ??= stripeCustomersCollection.createIndex(
    { userId: 1 },
    { unique: true },
  );

  await stripeCustomerIndexesReady;
}

async function getOrCreateStripeCustomer(
  stripe: Stripe,
  buyer: AuthUser,
) {
  await ensureStripeCustomerIndexes();

  const existing = await stripeCustomersCollection.findOne({
    userId: buyer.id,
  });

  if (existing) {
    const customer = await stripe.customers.retrieve(
      existing.stripeCustomerId,
    );

    if (!customer.deleted) {
      return customer.id;
    }
  }

  const customer = await stripe.customers.create(
    {
      email: buyer.email,
      metadata: {
        bechedawUserId: buyer.id,
      },
    },
    {
      idempotencyKey: `bechedaw-customer-${buyer.id}`,
    },
  );

  await stripeCustomersCollection.updateOne(
    { userId: buyer.id },
    {
      $set: {
        stripeCustomerId: customer.id,
        updatedAt: new Date(),
      },
      $setOnInsert: {
        _id: new ObjectId(),
        userId: buyer.id,
        createdAt: new Date(),
      },
    },
    { upsert: true },
  );

  return customer.id;
}
let stripeEventIndexesReady: Promise<unknown> | null = null;

function ensureStripeWebhookEventIndexes() {
  stripeEventIndexesReady ??= stripeWebhookEventsCollection
    .createIndex({ eventId: 1 }, { unique: true })
    .catch(() => undefined);

  return stripeEventIndexesReady;
}

type CheckoutResult = {
  mode: "stripe";
  checkoutUrl?: string;
  message: string;
  payment: Payment;
  order: Order;
};

function getStripeSecretKey() {
  return process.env.STRIPE_SECRET_KEY || "";
}

function getStripe() {
  const key = getStripeSecretKey();
  if (!key) return null;
  return new Stripe(key);
}

export function assertPaymentConfigurationForStartup() {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error(
      "Payment configuration missing: STRIPE_SECRET_KEY is required.",
    );
  }

  if (
    process.env.NODE_ENV === "production" &&
    !process.env.STRIPE_WEBHOOK_SECRET
  ) {
    throw new Error(
      "Payment configuration missing: STRIPE_WEBHOOK_SECRET is required in production.",
    );
  }

  if (
    process.env.NODE_ENV !== "production" &&
    !process.env.STRIPE_WEBHOOK_SECRET
  ) {
    console.warn(
      "Stripe webhook secret is missing. Webhook verification will be unavailable locally.",
    );
  }
}

function clientOrigin() {
  return process.env.CLIENT_ORIGIN || "http://localhost:3000";
}

function toHex(id: unknown) {
  return id instanceof ObjectId ? id.toHexString() : String(id);
}

async function findOwnedOrder(buyerId: string, orderId: string) {
  if (!ObjectId.isValid(orderId)) {
    throw new Error("Invalid order id.");
  }

  const order = await ordersCollection.findOne({
    _id: new ObjectId(orderId),
    buyerId,
  });

  if (!order) {
    throw new Error("Order not found.");
  }

  return order;
}

async function refundDuplicatePayment(
  order: Order,
  payment: Payment,
  paymentIntentId?: string,
) {
  const stripe = getStripe();

  if (!stripe) {
    throw new Error(
      "Cannot refund duplicate purchase: Stripe is unavailable.",
    );
  }

  const intent =
    paymentIntentId ??
    (typeof payment.gatewayResponse?.paymentIntent === "string"
      ? payment.gatewayResponse.paymentIntent
      : undefined);

  if (!intent) {
    throw new Error(
      "Cannot refund duplicate purchase: Stripe PaymentIntent is missing.",
    );
  }

  // Stripe idempotency prevents duplicate refunds on webhook retries.
  const refund = await stripe.refunds.create(
    {
      payment_intent: intent,
      reason: "duplicate",
    },
    {
      idempotencyKey: `bechedaw-duplicate-refund-${payment._id.toHexString()}`,
    },
  );

  const now = new Date();

  await paymentsCollection.updateOne(
    { _id: payment._id },
    {
      $set: {
        status: "refunded",
        updatedAt: now,
        "gatewayResponse.refundedAt": now.toISOString(),
        "gatewayResponse.refundId": refund.id,
        "gatewayResponse.refundReason": "listing_already_sold",
      },
    },
  );

  await ordersCollection.updateOne(
    {
      _id: order._id,
      paymentStatus: { $ne: "refunded" },
    },
    {
      $set: {
        paymentStatus: "refunded",
        status: "refunded",
        updatedAt: now,
      },
      $push: {
        timeline: {
          status: "refunded",
          note:
            "Payment was automatically refunded because another buyer purchased this listing first.",
          at: now,
        },
      },
    },
  );

  return (
    (await ordersCollection.findOne({ _id: order._id })) ?? order
  );
}

/**
 * Marks the listing sold and confirms the order.
 *
 * The listing update is atomic. Only one order can change
 * an approved/active listing to sold.
 */
async function markOrderPaidInternal(
  order: Order,
  note: string,
  payment: Payment,
  paymentIntentId?: string,
) {
  // Re-read so a payment arriving after order cancellation/expiration can never
  // mark the listing as sold; refund the Stripe charge instead.
  const currentOrder = (await ordersCollection.findOne({ _id: order._id })) ?? order;

  if (
    ["cancelled", "refunded"].includes(currentOrder.status) ||
    currentOrder.paymentStatus === "refunded"
  ) {
    return refundDuplicatePayment(order, payment, paymentIntentId);
  }

  if (!ObjectId.isValid(order.listingId)) {
    throw new Error("Invalid listing reference in order.");
  }

  const listingObjectId = new ObjectId(order.listingId);
  const orderId = toHex(order._id);

  // First, atomically claim the listing.
  const claim = await listingsCollection.updateOne(
    {
      _id: listingObjectId,
      status: { $in: ["approved", "active"] },
    },
    {
      $set: {
        status: "sold",
        soldOrderId: orderId,
        updatedAt: new Date(),
      },
    },
  );

  if (claim.modifiedCount === 0) {
    const listing = await listingsCollection.findOne({
      _id: listingObjectId,
    });

    // The same order already claimed this listing.
    // This is a safe retry, for example after a webhook retry.
    if (
      listing?.status === "sold" &&
      listing.soldOrderId === orderId
    ) {
      // Continue to synchronize the order below.
    } else {
      // Another buyer already purchased this listing.
      return refundDuplicatePayment(
        order,
        payment,
        paymentIntentId,
      );
    }
  }

  // The listing is now sold for this order.
  // Synchronize the order.
  const now = new Date();

  await ordersCollection.updateOne(
    {
      _id: order._id,
      paymentStatus: { $ne: "paid" },
    },
    {
      $set: {
        paymentStatus: "paid",
        status: "confirmed",
        updatedAt: now,
      },
      $push: {
        timeline: {
          status: "confirmed",
          note,
          at: now,
        },
      },
    },
  );

  return (
    (await ordersCollection.findOne({ _id: order._id })) ?? order
  );
}

async function notifyPaymentSuccess(
  order: Order,
  transactionId: string,
) {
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
      message: `A user paid for "${order.listingTitle}". Please prepare it for shipment.`,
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
        `A user completed payment of BDT ${order.amount.toLocaleString("en-BD")} for "${order.listingTitle}".`,
        `Transaction reference: ${transactionId}. Please prepare the item for shipment.`,
      ],
      ctaLabel: "View sales",
      ctaHref: "/dashboard/seller/sales",
    }).catch(() => false),
  ]);
}

/**
 * Prevents duplicate payment-success notifications.
 */
async function claimPaymentSuccessNotification(paymentId: ObjectId) {
  const result = await paymentsCollection.updateOne(
    {
      _id: paymentId,
      status: "paid",
      paymentSuccessNotifiedAt: { $exists: false },
    },
    {
      $set: {
        paymentSuccessNotifiedAt: new Date(),
      },
    },
  );

  return result.modifiedCount === 1;
}

async function notifyIfPaymentSucceeded(
  paymentId: ObjectId,
  order: Order,
) {
  const latestPayment = await paymentsCollection.findOne({
    _id: paymentId,
  });

  if (latestPayment?.status !== "paid") {
    return;
  }

  if (await claimPaymentSuccessNotification(paymentId)) {
    await notifyPaymentSuccess(
      order,
      latestPayment.transactionId,
    );
  }
}

/**
 * Looks at earlier Stripe checkouts for this order before starting a new one.
 * - Already paid (the browser never came back to confirm): confirm it now.
 * - Still open: send the buyer back to the same checkout.
 * This stops the same order from being charged twice.
 */
async function resumeEarlierCheckout(
  stripe: Stripe,
  order: Order,
): Promise<CheckoutResult | null> {
  const earlier = await paymentsCollection
    .find({
      orderId: toHex(order._id),
      method: "stripe",
      status: { $nin: ["paid", "refunded"] },
    })
    .sort({ createdAt: -1 })
    .toArray();

  let open: { payment: Payment; url: string } | null = null;

  for (const payment of earlier) {
    if (!payment.transactionId.startsWith("cs_")) continue;

    const session = await stripe.checkout.sessions.retrieve(
      payment.transactionId,
    );

    if (session.payment_status === "paid") {
      const paymentIntent =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : undefined;

      const updated = await confirmPaidPayment(payment, {
        verifiedBy: "retry",
        sessionId: session.id,
        paymentIntent,
      });

      const synced = await markOrderPaidInternal(
        order,
        "Earlier Stripe payment found. Order confirmed.",
        updated,
        paymentIntent,
      );

      await notifyIfPaymentSucceeded(updated._id, synced);

      return {
        mode: "stripe",
        message:
          synced.paymentStatus === "refunded"
            ? "This listing was already purchased. Your payment is being refunded."
            : "This order was already paid. No new payment was taken.",
        payment:
          (await paymentsCollection.findOne({ _id: updated._id })) ?? updated,
        order: synced,
      };
    }

    if (!open && session.status === "open" && session.url) {
      open = { payment, url: session.url };
    }
  }

  if (open && !["cancelled", "refunded"].includes(order.status)) {
    return {
      mode: "stripe",
      checkoutUrl: open.url,
      message: "Continuing your earlier checkout.",
      payment: open.payment,
      order,
    };
  }

  return null;
}

export async function createCheckout(
  buyer: AuthUser,
  orderId: string,
): Promise<CheckoutResult> {
  assertCanBuyerPurchase(buyer);
  await ensurePaymentIndexes();

  let order = await findOwnedOrder(buyer.id, orderId);

  if (!ObjectId.isValid(order.listingId)) {
    throw new Error("Invalid listing reference in order.");
  }

  const stripe = getStripe();

  if (!stripe) {
    throw new Error("Stripe payments are currently unavailable.");
  }

  // Resume an earlier checkout before creating another payment.
  if (order.paymentStatus !== "paid") {
    const resumed = await resumeEarlierCheckout(stripe, order);
    if (resumed) return resumed;
  }

  await releaseStaleOrdersForListing(order.listingId);

  order = await findOwnedOrder(buyer.id, orderId);

  if (order.paymentStatus === "paid") {
    throw new Error("This order has already been paid.");
  }

  if (["cancelled", "refunded"].includes(order.status)) {
    throw new Error("Cancelled or refunded orders cannot be paid.");
  }

  if (order.amount <= 0) {
    throw new Error("Invalid order amount.");
  }

  const listing = await listingsCollection.findOne({
    _id: new ObjectId(order.listingId),
  });

  if (!listing || !["approved", "active"].includes(listing.status)) {
    throw new Error("This listing is no longer available.");
  }

  const existingPaid = await paymentsCollection.findOne({
    orderId: toHex(order._id),
    status: "paid",
  });

  if (existingPaid) {
    const synced = await markOrderPaidInternal(
      order,
      "Payment already confirmed.",
      existingPaid,
    );

    return {
      mode: "stripe",
      message:
        synced.paymentStatus === "refunded"
          ? "This listing was already purchased. Your payment is being refunded."
          : "Payment already confirmed.",
      payment:
        (await paymentsCollection.findOne({
          _id: existingPaid._id,
        })) ?? existingPaid,
      order: synced,
    };
  }

  // Get the existing Stripe Customer or create one.
  const stripeCustomerId = await getOrCreateStripeCustomer(
    stripe,
    buyer,
  );

  const now = new Date();

  const transactionId = `BCK-PAY-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 8)
    .toUpperCase()}`;

  const pending: Omit<Payment, "_id"> = {
    orderId: toHex(order._id),
    transactionId,
    amount: order.amount,
    method: "stripe",
    status: "pending",
    gatewayResponse: {
      provider: "stripe",
      stage: "checkout_created",
    },
    createdAt: now,
    updatedAt: now,
  };

  const result = await paymentsCollection.insertOne(
    pending as Payment,
  );

  const paymentId = result.insertedId;

  try {
    const session = await stripe.checkout.sessions.create({
      mode: "payment",

      expires_at: Math.floor(Date.now() / 1000) + 60 * 60,

      success_url: `${clientOrigin()}/payment/success?session_id={CHECKOUT_SESSION_ID}`,

      cancel_url: `${clientOrigin()}/payment/success?payment=cancelled`,

      // Reuse the same Stripe Customer for returning buyers.
      customer: stripeCustomerId,

      // Let the customer choose to save their card.
      saved_payment_method_options: {
        payment_method_save: "enabled",
      },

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

              ...(order.listingImage
                ? { images: [order.listingImage] }
                : {}),
            },
          },
        },
      ],
    });

    await paymentsCollection.updateOne(
      { _id: paymentId },
      {
        $set: {
          transactionId: session.id,
          "gatewayResponse.sessionId": session.id,
          "gatewayResponse.stage": "checkout_created",
          updatedAt: new Date(),
        },
      },
    );

    const payment = (await paymentsCollection.findOne({
      _id: paymentId,
    }))!;

    return {
      mode: "stripe",
      checkoutUrl: session.url ?? undefined,
      message: "Stripe checkout session created.",
      payment,
      order,
    };
  } catch (error) {
    await paymentsCollection.updateOne(
      { _id: paymentId, status: { $ne: "paid" } },
      {
        $set: {
          status: "failed",
          updatedAt: new Date(),
          "gatewayResponse.stage": "checkout_creation_failed",
        },
      },
    );

    throw error;
  }
}

export async function verifyCheckoutSession(
  buyer: AuthUser,
  sessionId: string,
) {
  assertCanBuyerPurchase(buyer);
  await ensurePaymentIndexes();

  const stripe = getStripe();

  if (!stripe) {
    throw new Error("Stripe payments are currently unavailable.");
  }

  const session = await stripe.checkout.sessions.retrieve(sessionId);

  const orderId =
    session.metadata?.orderId || session.client_reference_id;

  if (!orderId || !ObjectId.isValid(orderId)) {
    throw new Error("Payment session is missing order information.");
  }

  const order = await ordersCollection.findOne({
    _id: new ObjectId(orderId),
    buyerId: buyer.id,
  });

  if (!order) {
    throw new Error("Order not found.");
  }

  const payment = await paymentsCollection.findOne({
    transactionId: session.id,
    orderId: toHex(order._id),
  });

  if (!payment) {
    throw new Error("Payment record not found.");
  }

  if (payment.method !== "stripe") {
    throw new Error("Invalid payment method.");
  }

  const metadataBuyerId = session.metadata?.buyerId;

  if (metadataBuyerId && metadataBuyerId !== buyer.id) {
    throw new Error(
      "Payment session does not belong to this account.",
    );
  }

  if (
    session.client_reference_id &&
    session.client_reference_id !== toHex(order._id)
  ) {
    throw new Error("Payment session does not match this order.");
  }

  if (
    session.metadata?.orderId &&
    session.metadata.orderId !== toHex(order._id)
  ) {
    throw new Error("Payment session does not match this order.");
  }

  const expectedAmountMinor = Math.round(order.amount * 100);

  const paidAmountMinor =
    typeof session.amount_total === "number"
      ? session.amount_total
      : null;

  const currency = (session.currency || "").toLowerCase();

  if (currency !== "bdt") {
    throw new Error("Payment currency does not match this order.");
  }

  if (
    paidAmountMinor === null ||
    paidAmountMinor !== expectedAmountMinor
  ) {
    throw new Error("Payment amount does not match this order.");
  }

  if (session.payment_status !== "paid") {
    await paymentsCollection.updateOne(
      {
        _id: payment._id,
        status: { $ne: "paid" },
      },
      {
        $set: {
          status: "failed",
          updatedAt: new Date(),
          gatewayResponse: {
            ...(payment.gatewayResponse ?? {}),
            paymentStatus: session.payment_status,
          },
        },
      },
    );

    await cancelPendingOrderForFailedPayment(toHex(order._id));

    throw new Error("Payment has not been completed.");
  }

  const updatedPayment = await confirmPaidPayment(payment, {
    verifiedBy: "client",
    sessionId: session.id,
    paymentIntent:
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : undefined,
  });

  const confirmedOrder = await markOrderPaidInternal(
    order,
    "Stripe payment verified. Order confirmed.",
    updatedPayment,
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : undefined,
  );

  await notifyIfPaymentSucceeded(
    updatedPayment._id,
    confirmedOrder,
  );

  const latestPayment = await paymentsCollection.findOne({
    _id: updatedPayment._id,
  });

  return {
    message:
      latestPayment?.status === "refunded"
        ? "Another buyer purchased this listing first. Your payment has been refunded."
        : "Payment verified successfully.",
    payment: latestPayment ?? updatedPayment,
    order: confirmedOrder,
  };
}

async function confirmPaidPayment(
  payment: Payment,
  gatewayResponse: Record<string, unknown>,
) {
  const now = new Date();

  await paymentsCollection.updateOne(
    {
      _id: payment._id,
      status: { $nin: ["paid", "refunded"] },
    },
    {
      $set: {
        status: "paid",
        updatedAt: now,
        gatewayResponse: {
          ...(payment.gatewayResponse ?? {}),
          ...gatewayResponse,
        },
      },
    },
  );

  return (
    (await paymentsCollection.findOne({
      _id: payment._id,
    })) ?? payment
  );
}

export async function handleStripeWebhook(
  rawBody: Buffer,
  signature: string | undefined,
) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!stripe || !secret) {
    throw new Error("Stripe webhook is not configured.");
  }

  if (!signature) {
    throw new Error("Missing Stripe signature.");
  }

  const event = stripe.webhooks.constructEvent(
    rawBody,
    signature,
    secret,
  );

  await ensureStripeWebhookEventIndexes();

  const now = new Date();

  const staleProcessingBefore = new Date(
    Date.now() - 5 * 60 * 1000,
  );

  const existingEvent =
    await stripeWebhookEventsCollection.findOne({
      eventId: event.id,
    });

  if (existingEvent?.status === "processed") {
    return { received: true, duplicate: true };
  }

  if (
    existingEvent?.status === "processing" &&
    existingEvent.updatedAt > staleProcessingBefore
  ) {
    return { received: true, duplicate: true };
  }

  if (!existingEvent) {
    try {
      await stripeWebhookEventsCollection.insertOne({
        _id: new ObjectId(),
        eventId: event.id,
        type: event.type,
        status: "processing",
        createdAt: now,
        updatedAt: now,
      });
    } catch {
      return { received: true, duplicate: true };
    }
  } else {
    await stripeWebhookEventsCollection.updateOne(
      {
        eventId: event.id,
        status: { $ne: "processed" },
      },
      {
        $set: {
          status: "processing",
          updatedAt: now,
          type: event.type,
        },
        $unset: {
          errorMessage: "",
        },
      },
    );
  }

  try {
    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      const session = event.data.object as Stripe.Checkout.Session;

      if (session.payment_status !== "paid") {
        await stripeWebhookEventsCollection.updateOne(
          { eventId: event.id },
          {
            $set: {
              status: "processed",
              processedAt: new Date(),
              updatedAt: new Date(),
            },
          },
        );

        return { received: true, ignored: true };
      }

      const payment = await paymentsCollection.findOne({
        transactionId: session.id,
      });

      if (!payment || payment.method !== "stripe") {
        await stripeWebhookEventsCollection.updateOne(
          { eventId: event.id },
          {
            $set: {
              status: "processed",
              processedAt: new Date(),
              updatedAt: new Date(),
            },
          },
        );

        return { received: true, ignored: true };
      }

      if (!ObjectId.isValid(payment.orderId)) {
        throw new Error("Invalid order reference in payment record.");
      }

      const order = await ordersCollection.findOne({
        _id: new ObjectId(payment.orderId),
      });

      if (!order) {
        await stripeWebhookEventsCollection.updateOne(
          { eventId: event.id },
          {
            $set: {
              status: "processed",
              processedAt: new Date(),
              updatedAt: new Date(),
            },
          },
        );

        return { received: true, ignored: true };
      }

      const expectedAmountMinor = Math.round(order.amount * 100);

      const paidAmountMinor =
        typeof session.amount_total === "number"
          ? session.amount_total
          : null;

      const currency = (session.currency || "").toLowerCase();

      const sessionOrderId =
        session.metadata?.orderId ||
        session.client_reference_id;

      const orderMatches =
        sessionOrderId === toHex(order._id);

      const metadataPaymentId = session.metadata?.paymentId;

      const paymentIdMatches =
        !metadataPaymentId ||
        metadataPaymentId === payment._id.toHexString();

      const amountMatches =
        paidAmountMinor !== null &&
        paidAmountMinor === expectedAmountMinor;

      const currencyMatches = currency === "bdt";

      const metadataBuyerMatches =
        !session.metadata?.buyerId ||
        session.metadata.buyerId === order.buyerId;

      const metadataSellerMatches =
        !session.metadata?.sellerId ||
        session.metadata.sellerId === order.sellerId;

      if (
        !orderMatches ||
        !paymentIdMatches ||
        !amountMatches ||
        !currencyMatches ||
        !metadataBuyerMatches ||
        !metadataSellerMatches
      ) {
        await paymentsCollection.updateOne(
          {
            _id: payment._id,
            status: { $nin: ["paid", "refunded"] },
          },
          {
            $set: {
              status: "failed",
              updatedAt: new Date(),
              gatewayResponse: {
                ...(payment.gatewayResponse ?? {}),
                webhookEvent: event.type,
                reason: "verification_mismatch",
              },
            },
          },
        );

        await cancelPendingOrderForFailedPayment(toHex(order._id));

        await stripeWebhookEventsCollection.updateOne(
          { eventId: event.id },
          {
            $set: {
              status: "processed",
              processedAt: new Date(),
              updatedAt: new Date(),
            },
          },
        );

        return { received: true, ignored: true };
      }

      const updated = await confirmPaidPayment(payment, {
        webhookEvent: event.type,
        sessionId: session.id,
        paymentIntent:
          typeof session.payment_intent === "string"
            ? session.payment_intent
            : undefined,
      });

      const confirmed = await markOrderPaidInternal(
        order,
        "Stripe webhook confirmed payment.",
        updated,
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : undefined,
      );

      await notifyIfPaymentSucceeded(updated._id, confirmed);

      await stripeWebhookEventsCollection.updateOne(
        { eventId: event.id },
        {
          $set: {
            status: "processed",
            processedAt: new Date(),
            updatedAt: new Date(),
          },
        },
      );

      return { received: true };
    }

    if (
      event.type === "checkout.session.async_payment_failed" ||
      event.type === "checkout.session.expired"
    ) {
      const session = event.data.object as Stripe.Checkout.Session;

      const failedPayments = await paymentsCollection
        .find({
          transactionId: session.id,
          status: { $nin: ["paid", "refunded"] },
        })
        .toArray();

      if (failedPayments.length > 0) {
        await paymentsCollection.updateMany(
          { _id: { $in: failedPayments.map((p) => p._id) } },
          {
            $set: {
              status: "failed",
              updatedAt: new Date(),
              gatewayResponse: {
                webhookEvent: event.type,
                sessionId: session.id,
              },
            },
          },
        );

        await Promise.all(
          failedPayments.map((p) =>
            cancelPendingOrderForFailedPayment(p.orderId),
          ),
        );
      }
    }

    await stripeWebhookEventsCollection.updateOne(
      { eventId: event.id },
      {
        $set: {
          status: "processed",
          processedAt: new Date(),
          updatedAt: new Date(),
        },
      },
    );

    return { received: true };
  } catch (error) {
    await stripeWebhookEventsCollection
      .updateOne(
        { eventId: event.id },
        {
          $set: {
            status: "failed",
            updatedAt: new Date(),
            errorMessage: "Processing failed.",
          },
        },
      )
      .catch(() => undefined);

    throw error;
  }
}

export async function listMyPayments(buyerId: string) {
  await ensurePaymentIndexes();

  const orders = await ordersCollection
    .find({ buyerId })
    .project({ _id: 1 })
    .toArray();

  const orderIds = orders.map((order) =>
    order._id.toHexString(),
  );

  if (orderIds.length === 0) {
    return [] as Array<
      Payment & { buyerId?: string; sellerId?: string }
    >;
  }

  const payments = await paymentsCollection
    .find({ orderId: { $in: orderIds } })
    .sort({ createdAt: -1 })
    .toArray();

  return attachNames(payments);
}

export async function listAllPayments() {
  await ensurePaymentIndexes();

  const payments = await paymentsCollection
    .find()
    .sort({ createdAt: -1 })
    .limit(500)
    .toArray();

  return attachNames(payments);
}

async function attachNames(payments: Payment[]) {
  const orderIds = [
    ...new Set(payments.map((payment) => payment.orderId)),
  ]
    .filter(ObjectId.isValid)
    .map((id) => new ObjectId(id));

  const orders = await ordersCollection
    .find({ _id: { $in: orderIds } })
    .project({
      _id: 1,
      buyerId: 1,
      sellerId: 1,
      sellerName: 1,
      listingTitle: 1,
    })
    .toArray();

  const orderMap = new Map(
    orders.map((order) => [
      order._id.toHexString(),
      order,
    ]),
  );

  const userIds = [
    ...new Set(
      orders
        .flatMap((order) => [
          order.buyerId,
          order.sellerId,
        ])
        .filter(Boolean),
    ),
  ];

  const users = userIds.length
    ? await db
        .collection<{ id: string; name?: string }>("user")
        .find({ id: { $in: userIds } } as never)
        .project({
          id: 1,
          name: 1,
          _id: 0,
        })
        .toArray()
    : [];

  const userMap = new Map(
    users.map((user) => [user.id, user.name]),
  );

  return payments.map((payment) => {
    const order = orderMap.get(payment.orderId);

    return {
      ...payment,
      buyerId: order?.buyerId,
      buyerName: order?.buyerId
        ? userMap.get(order.buyerId)
        : undefined,
      sellerId: order?.sellerId,
      sellerName:
        order?.sellerName ??
        (order?.sellerId
          ? userMap.get(order.sellerId)
          : undefined),
    };
  });
}

export async function refundPaymentForOrder(orderId: string) {
  await ensurePaymentIndexes();

  const now = new Date();

  await paymentsCollection.updateMany(
    {
      orderId,
      status: "paid",
    },
    {
      $set: {
        status: "refunded",
        updatedAt: now,
        "gatewayResponse.refundedAt": now.toISOString(),
      },
    },
  );
}