import { Router } from "express";
import { ObjectId, type Sort } from "mongodb";
import { env } from "../config/env.js";
import { authMongoClient } from "../lib/auth.js";
import { hasActivePremiumPlan } from "../lib/vendor-plan.js";
import { serviceCategories } from "../lib/service-input.js";
import type { ServiceDocument } from "../types/business-data.js";

const servicesRouter = Router();

function queryString(value: unknown, name: string, maximumLength: number): string | null | undefined {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > maximumLength) return null;
  return value.trim();
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function getVendorDetails(vendorIds: string[]) {
  const uniqueIds = [...new Set(vendorIds)];
  const objectIds = uniqueIds.filter(ObjectId.isValid).map((id) => new ObjectId(id));
  const clauses = [
    ...(objectIds.length ? [{ _id: { $in: objectIds } }] : []),
    ...(uniqueIds.length ? [{ id: { $in: uniqueIds } }] : []),
  ];
  if (!clauses.length) return new Map<string, { vendorName: string; isPremium: boolean }>();

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const users = await database.collection("user").find(
    { $or: clauses },
    { projection: { _id: 1, id: 1, name: 1, businessName: 1, subscriptionPlan: 1, subscriptionExpiresAt: 1 } },
  ).toArray();
  const details = new Map<string, { vendorName: string; isPremium: boolean }>();
  for (const user of users) {
    const businessName = typeof user.businessName === "string" && user.businessName.trim()
      ? user.businessName.trim()
      : typeof user.name === "string"
        ? user.name
        : "WedPlan vendor";
    const value = { vendorName: businessName, isPremium: hasActivePremiumPlan(user) };
    if (user._id instanceof ObjectId) details.set(user._id.toHexString(), value);
    if (typeof user.id === "string") details.set(user.id, value);
  }
  return details;
}

servicesRouter.get("/", async (request, response) => {
  const search = queryString(request.query.search, "search", 100);
  const category = queryString(request.query.category, "category", 80);
  const location = queryString(request.query.location, "location", 120);
  const sort = queryString(request.query.sort, "sort", 4);
  if (search === null || category === null || location === null || sort === null) {
    response.status(400).json({ message: "Invalid service search parameters." });
    return;
  }
  if (category && !serviceCategories.includes(category as (typeof serviceCategories)[number])) {
    response.status(400).json({ message: "Choose one of the available service categories." });
    return;
  }
  if (sort && sort !== "asc" && sort !== "desc") {
    response.status(400).json({ message: "Price sort must be asc or desc." });
    return;
  }

  const filter: Record<string, unknown> = { status: "approved", isActive: true };
  if (search) filter.serviceName = { $regex: escapeRegex(search), $options: "i" };
  if (category) filter.category = category;
  if (location) filter.location = { $regex: escapeRegex(location), $options: "i" };
  const sortOrder = sort === "asc" ? 1 as const : -1 as const;
  const sortFields: Sort = sort ? { price: sortOrder, createdAt: -1 } : { createdAt: -1 };

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const services = await database.collection<ServiceDocument>("services").find(filter).sort(sortFields).toArray();
  const vendors = await getVendorDetails(services.map((service) => service.vendorId));
  response.json({
    services: services.map((service) => ({
      id: service._id.toHexString(),
      name: service.serviceName,
      category: service.category,
      description: service.description,
      price: service.price,
      location: service.location,
      images: service.images,
      vendorId: service.vendorId,
      vendorName: vendors.get(service.vendorId)?.vendorName ?? "WedPlan vendor",
      isPremium: vendors.get(service.vendorId)?.isPremium ?? false,
      createdAt: service.createdAt,
    })),
  });
});

servicesRouter.get("/:id", async (request, response) => {
  if (!ObjectId.isValid(request.params.id)) {
    response.status(400).json({ message: "Invalid service ID." });
    return;
  }

  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const service = await database.collection<ServiceDocument>("services").findOne({
    _id: new ObjectId(request.params.id),
    status: "approved",
    isActive: true,
  });
  if (!service) {
    response.status(404).json({ message: "Service not found." });
    return;
  }

  const vendors = await getVendorDetails([service.vendorId]);
  const vendor = vendors.get(service.vendorId);
  response.json({
    service: {
      id: service._id.toHexString(),
      name: service.serviceName,
      category: service.category,
      description: service.description,
      price: service.price,
      location: service.location,
      images: service.images,
      vendorId: service.vendorId,
      vendorName: vendor?.vendorName ?? "WedPlan vendor",
      isPremium: vendor?.isPremium ?? false,
      createdAt: service.createdAt,
    },
  });
});

export default servicesRouter;
