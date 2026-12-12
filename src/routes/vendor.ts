import { Router } from "express";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";
import { authMongoClient } from "../lib/auth.js";
import { validateServiceInput } from "../lib/service-input.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import { countActiveVendorServices, findVendorUser, hasActivePremiumPlan } from "../lib/vendor-plan.js";
import type { BookingDocument, ServiceDocument } from "../types/business-data.js";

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

export default vendorRouter;
