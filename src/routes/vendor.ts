import { Router } from "express";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";
import { authMongoClient } from "../lib/auth.js";
import { validateServiceInput } from "../lib/service-input.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { countActiveVendorServices, findVendorUser, hasActivePremiumPlan } from "../lib/vendor-plan.js";
import type { BookingDocument, ServiceDocument } from "../types/business-data.js";
import Stripe from "stripe";

const vendorRouter = Router();
vendorRouter.use(requireAuth, requireRole("vendor"));

vendorRouter.get("/services", async (request, response) => {
  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const services = await database.collection<ServiceDocument>("services")
    .find({ vendorId: request.user!.id })
    .sort({ createdAt: -1 })
    .toArray();
  response.json({
    services: services.map((service) => ({ ...service, id: service._id.toHexString() })),
  });
});

vendorRouter.post("/services", async (request, response) => {
  const { fields, fieldErrors } = validateServiceInput(request.body);
  if (Object.keys(fieldErrors).length > 0) {
    response.status(400).json({ message: "Please correct the service details.", fieldErrors });
    return;
  }

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const user = await findVendorUser(database, request.user!.id);
  if (!user) {
    response.status(401).json({ message: "Authentication required" });
    return;
  }

  if (!hasActivePremiumPlan(user)) {
    const activeCount = await countActiveVendorServices(database, request.user!.id);
    if (activeCount >= 3) {
      response.status(403).json({
        message: "Free plan allows a maximum of 3 active services. Upgrade to Premium.",
      });
      return;
    }
  }

  const services = database.collection<ServiceDocument>("services");
  const now = new Date();
  const service: ServiceDocument = {
    ...fields as Required<typeof fields>,
    vendorId: request.user!.id,
    status: "pending",
    isActive: true,
    createdAt: now,
    updatedAt: now,
  };
  const result = await services.insertOne(service);

  response.status(201).json({
    message: "Service submitted for review.",
    service: { ...service, id: result.insertedId.toHexString() },
  });
});

vendorRouter.get("/services/:id", async (request, response) => {
  if (!ObjectId.isValid(request.params.id)) {
    response.status(400).json({ message: "Invalid service ID." });
    return;
  }

  const service = await authMongoClient.db(env.MONGODB_DB_NAME)
    .collection<ServiceDocument>("services")
    .findOne({ _id: new ObjectId(request.params.id) });
  if (!service) {
    response.status(404).json({ message: "Service not found." });
    return;
  }
  if (service.vendorId !== request.user!.id) {
    response.status(403).json({ message: "You do not own this service." });
    return;
  }

  response.json({ service: { ...service, id: service._id.toHexString() } });
});

vendorRouter.put("/services/:id", async (request, response) => {
  if (!ObjectId.isValid(request.params.id)) {
    response.status(400).json({ message: "Invalid service ID." });
    return;
  }

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const services = database.collection<ServiceDocument>("services");
  const service = await services.findOne({ _id: new ObjectId(request.params.id) });
  if (!service) {
    response.status(404).json({ message: "Service not found." });
    return;
  }
  if (service.vendorId !== request.user!.id) {
    response.status(403).json({ message: "You do not own this service." });
    return;
  }

  const { fields, fieldErrors } = validateServiceInput(request.body, true);
  if (Object.keys(fieldErrors).length > 0) {
    response.status(400).json({ message: "Please correct the service details.", fieldErrors });
    return;
  }
  if (Object.keys(fields).length === 0) {
    response.status(400).json({ message: "Provide at least one editable service field." });
    return;
  }

  const updatedAt = new Date();
  const status = service.status === "rejected" ? "pending" : service.status;
  await services.updateOne(
    { _id: service._id, vendorId: request.user!.id },
    { $set: { ...fields, status, updatedAt } },
  );
  response.json({
    message: "Service updated.",
    service: { ...service, ...fields, status, updatedAt, id: service._id.toHexString() },
  });
});

vendorRouter.delete("/services/:id", async (request, response) => {
  if (!ObjectId.isValid(request.params.id)) {
    response.status(400).json({ message: "Invalid service ID." });
    return;
  }

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const services = database.collection<ServiceDocument>("services");
  const service = await services.findOne({ _id: new ObjectId(request.params.id) });
  if (!service) {
    response.status(404).json({ message: "Service not found." });
    return;
  }
  if (service.vendorId !== request.user!.id) {
    response.status(403).json({ message: "You do not own this service." });
    return;
  }

  const hasOpenBookings = await database.collection<BookingDocument>("bookings").findOne({
    serviceId: request.params.id,
    status: { $in: ["pending", "accepted"] },
  });
  if (hasOpenBookings) {
    response.status(409).json({ message: "This service cannot be deleted while it has pending or accepted bookings." });
    return;
  }

  await services.deleteOne({ _id: service._id, vendorId: request.user!.id });
  response.json({ message: "Service deleted." });
});

