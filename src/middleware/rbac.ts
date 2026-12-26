
import type { NextFunction, Request, Response } from "express";

import { isUserSuspended, type AuthUser } from "./auth.js";

/** Service-layer 403 signal so purchase rules are enforced even outside route middleware. */
export class ForbiddenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ForbiddenError";
  }
}

/**
 * Purchase permission:
 * - Admins cannot buy.
 * - Sellers must be approved.
 * - Suspended sellers cannot buy.
 */
export function requireBuyer(req: Request, res: Response, next: NextFunction) {
  const user = req.authUser;

  if (!user) {
    return res.status(401).json({
      error: { message: "Authentication required." },
    });
  }

  if (user.role === "admin") {
    return res.status(403).json({
      error: { message: "Administrators cannot purchase products." },
    });
  }

  if (isUserSuspended(user)) {
    return res.status(403).json({
      error: {
        message: `Your account is temporarily suspended until ${user.suspendedUntil}.`,
      },
    });
  }

  if (user.role === "seller" && user.sellerStatus !== "approved") {
    return res.status(403).json({
      error: { message: "Only approved sellers can purchase products." },
    });
  }

  return next();
}

export function requireRole(...roles: AuthUser["role"][]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.authUser;

    if (!user) {
      return res.status(401).json({
        error: { message: "Authentication required." },
      });
    }

    if (!roles.includes(user.role)) {
      return res.status(403).json({
        error: { message: "You do not have access to this resource." },
      });
    }

    if (
      user.role === "seller" &&
      roles.includes("seller") &&
      user.sellerStatus !== "approved"
    ) {
      return res.status(403).json({
        error: {
          message: "Your seller account is not approved.",
        },
      });
    }

    return next();
  };
}

export function requireApprovedSeller(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const user = req.authUser;

  if (!user) {
    return res.status(401).json({
      error: { message: "Authentication required." },
    });
  }

  if (user.role !== "seller" && user.role !== "admin") {
    return res.status(403).json({
      error: { message: "Seller access is required." },
    });
  }

  if (user.role === "seller" && user.sellerStatus !== "approved") {
    return res.status(403).json({
      error: {
        message:
          "Your seller account is pending admin approval. You cannot access seller features yet.",
      },
    });
  }

  return next();
}
