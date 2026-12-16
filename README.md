# Bechedaw — Server (Express.js)

Domain API workspace for Bechedaw.com. Stack: Express.js 5, TypeScript, MongoDB/Mongoose (wiring deferred to Phase 1).

**Status:** workspace setup only. No domain models, authentication, payments, or other business logic are implemented yet.

## Getting started

```bash
npm install
cp .env.example .env    # edit only for local development
npm run dev             # http://localhost:4000
```

## Scripts

| Script                                    | Purpose                                      |
| ----------------------------------------- | -------------------------------------------- |
| `npm run dev`                             | Start with `tsx watch`.                      |
| `npm run build`                           | Compile TypeScript into `dist/`.             |
| `npm start`                               | Run the compiled output.                     |
| `npm run typecheck`                       | Type check without emitting.                 |
| `npm run lint`                            | ESLint (flat config with typescript-eslint). |
| `npm run format` / `npm run format:check` | Prettier formatting.                         |

## Current endpoints (infrastructure only)

- `GET /health` — liveness.
- `GET /health/ready` — readiness placeholder (reports integrations as not connected/configured).

The versioned domain API root `/api/v1` described in `../docs/API_DESIGN.md` has no routes yet.

## Planned structure (per `../docs/ARCHITECTURE.md`)

```
src/
  config/        environment and future integration configuration
  routes/        HTTP route adapters
  controllers/   request/response translation (Phase 1+)
  services/      business rules (Phase 1+)
  repositories/  Mongoose query encapsulation (Phase 1+)
  models/        Mongoose schemas (Phase 1+)
  middleware/    auth, RBAC, validation, error handling (Phase 1+)
```

## Environment

See `.env.example`. Every value is a placeholder. Never commit `.env` or real keys.
