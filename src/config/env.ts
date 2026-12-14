import "dotenv/config";

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

const rawPort = process.env.PORT?.trim();
const port = rawPort ? Number(rawPort) : 5000;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be an integer between 1 and 65535");
}

export const env = {
  MONGODB_URI: required("MONGODB_URI"),
  MONGODB_DB_NAME: process.env.MONGODB_DB_NAME?.trim() || "wedplan",
  BETTER_AUTH_SECRET: required("BETTER_AUTH_SECRET"),
  BETTER_AUTH_URL: required("BETTER_AUTH_URL"),
  GOOGLE_CLIENT_ID: required("GOOGLE_CLIENT_ID"),
  GOOGLE_CLIENT_SECRET: required("GOOGLE_CLIENT_SECRET"),
  IMGBB_API_KEY: required("IMGBB_API_KEY"),
  ADMIN_EMAIL: required("ADMIN_EMAIL"),
  ADMIN_PASSWORD: required("ADMIN_PASSWORD"),
  CLIENT_URL: required("CLIENT_URL"),
  STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY?.trim() || "",
  STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET?.trim() || "",
  PORT: port,
};