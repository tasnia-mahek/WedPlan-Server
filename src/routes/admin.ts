import { Router, type Request, type Response } from "express";
import { ObjectId, type Filter } from "mongodb";
import { env } from "../config/env.js";
import { authMongoClient } from "../lib/auth.js";
import { serviceCategories } from "../lib/service-input.js";
import { requireAuth, requireRole } from "../middlewares/auth.js";
import type { ServiceDocument, ServiceStatus } from "../types/business-data.js";

type AdminUserDocument = {
  _id: ObjectId;
  name?: string;
  email?: string;
  image?: string | null;
  role?: string;
  isBlocked?: boolean;
  businessName?: string;
  createdAt?: Date;
};

function parseObjectId(value: unknown) {
  return typeof value === "string" && /^[a-f\d]{24}$/i.test(value)
    ? new ObjectId(value)
    : null;
}

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function userView(user: AdminUserDocument) {
  const role = user.role === "admin" || user.role === "vendor" || user.role === "customer"
    ? user.role
    : "customer";

  return {
    id: user._id.toHexString(),
    name: user.name ?? "",
    email: user.email ?? "",
    image: typeof user.image === "string" ? user.image : null,
    role,
    isBlocked: user.isBlocked === true,
    businessName: user.businessName ?? null,
    createdAt: user.createdAt ?? null,
  };
}

function queryString(value: unknown, maximumLength: number): string | null {
  if (value === undefined) return "";
  if (typeof value !== "string" || value.length > maximumLength) return null;
  return value.trim();
}

const adminRouter = Router();
adminRouter.use(requireAuth, requireRole("admin"));

adminRouter.get("/overview", async (_request, response) => {
  const database = authMongoClient.db(env.MONGODB_DB_NAME);
  const users = database.collection("user");
  const services = database.collection("services");
  const transactions = database.collection("transactions");

  const [
    totalUsers,
    totalVendors,
    totalCustomers,
    totalServices,
    pendingServices,
    totalTransactions,
  ] = await Promise.all([
    users.countDocuments(),
    users.countDocuments({ role: "vendor" }),
    users.countDocuments({ role: "customer" }),
    services.countDocuments(),
    services.countDocuments({ status: "pending" }),
    transactions.countDocuments(),
  ]);

  response.json({
    totalUsers,
    totalVendors,
    totalCustomers,
    totalServices,
    pendingServices,
    totalTransactions,
  });
});

adminRouter.get("/users", async (request, response) => {
  const search = queryString(request.query.search, 100);
  const roleValue = queryString(request.query.role, 16);
  const roles = ["admin", "vendor", "customer"] as const;
  if (search === null || roleValue === null
    || (roleValue !== "" && roleValue !== "all" && !roles.includes(roleValue as (typeof roles)[number]))) {
    response.status(400).json({ message: "Invalid user search or role filter." });
    return;
  }

  const filter: Filter<AdminUserDocument> = {};
  if (roleValue && roleValue !== "all") {
    filter.role = roleValue;
  }
  if (search) {
    const matcher = { $regex: escapeRegex(search), $options: "i" };
    filter.$or = [{ name: matcher }, { email: matcher }];
  }

  const users = await authMongoClient.db(env.MONGODB_DB_NAME)
    .collection<AdminUserDocument>("user")
    .find(filter, {
      projection: { name: 1, email: 1, image: 1, role: 1, isBlocked: 1, businessName: 1, createdAt: 1 },
    })
    .sort({ createdAt: -1 })
    .toArray();
  response.json({ users: users.map(userView) });
});

adminRouter.get("/users/:id", async (request, response) => {
  const id = parseObjectId(request.params.id);
  if (!id) {
    response.status(400).json({ message: "Invalid user ID." });
    return;
  }

  const user = await authMongoClient.db(env.MONGODB_DB_NAME)
    .collection<AdminUserDocument>("user")
    .findOne({ _id: id }, {
      projection: { name: 1, email: 1, image: 1, role: 1, isBlocked: 1, businessName: 1, createdAt: 1 },
    });
  if (!user) {
    response.status(404).json({ message: "User not found." });
    return;
  }
  response.json({ user: userView(user) });
});

