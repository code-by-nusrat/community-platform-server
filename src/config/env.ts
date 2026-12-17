// import "dotenv/config";
// import { z } from "zod";

// /**
//  * Infrastructure-only environment parsing. No domain/business configuration
//  * is wired yet; see docs/PROJECT_PLAN.md Phase 1.
//  */
// const envSchema = z.object({
//   NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
//   PORT: z.coerce.number().int().positive().max(65535).default(4000),
//   CLIENT_ORIGIN: z.string().url().default("http://localhost:3000"),
//   API_BASE_PATH: z.string().startsWith("/").default("/api/v1"),
//   MONGODB_URI: z.string().min(1).optional(),
//   JWT_PUBLIC_KEY: z.string().optional(),
//   JWT_AUDIENCE: z.string().min(1).default("bechedaw-api"),
//   JWT_ISSUER: z.string().url().default("http://localhost:3000"),
// });

// export const env = envSchema.parse(process.env);
