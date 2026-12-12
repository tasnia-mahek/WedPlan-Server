import mongoose from "mongoose";
import { env } from "./config/env.js";
import { authMongoClient } from "./lib/auth.js";
import { ensureBusinessIndexes } from "./lib/database.js";
import app from "./app.js";

async function startServer() {
  const databaseName = env.MONGODB_DB_NAME.trim();
  if (!databaseName || databaseName.toLowerCase() === "test") {
    console.error("[startup] Refusing to start: MONGODB_DB_NAME must be set to a non-test database.");
    process.exitCode = 1;
    return;
  }

  await Promise.all([
    mongoose.connect(env.MONGODB_URI),
    authMongoClient.connect(),
  ]);

  console.log(`[startup] Mongo connected, database: ${databaseName}`);
  await ensureBusinessIndexes();

  app.listen(env.PORT, () => {
    console.log(`WedPlan server listening on port ${env.PORT}`);
  });
}

startServer().catch((error: unknown) => {
  console.error("Failed to start WedPlan server:", error);
  process.exitCode = 1;
});