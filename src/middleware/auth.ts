import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";

export type AuthUser = {
  id: string;
  email: string;
  name?: string;
  role: "user" | "seller" | "admin";
  sellerStatus: "none" | "pending" | "approved" | "rejected" | "suspended";
};

declare module "express-serve-static-core" {
  interface Request {
    authUser?: AuthUser;
  }
}

type JwtPayload = {
  sub?: string;
  email?: string;
  name?: string;
  role?: AuthUser["role"];
  sellerStatus?: AuthUser["sellerStatus"];
};

function getJwtSecret() {
  return process.env.JWT_SECRET || process.env.BETTER_AUTH_SECRET;
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: { message: "Authentication required." } });
  }

  const token = header.slice("Bearer ".length).trim();
  const secret = getJwtSecret();
  if (!secret) {
    return res.status(500).json({ error: { message: "Server auth is not configured." } });
  }

  try {
    const payload = jwt.verify(token, secret, {
      audience: process.env.JWT_AUDIENCE || "bechedaw-api",
      issuer: process.env.JWT_ISSUER || process.env.BETTER_AUTH_URL || "http://localhost:3000",
    }) as JwtPayload;

    if (!payload.sub || !payload.email) {
      return res.status(401).json({ error: { message: "Invalid authentication token." } });
    }

    req.authUser = {
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role ?? "user",
      sellerStatus: payload.sellerStatus ?? "none",
    };

    return next();
  } catch {
    return res.status(401).json({ error: { message: "Invalid or expired authentication token." } });
  }
}
