import { ObjectId, type Db, type Filter } from "mongodb";
import type { ServiceDocument } from "../types/business-data.js";

type UserDocument = {
  _id?: ObjectId;
  id?: string;
  subscriptionPlan?: unknown;
  subscriptionExpiresAt?: unknown;
};

export async function findVendorUser(database: Db, vendorId: string) {
  const filter: Filter<UserDocument> = ObjectId.isValid(vendorId)
    ? { $or: [{ _id: new ObjectId(vendorId) }, { id: vendorId }] }
    : { id: vendorId };
  return database.collection<UserDocument>("user").findOne(filter);
}

export function hasActivePremiumPlan(user: UserDocument): boolean {
  if (user.subscriptionPlan !== "premium") return false;
  const rawExpiry = user.subscriptionExpiresAt;
  if (rawExpiry == null) return true;
  const expiry = rawExpiry instanceof Date ? rawExpiry : new Date(String(rawExpiry));
  return Number.isFinite(expiry.getTime()) && expiry.getTime() > Date.now();
}

export async function countActiveVendorServices(database: Db, vendorId: string): Promise<number> {
  return database.collection<ServiceDocument>("services").countDocuments({
    vendorId,
    isActive: true,
    status: { $in: ["pending", "approved"] },
  });
}
