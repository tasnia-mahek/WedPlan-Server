import type { Request, Response } from "express";
import { ObjectId, type Db, type Filter } from "mongodb";
import Stripe from "stripe";
import { env } from "../config/env.js";
import { authMongoClient } from "../lib/auth.js";

type VendorDocument = {
  _id?: ObjectId;
  id?: string;
  role?: string;
};

type TransactionDocument = {
  vendorId: string;
  plan: "premium";
  amount: number;
  currency: string;
  stripeSessionId: string;
  stripeSubscriptionId: string;
  status: "paid";
  createdAt: Date;
};

function vendorFilter(vendorId: string): Filter<VendorDocument> {
  return ObjectId.isValid(vendorId)
    ? { $or: [{ _id: new ObjectId(vendorId) }, { id: vendorId }] }
    : { id: vendorId };
}

function subscriptionExpiry(subscription: Stripe.Subscription): Date | null {
  const periodEnd = subscription.items.data.reduce(
    (latest, item) => Math.max(latest, item.current_period_end),
    0,
  );
  const expiry = new Date(periodEnd * 1000);
  return periodEnd > 0 && Number.isFinite(expiry.getTime()) ? expiry : null;
}

async function setVendorPlan(
  database: Db,
  vendorId: string,
  plan: "premium" | "free",
  expiresAt: Date | null,
) {
  await database.collection<VendorDocument>("user").updateOne(
    { ...vendorFilter(vendorId), role: "vendor" },
    { $set: { subscriptionPlan: plan, subscriptionExpiresAt: expiresAt } },
  );
}

async function processCheckoutCompleted(
  stripe: Stripe,
  event: Stripe.Event,
  database: Db,
) {
  const session = event.data.object as Stripe.Checkout.Session;
  const vendorId = session.metadata?.vendorId;
  const subscriptionId = typeof session.subscription === "string"
    ? session.subscription
    : session.subscription?.id;

  if (session.mode !== "subscription"
    || session.payment_status !== "paid"
    || session.metadata?.plan !== "premium"
    || !vendorId
    || session.client_reference_id !== vendorId
    || !subscriptionId
    || session.amount_total === null
    || !session.currency) {
    return;
  }

  const vendor = await database.collection<VendorDocument>("user").findOne({
    ...vendorFilter(vendorId),
    role: "vendor",
  });
  if (!vendor) return;

  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const expiresAt = subscriptionExpiry(subscription);
  if ((subscription.status !== "active" && subscription.status !== "trialing")
    || !expiresAt
    || expiresAt.getTime() <= Date.now()) {
    return;
  }

  const currency = session.presentment_details?.presentment_currency ?? session.currency;
  const amountMinor = session.presentment_details?.presentment_amount ?? session.amount_total;
  if (!currency || amountMinor === null) return;
  const fractionDigits = new Intl.NumberFormat("en", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).resolvedOptions().maximumFractionDigits ?? 2;

  const transaction: Omit<TransactionDocument, "createdAt"> = {
    vendorId,
    plan: "premium",
    amount: amountMinor / (10 ** fractionDigits),
    currency,
    stripeSessionId: session.id,
    stripeSubscriptionId: subscriptionId,
    status: "paid",
  };
  await database.collection<TransactionDocument>("transactions").updateOne(
    { stripeSessionId: session.id },
    {
      $set: {
        vendorId: transaction.vendorId,
        plan: transaction.plan,
        amount: transaction.amount,
        currency: transaction.currency,
        stripeSubscriptionId: transaction.stripeSubscriptionId,
        status: transaction.status,
      },
      $setOnInsert: { createdAt: new Date(event.created * 1000) },
    },
    { upsert: true },
  );
  await setVendorPlan(database, vendorId, "premium", expiresAt);
}

async function processSubscriptionChange(event: Stripe.Event, database: Db) {
  const subscription = event.data.object as Stripe.Subscription;
  const vendorId = subscription.metadata.vendorId;
  if (!vendorId || subscription.metadata.plan !== "premium") return;

  const transaction = await database.collection<TransactionDocument>("transactions").findOne({
    vendorId,
    stripeSubscriptionId: subscription.id,
    status: "paid",
  });
  if (!transaction) return;

  const expiresAt = subscriptionExpiry(subscription);
  const isActive = event.type !== "customer.subscription.deleted"
    && (subscription.status === "active" || subscription.status === "trialing")
    && expiresAt !== null
    && expiresAt.getTime() > Date.now();

  await setVendorPlan(database, vendorId, isActive ? "premium" : "free", isActive ? expiresAt : null);
}

export async function stripeWebhookHandler(request: Request, response: Response) {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET) {
    response.status(503).json({ message: "Stripe webhooks are not configured." });
    return;
  }

  const signature = request.get("stripe-signature");
  if (!signature || !Buffer.isBuffer(request.body)) {
    response.status(400).json({ message: "A signed Stripe webhook payload is required." });
    return;
  }

  const stripe = new Stripe(env.STRIPE_SECRET_KEY);
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(request.body, signature, env.STRIPE_WEBHOOK_SECRET);
  } catch {
    response.status(400).json({ message: "Stripe webhook signature verification failed." });
    return;
  }

  try {
    const database = authMongoClient.db(env.MONGODB_DB_NAME);
    if (event.type === "checkout.session.completed") {
      await processCheckoutCompleted(stripe, event, database);
    } else if (event.type === "customer.subscription.updated"
      || event.type === "customer.subscription.deleted") {
      await processSubscriptionChange(event, database);
    }

    response.json({ received: true });
  } catch {
    console.error("[stripe] Verified webhook processing failed.");
    response.status(500).json({ message: "Verified Stripe event could not be processed." });
  }
}