vendorRouter.patch("/services/:id/availability", async (request, response) => {
  if (!ObjectId.isValid(request.params.id)) {
    response.status(400).json({ message: "Invalid service ID." });
    return;
  }

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const services = database.collection<ServiceDocument>("services");
  const service = await services.findOne({ _id: new ObjectId(request.params.id) });
  if (!service) {
    response.status(404).json({ message: "Service not found." });
    return;
  }
  if (service.vendorId !== request.user!.id) {
    response.status(403).json({ message: "You do not own this service." });
    return;
  }

  const isActive = !service.isActive;
  if (isActive && ["pending", "approved"].includes(service.status)) {
    const user = await findVendorUser(database, request.user!.id);
    if (!user) {
      response.status(401).json({ message: "Authentication required" });
      return;
    }
    if (!hasActivePremiumPlan(user) && await countActiveVendorServices(database, request.user!.id) >= 3) {
      response.status(403).json({
        message: "Free plan allows a maximum of 3 active services. Upgrade to Premium.",
      });
      return;
    }
  }

  const updatedAt = new Date();
  const result = await services.updateOne(
    { _id: service._id, vendorId: request.user!.id, isActive: service.isActive },
    { $set: { isActive, updatedAt } },
  );
  if (result.matchedCount !== 1) {
    response.status(409).json({ message: "Service availability changed. Refresh and try again." });
    return;
  }

  response.json({ service: { ...service, isActive, updatedAt, id: service._id.toHexString() } });
});

vendorRouter.get("/bookings", async (request, response) => {
  const statusFilter = request.query.status;
  const allowedStatuses = ["pending", "accepted", "rejected", "cancelled"] as const;
  if (statusFilter !== undefined && (typeof statusFilter !== "string" || !allowedStatuses.includes(statusFilter as (typeof allowedStatuses)[number]))) {
    response.status(400).json({ message: "Invalid booking status filter." });
    return;
  }

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const query = statusFilter
    ? { vendorId: request.user!.id, status: statusFilter as (typeof allowedStatuses)[number] }
    : { vendorId: request.user!.id };
  const bookings = await database.collection<BookingDocument>("bookings")
    .find(query)
    .sort({ createdAt: -1 })
    .toArray();
  const customerIds = [...new Set(bookings.map((booking) => String(booking.customerId)))];
  const serviceIds = [...new Set(bookings.map((booking) => String(booking.serviceId)))];
  const customerObjectIds = customerIds.filter(ObjectId.isValid).map((id) => new ObjectId(id));
  const serviceObjectIds = serviceIds.filter(ObjectId.isValid).map((id) => new ObjectId(id));

  const customerClauses = [
    ...(customerObjectIds.length ? [{ _id: { $in: customerObjectIds } }] : []),
    ...(customerIds.length ? [{ id: { $in: customerIds } }] : []),
  ];
  const serviceClauses = [
    ...(serviceObjectIds.length ? [{ _id: { $in: serviceObjectIds } }] : []),
    ...(serviceIds.length ? [{ id: { $in: serviceIds } }] : []),
  ];
  const [customers, services] = await Promise.all([
    customerClauses.length ? database.collection("user").find({ $or: customerClauses }).toArray() : [],
    serviceClauses.length ? database.collection<ServiceDocument>("services").find({ $or: serviceClauses }).toArray() : [],
  ]);
  const customerMap = new Map<string, (typeof customers)[number]>();
  for (const customer of customers) {
    if (customer._id instanceof ObjectId) customerMap.set(customer._id.toHexString(), customer);
    if (typeof customer.id === "string") customerMap.set(customer.id, customer);
  }
  const serviceMap = new Map<string, (typeof services)[number]>();
  for (const service of services) {
    serviceMap.set(service._id.toHexString(), service);
  }

  response.json({
    bookings: bookings.map((booking) => {
      const customer = customerMap.get(String(booking.customerId));
      const service = serviceMap.get(String(booking.serviceId));
      return {
        id: booking._id.toHexString(),
        customer: {
          name: typeof customer?.name === "string" ? customer.name : "Customer",
          email: typeof customer?.email === "string" ? customer.email : "",
          image: typeof customer?.image === "string" ? customer.image : null,
        },
        service: {
          id: service?._id.toHexString() ?? String(booking.serviceId),
          name: service?.serviceName ?? "Service unavailable",
          image: service?.images[0] ?? null,
        },
        eventDate: booking.eventDate,
        eventLocation: booking.eventLocation,
        message: booking.message,
        status: booking.status,
        createdAt: booking.createdAt,
      };
    }),
  });
});

