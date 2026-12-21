import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import helmet from "helmet";

import { aiRouter } from "./modules/ai/ai.route.js";
import { stripeWebhookHandler } from "./modules/payments/payments.controller.js";
import router from "./routes/index.js";

const app: Express = express();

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

export default app;
