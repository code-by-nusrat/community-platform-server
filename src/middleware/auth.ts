import type { NextFunction, Request, Response } from "express";
import {
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
} from "jose";
import { ObjectId } from "mongodb";

import { db } from "../config/db.js";

export type AuthUser = {
  id: string;
  email: string;
  name?: string;
  role: "user" | "seller" | "admin";
  sellerStatus: "none" | "pending" | "approved" | "rejected" | "suspended";
};

type DbUserRecord = {
  _id?: ObjectId;
  id?: string;
  email?: string;
  name?: string;
  role?: string;
  sellerStatus?: string;
  isBanned?: boolean;
};

type RequestAuthCache = {
  token?: string;
  dbUser?: DbUserRecord | null;
  resolvedUser?: AuthUser | null;
  resolvedError?: "missing" | "banned" | "invalid";
};

declare module "express-serve-static-core" {
  interface Request {
    authUser?: AuthUser;
    authCache?: RequestAuthCache;
  }
}

const PRODUCTION_FRONTEND_ORIGIN =
  "https://community-marketplace-client.vercel.app";
const BACKEND_ORIGIN = "https://community-marketplace-roan.vercel.app";

function toOrigin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

// Better Auth and its JWKS are hosted by the Next.js frontend, never by Express.
// If BETTER_AUTH_URL is unset or points to the Express domain, jwtVerify would
// fetch JWKS from the wrong host and check the wrong issuer, causing every
// dashboard request to fail with "Invalid or expired authentication token."
const configuredAuthOrigin = toOrigin(process.env.BETTER_AUTH_URL);
const authBaseURL =
  configuredAuthOrigin && configuredAuthOrigin !== BACKEND_ORIGIN
    ? configuredAuthOrigin
    : process.env.NODE_ENV === "production" || process.env.VERCEL
      ? PRODUCTION_FRONTEND_ORIGIN
      : "http://localhost:3000";

const JWKS = createRemoteJWKSet(
  new URL("/api/auth/jwks", authBaseURL),
  // Pick up JWKS key rotation promptly without weakening signature verification.
  { cacheMaxAge: 60_000 },
);

const VALID_ROLES = ["user", "seller", "admin"] as const;
const VALID_SELLER_STATUSES = [
  "none",
  "pending",
  "approved",
  "rejected",
  "suspended",
] as const;

function parseClaims(payload: JWTPayload) {
  if (!payload.sub || typeof payload.email !== "string") {
    return null;
  }
  return {
    sub: payload.sub,
    email: payload.email,
    name: typeof payload.name === "string" ? payload.name : undefined,
  };
}

async function verifyTokenClaims(token: string) {
  const { payload } = await jwtVerify(token, JWKS, {
    issuer: authBaseURL,
    audience: process.env.JWT_AUDIENCE || process.env.API_JWT_AUDIENCE || "bechedaw-api",
    algorithms: ["EdDSA"],
  });

  return parseClaims(payload);
}

function userLookup(userId: string) {
  const or: Record<string, unknown>[] = [{ id: userId }];
  if (ObjectId.isValid(userId)) or.push({ _id: new ObjectId(userId) });
  return { $or: or };
}

async function getDbUser(userId: string): Promise<DbUserRecord | null> {
  return db.collection<DbUserRecord>("user").findOne(userLookup(userId) as never);
}

function toAuthUser(dbUser: DbUserRecord, claims: { sub: string; email: string; name?: string }): AuthUser | null {
  const role = VALID_ROLES.includes(dbUser.role as AuthUser["role"]) ? (dbUser.role as AuthUser["role"]) : "user";
  const sellerStatus = VALID_SELLER_STATUSES.includes(dbUser.sellerStatus as AuthUser["sellerStatus"])
    ? (dbUser.sellerStatus as AuthUser["sellerStatus"])
    : "none";
  const id = typeof dbUser.id === "string" && dbUser.id ? dbUser.id : dbUser._id?.toHexString() ?? claims.sub;
  const email = typeof dbUser.email === "string" && dbUser.email ? dbUser.email : claims.email;
  const name = typeof dbUser.name === "string" ? dbUser.name : claims.name;
  return { id, email, name, role, sellerStatus };
}

async function resolveRequestUser(req: Request, token: string): Promise<{ user: AuthUser | null; error?: "missing" | "banned" | "invalid" }> {
  const cache = req.authCache;
  if (cache?.token === token && cache.resolvedUser !== undefined) {
    return { user: cache.resolvedUser, error: cache.resolvedError };
  }

  const claims = await verifyTokenClaims(token);
  if (!claims) {
    req.authCache = { token, resolvedUser: null, resolvedError: "invalid" };
    return { user: null, error: "invalid" };
  }

  const dbUser = await getDbUser(claims.sub);
  if (!dbUser) {
    req.authCache = { token, dbUser: null, resolvedUser: null, resolvedError: "missing" };
    return { user: null, error: "missing" };
  }
  if (dbUser.isBanned === true) {
    req.authCache = { token, dbUser, resolvedUser: null, resolvedError: "banned" };
    return { user: null, error: "banned" };
  }

  const user = toAuthUser(dbUser, claims);
  req.authCache = { token, dbUser, resolvedUser: user };
  return { user };
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization;

  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({
      error: { message: "Authentication required." },
    });
  }

  try {
    const token = header.slice(7).trim();
    const result = await resolveRequestUser(req, token);

    if (!result.user) {
      if (result.error === "banned") {
        return res.status(403).json({ error: { message: "Your account has been suspended." } });
      }
      return res.status(401).json({
        error: { message: "Invalid or expired authentication token." },
      });
    }

    req.authUser = result.user;
    return next();
  } catch {
    // Do not leak JWT/internal verification details.
    return res.status(401).json({
      error: { message: "Invalid or expired authentication token." },
    });
  }
}

export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization;

  if (!header?.startsWith("Bearer ")) {
    return next();
  }

  try {
    const token = header.slice(7).trim();
    const result = await resolveRequestUser(req, token);
    if (result.user) {
      req.authUser = result.user;
    }
    // Banned/missing/invalid token -> continue anonymously for public endpoints.
  } catch {
    // Continue anonymously.
  }

  return next();
}