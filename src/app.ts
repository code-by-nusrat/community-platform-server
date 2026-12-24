
import cors from "cors";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from "express";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";

import { aiRouter } from "./modules/ai/ai.route.js";
import { stripeWebhookHandler } from "./modules/payments/payments.controller.js";
import router from "./routes/index.js";

// Load Helmet using Node.js require to avoid TypeScript
// default-import resolution issues.
const require = createRequire(import.meta.url);

type HelmetFactory = () => RequestHandler;

type HelmetModule =
  | HelmetFactory
  | { default: HelmetFactory };

const helmetModule = require("helmet") as HelmetModule;

const helmet: HelmetFactory =
  typeof helmetModule === "function"
    ? helmetModule
    : helmetModule.default;

// Initialize Express.
const app: Express = express();

// Request ID middleware.
app.use((req: Request, res: Response, next: NextFunction) => {
  const headerId = req.headers["x-request-id"];

  const requestId =
    typeof headerId === "string" && headerId.trim()
      ? headerId.trim().slice(0, 100)
      : randomUUID();

  (req as Request & { requestId?: string }).requestId =
    requestId;

  res.setHeader("X-Request-Id", requestId);

  next();
});

// Security middleware.
app.use(helmet());

// CORS configuration.
app.use(
  cors({
    origin:
      process.env.CLIENT_ORIGIN || "http://localhost:3000",
    credentials: true,
  }),
);

// Stripe webhook must receive the raw body for signature verification.
app.post(
  "/api/v1/payments/webhook",
  express.raw({ type: "application/json" }),
  stripeWebhookHandler,
);

// JSON body parser.
app.use(express.json({ limit: "6mb" }));

// Root endpoint.
app.get("/", (_req: Request, res: Response) => {
  res.json({
    name: "Bechedaw API",
    status: "ok",
  });
});

// Health check.
app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
  });
});

// AI endpoint.
app.use("/api/ai", aiRouter);

// Versioned API routes.
app.use("/api/v1", router);

// 404 handler.
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    error: {
      message: "Route not found.",
    },
  });
});

// Centralized error handler.
app.use(
  (
    err: unknown,
    req: Request,
    res: Response,
    _next: NextFunction,
  ) => {
    const requestId = (
      req as Request & { requestId?: string }
    ).requestId;

    console.error("[api-error]", {
      requestId,
      method: req.method,
      path: req.originalUrl,
      message:
        err instanceof Error
          ? err.message
          : "Unknown error",
    });

    if (res.headersSent) return;

    return res.status(500).json({
      error: {
        message:
          "An unexpected error occurred. Please try again.",
        requestId,
      },
    });
  },
);

export default app;
