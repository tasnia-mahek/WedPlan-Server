import { fromNodeHeaders } from "better-auth/node";
import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { auth, authMongoClient } from "../lib/auth.js";
import { env } from "../config/env.js";

export type UserRole = "vendor" | "customer" | "admin";

export type AuthenticatedUser = {
  id: string;
  role: UserRole;
  isBlocked: boolean;
  email: string;
  name: string;
  image: string | null;
  subscriptionPlan: "free" | "premium";
};

const jwks = createRemoteJWKSet(new URL(`${env.BETTER_AUTH_URL}/api/auth/jwks`));

function asUser(value: Record<string, unknown> | null | undefined): AuthenticatedUser | null {
  const id = typeof value?.id === "string"
    ? value.id
    : value?._id instanceof ObjectId
      ? value._id.toHexString()
      : null;
  if (!value || !id || typeof value.email !== "string" || typeof value.name !== "string") return null;
  if (value.role !== "vendor" && value.role !== "customer" && value.role !== "admin") return null;

  return {
    id,
    role: value.role,
    isBlocked: value.isBlocked === true,
    email: value.email,
    name: value.name,
    image: typeof value.image === "string" ? value.image : null,
    subscriptionPlan: value.subscriptionPlan === "premium" ? "premium" : "free",
  };
}

export async function requireAuth(request: Request, response: Response, next: NextFunction) {
  const authorization = request.header("authorization");
  const bearerMatch = authorization?.match(/^Bearer\s+(.+)$/i);

  try {
    let user: AuthenticatedUser | null = null;

    if (bearerMatch) {
      let subject: string;
      try {
        const verified = await jwtVerify(bearerMatch[1], jwks, {
          issuer: env.BETTER_AUTH_URL,
          audience: env.BETTER_AUTH_URL,
        });
        if (typeof verified.payload.sub !== "string") {
          response.status(401).json({ message: "Invalid or expired token" });
          return;
        }
        subject = verified.payload.sub;
      } catch {
        response.status(401).json({ message: "Invalid or expired token" });
        return;
      }

      const userFilter = ObjectId.isValid(subject)
        ? { $or: [{ _id: new ObjectId(subject) }, { id: subject }] }
        : { id: subject };
      const storedUser = await authMongoClient.db(env.MONGODB_DB_NAME).collection("user").findOne(userFilter);
      user = asUser(storedUser as Record<string, unknown> | null);
    } else {
      const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
      user = asUser(session?.user as unknown as Record<string, unknown> | undefined);
    }

    if (!user) {
      response.status(401).json({ message: "Authentication required" });
      return;
    }
    if (user.isBlocked) {
      response.status(403).json({ message: "Your account is blocked" });
      return;
    }

    request.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(...roles: UserRole[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!request.user) {
      response.status(401).json({ message: "Authentication required" });
      return;
    }
    if (!roles.includes(request.user.role)) {
      response.status(403).json({ message: "Forbidden" });
      return;
    }
    next();
  };
}