vendorRouter.patch("/bookings/:id/status", async (request, response) => {
  const body = request.body;
  if (!body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).length !== 1
    || (body.status !== "accepted" && body.status !== "rejected")) {
    response.status(400).json({ message: "Body must contain only status: accepted or rejected." });
    return;
  }
  if (!ObjectId.isValid(request.params.id)) {
    response.status(400).json({ message: "Invalid booking ID." });
    return;
  }

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const bookings = database.collection<BookingDocument>("bookings");
  const bookingId = new ObjectId(request.params.id);
  const booking = await bookings.findOne({ _id: bookingId });
  if (!booking) {
    response.status(404).json({ message: "Booking request not found." });
    return;
  }
  if (booking.vendorId !== request.user!.id) {
    response.status(403).json({ message: "You do not own this booking request." });
    return;
  }
  if (booking.status !== "pending") {
    response.status(409).json({ message: "This request has already been processed." });
    return;
  }

  const status = body.status as "accepted" | "rejected";
  const result = await bookings.updateOne(
    { _id: bookingId, vendorId: request.user!.id, status: "pending" },
    { $set: { status } },
  );
  if (result.matchedCount !== 1) {
    const current = await bookings.findOne({ _id: bookingId });
    if (!current) {
      response.status(404).json({ message: "Booking request not found." });
      return;
    }
    if (current.vendorId !== request.user!.id) {
      response.status(403).json({ message: "You do not own this booking request." });
      return;
    }
    response.status(409).json({ message: "This request has already been processed." });
    return;
  }

  response.json({ message: `Booking request ${status}.`, booking: { ...booking, status, id: bookingId.toHexString() } });
});

vendorRouter.get("/subscription", async (request, response) => {
  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const user = await findVendorUser(database, request.user!.id);
  if (!user) {
    response.status(401).json({ message: "Authentication required" });
    return;
  }
  const currentPlan = hasActivePremiumPlan(user) ? "premium" : "free";
  const activeServices = await countActiveVendorServices(database, request.user!.id);
  const expiresAt = user.subscriptionExpiresAt instanceof Date
    ? user.subscriptionExpiresAt
    : user.subscriptionExpiresAt == null
      ? null
      : new Date(String(user.subscriptionExpiresAt));

  response.json({
    currentPlan,
    subscriptionExpiresAt: expiresAt && Number.isFinite(expiresAt.getTime()) ? expiresAt : null,
    activeServices,
    limit: currentPlan === "free" ? 3 : null,
  });
});

vendorRouter.post("/subscription/checkout", async (request, response) => {
  if (!env.STRIPE_SECRET_KEY) {
    response.status(503).json({ message: "Stripe Checkout is not configured." });
    return;
  }

  const stripe = new Stripe(env.STRIPE_SECRET_KEY);
  try {
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      client_reference_id: request.user!.id,
      metadata: {
        vendorId: request.user!.id,
        plan: "premium",
      },
      subscription_data: {
        metadata: {
          vendorId: request.user!.id,
          plan: "premium",
        },
      },
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: { name: "WedPlan Premium" },
            unit_amount: 999,
            recurring: { interval: "month" },
          },
          quantity: 1,
        },
      ],
      success_url: new URL("/payment/success", env.CLIENT_URL).toString(),
      cancel_url: new URL("/payment/cancel", env.CLIENT_URL).toString(),
    });

    if (!session.url) {
      response.status(502).json({ message: "Stripe did not return a Checkout URL." });
      return;
    }

    response.json({ url: session.url });
  } catch {
    console.error("[stripe] Checkout session creation failed.");
    response.status(502).json({ message: "Could not start Stripe Checkout. Please try again." });
  }
});

vendorRouter.get("/overview", async (request, response) => {
  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const user = await findVendorUser(database, request.user!.id);
  if (!user) {
    response.status(401).json({ message: "Authentication required" });
    return;
  }

  const vendorId = request.user!.id;
  const [totalServices, activeServices, pendingBookingRequests, acceptedBookings] = await Promise.all([
    database.collection<ServiceDocument>("services").countDocuments({ vendorId }),
    database.collection<ServiceDocument>("services").countDocuments({ vendorId, status: "approved", isActive: true }),
    database.collection<BookingDocument>("bookings").countDocuments({ vendorId, status: "pending" }),
    database.collection<BookingDocument>("bookings").countDocuments({ vendorId, status: "accepted" }),
  ]);
  response.json({
    totalServices,
    activeServices,
    pendingBookingRequests,
    acceptedBookings,
    currentPlan: hasActivePremiumPlan(user) ? "premium" : "free",
  });
});

export default vendorRouter;
