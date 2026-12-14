import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { MongoClient } from "mongodb";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { jwt } from "better-auth/plugins";
import { env } from "../config/env.js";

export const authMongoClient = new MongoClient(env.MONGODB_URI);
const authDatabase = authMongoClient.db(env.MONGODB_DB_NAME);
const isSecureAuthUrl = new URL(env.BETTER_AUTH_URL).protocol === "https:";
const trustedOrigins = [...new Set([
  new URL(env.BETTER_AUTH_URL).origin,
  new URL(env.CLIENT_URL).origin,
])];

export const auth = betterAuth({
  database: mongodbAdapter(authDatabase, { client: authMongoClient }),
  baseURL: env.BETTER_AUTH_URL,
  secret: env.BETTER_AUTH_SECRET,
  trustedOrigins,
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
  },
  socialProviders: {
    google: {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    },
  },
  user: {
    additionalFields: {
      role: {
        type: ["vendor", "customer", "admin"],
        required: false,
        defaultValue: "customer",
        input: true,
      },
      isBlocked: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
      businessName: {
        type: "string",
        required: false,
        input: true,
      },
      subscriptionPlan: {
        type: ["free", "premium"],
        required: false,
        defaultValue: "free",
        input: false,
      },
      subscriptionExpiresAt: {
        type: "date",
        required: false,
        input: false,
      },
    },
  },
  advanced: {
    defaultCookieAttributes: {
      sameSite: isSecureAuthUrl ? "none" : "lax",
      secure: isSecureAuthUrl,
    },
  },
  hooks: {
    before: createAuthMiddleware(async (context) => {
      if (context.path !== "/sign-up/email") return;

      const body = context.body;
      if (!body || typeof body !== "object") return;

      const role = body.role;
      if (role === "admin") {
        throw new APIError("FORBIDDEN", { message: "Admin accounts cannot be created through public sign-up." });
      }
      if (role !== undefined && role !== "vendor" && role !== "customer") {
        throw new APIError("BAD_REQUEST", { message: "Role must be vendor or customer." });
      }

      const password = body.password;
      if (typeof password === "string" && (!/[A-Z]/.test(password) || !/[a-z]/.test(password))) {
        throw new APIError("BAD_REQUEST", { message: "Password must contain at least one uppercase and one lowercase letter." });
      }

      const { isBlocked: _isBlocked, subscriptionPlan: _subscriptionPlan, subscriptionExpiresAt: _subscriptionExpiresAt, ...safeBody } = body;
      return { context: { ...context, body: safeBody } };
    }),
  },
  plugins: [jwt()],
});