import { Router } from "express";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";
import { authMongoClient } from "../lib/auth.js";
import { validateServiceInput } from "../lib/service-input.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import type { ServiceDocument } from "../types/business-data.js";

const vendorRouter = Router();

vendorRouter.post("/services", requireAuth, requireRole("vendor"), async (request, response) => {
  const { fields, fieldErrors } = validateServiceInput(request.body);
  if (Object.keys(fieldErrors).length > 0) {
    response.status(400).json({ message: "Please correct the service details.", fieldErrors });
    return;
  }

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const userFilter = ObjectId.isValid(request.user!.id)
    ? { $or: [{ _id: new ObjectId(request.user!.id) }, { id: request.user!.id }] }
    : { id: request.user!.id };
  const user = await database.collection("user").findOne(userFilter);
  if (!user) {
    response.status(401).json({ message: "Authentication required" });
    return;
  }

  const expiryValue = user.subscriptionExpiresAt;
  const expiry = expiryValue == null
    ? null
    : expiryValue instanceof Date
      ? expiryValue
      : new Date(String(expiryValue));
  const hasPremium = user.subscriptionPlan === "premium"
    && (expiry === null || (Number.isFinite(expiry.getTime()) && expiry.getTime() > Date.now()));

  const services = database.collection<ServiceDocument>("services");
  if (!hasPremium) {
    const activeCount = await services.countDocuments({
      vendorId: request.user!.id,
      isActive: true,
      status: { $in: ["pending", "approved"] },
    });
    if (activeCount >= 3) {
      response.status(403).json({
        message: "Free plan allows a maximum of 3 active services. Upgrade to Premium.",
      });
      return;
    }
  }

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

export default vendorRouter;
