import { env } from "../config/env.js";
import { authMongoClient } from "./auth.js";

export async function ensureBusinessIndexes() {
  const database = authMongoClient.db(env.MONGODB_DB_NAME);

  await Promise.all([
    database.collection("services").createIndex({ vendorId: 1 }),
    database.collection("services").createIndex({ status: 1, isActive: 1 }),
    database.collection("bookings").createIndex({ vendorId: 1 }),
    database.collection("bookings").createIndex({ serviceId: 1 }),
    database.collection("transactions").createIndex({ stripeSessionId: 1 }, { unique: true, sparse: true }),
  ]);
}
