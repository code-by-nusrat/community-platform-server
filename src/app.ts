import cors from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { randomUUID } from "node:crypto";

import { aiRouter } from "./modules/ai/ai.route.js";
import { stripeWebhookHandler } from "./modules/payments/payments.controller.js";
import router from "./routes/index.js";

const app: Express = express();

app.use((req: Request, res: Response, next: NextFunction) => {
  const headerId = req.headers["x-request-id"];
  const requestId = typeof headerId === "string" && headerId.trim() ? headerId.trim().slice(0, 100) : randomUUID();
  (req as Request & { requestId?: string }).requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
});

app.use(helmet());
app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN || "http://localhost:3000",
    credentials: true,
  }),
);

// Stripe webhook signature verification requires the raw request body.
app.post("/api/v1/payments/webhook", express.raw({ type: "application/json" }), stripeWebhookHandler);

app.use(express.json({ limit: "6mb" }));

app.get("/", (_req: Request, res: Response) => {
  res.json({ name: "Bechedaw API", status: "ok" });
});

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok" });
});

// Explicit endpoint required by the assignment spec; the same router is also
// versioned at /api/v1/ai/chat for the client's shared API helper.
app.use("/api/ai", aiRouter);

app.use("/api/v1", router);

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: { message: "Route not found." } });
});

// Centralized fallback error handler (sanitized response, detailed server log).
app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
  const requestId = (req as Request & { requestId?: string }).requestId;
  console.error("[api-error]", { requestId, method: req.method, path: req.originalUrl, message: err instanceof Error ? err.message : "Unknown error" });
  if (res.headersSent) return;
  return res.status(500).json({ error: { message: "An unexpected error occurred. Please try again.", requestId } });
});

export default app;
