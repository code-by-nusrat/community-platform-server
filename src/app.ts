import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import { env } from "./config/env";
import { healthRouter } from "./routes/health.routes";

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_ORIGIN,
      methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use(healthRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: "NOT_FOUND", message: "Route not found." },
    });
  });

  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    // Structured logging and request IDs are added in Phase 1.
    console.error(err);
    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Unexpected error." },
    });
  };
  app.use(errorHandler);

  return app;
}