async function setUserBlocked(request: Request, response: Response, isBlocked: boolean) {
  const id = parseObjectId(request.params.id);
  if (!id) {
    response.status(400).json({ message: "Invalid user ID." });
    return;
  }

  const users = authMongoClient.db(env.MONGODB_DB_NAME).collection<AdminUserDocument>("user");
  const update = await users.updateOne({ _id: id }, { $set: { isBlocked } });
  if (update.matchedCount === 0) {
    response.status(404).json({ message: "User not found." });
    return;
  }

  const user = await users.findOne({ _id: id }, {
    projection: { name: 1, email: 1, image: 1, role: 1, isBlocked: 1, businessName: 1, createdAt: 1 },
  });
  if (!user) {
    response.status(404).json({ message: "User not found." });
    return;
  }
  response.json({
    message: isBlocked ? "User blocked." : "User unblocked.",
    user: userView(user),
  });
}

adminRouter.patch("/users/:id/block", async (request, response) => {
  await setUserBlocked(request, response, true);
});

adminRouter.patch("/users/:id/unblock", async (request, response) => {
  await setUserBlocked(request, response, false);
});

adminRouter.get("/services", async (request, response) => {
  const search = queryString(request.query.search, 100);
  const statusValue = queryString(request.query.status, 16);
  const category = queryString(request.query.category, 80);
  const statuses = ["pending", "approved", "rejected"] as const;
  if (search === null || statusValue === null || category === null
    || (statusValue !== "" && statusValue !== "all" && !statuses.includes(statusValue as (typeof statuses)[number]))
    || (category !== "" && category !== "all" && !serviceCategories.includes(category as (typeof serviceCategories)[number]))) {
    response.status(400).json({ message: "Invalid service search or filter." });
    return;
  }

  const filter: Filter<ServiceDocument> = {};
  if (statusValue && statusValue !== "all") {
    filter.status = statusValue as ServiceStatus;
  }
  if (category && category !== "all") {
    filter.category = category;
  }
  if (search) {
    filter.serviceName = { $regex: escapeRegex(search), $options: "i" };
  }

  const services = await authMongoClient.db(env.MONGODB_DB_NAME)
    .collection<ServiceDocument>("services")
    .find(filter)
    .sort({ createdAt: -1 })
    .toArray();
  response.json({
    services: services.map((service) => ({ ...service, id: service._id.toHexString() })),
  });
});

adminRouter.patch("/services/:id/status", async (request, response) => {
  const id = parseObjectId(request.params.id);
  if (!id) {
    response.status(400).json({ message: "Invalid service ID." });
    return;
  }
  const body = request.body;
  const allowedStatuses: ServiceStatus[] = ["pending", "approved", "rejected"];
  if (!body || typeof body !== "object" || Array.isArray(body)
    || Object.keys(body).length !== 1 || !allowedStatuses.includes(body.status)) {
    response.status(400).json({ message: "Body must contain only a valid service status." });
    return;
  }

  const services = authMongoClient.db(env.MONGODB_DB_NAME).collection<ServiceDocument>("services");
  const service = await services.findOne({ _id: id });
  if (!service) {
    response.status(404).json({ message: "Service not found." });
    return;
  }

  const status = body.status as ServiceStatus;
  const updatedAt = new Date();
  const result = await services.updateOne({ _id: id }, { $set: { status, updatedAt } });
  if (result.matchedCount === 0) {
    response.status(404).json({ message: "Service not found." });
    return;
  }
  response.json({
    message: "Service status updated.",
    service: { ...service, status, updatedAt, id: service._id.toHexString() },
  });
});

adminRouter.delete("/services/:id", async (request, response) => {
  const id = parseObjectId(request.params.id);
  if (!id) {
    response.status(400).json({ message: "Invalid service ID." });
    return;
  }

  const result = await authMongoClient.db(env.MONGODB_DB_NAME)
    .collection<ServiceDocument>("services")
    .deleteOne({ _id: id });
  if (result.deletedCount === 0) {
    response.status(404).json({ message: "Service not found." });
    return;
  }
  response.json({ message: "Service deleted." });
});

export default adminRouter;
