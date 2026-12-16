import { Router } from "express";
import { env } from "../config/env";

export const healthRouter = Router();

healthRouter.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    environment: env.NODE_ENV,
    uptimeSeconds: Math.round(process.uptime()),
  });
});

healthRouter.get("/health/ready", (_req, res) => {
  // Database and integration checks are intentionally absent until Phase 1.
  res.status(200).json({
    status: "ok",
    services: {
      database: "not_connected",
      queue: "not_configured",
    },
  });
});
