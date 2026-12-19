import type { NextFunction, Request, Response } from "express";

import type { AuthUser } from "./auth.js";

export function requireRole(...roles: AuthUser["role"][]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      return res.status(401).json({ error: { message: "Authentication required." } });
    }
    if (!roles.includes(user.role)) {
      return res.status(403).json({ error: { message: "You do not have access to this resource." } });
    }
    return next();
  };
}

export function requireApprovedSeller(req: Request, res: Response, next: NextFunction) {
  const user = req.authUser;
  if (!user) {
    return res.status(401).json({ error: { message: "Authentication required." } });
  }
  if (user.role !== "seller" && user.role !== "admin") {
    return res.status(403).json({ error: { message: "Seller access is required." } });
  }
  if (user.role === "seller" && user.sellerStatus !== "approved") {
    return res.status(403).json({
      error: {
        message: "Your seller account is pending admin approval. You cannot access seller features yet.",
      },
    });
  }
  return next();
}
