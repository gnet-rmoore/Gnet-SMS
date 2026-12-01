# Academic Service Deployment Startup Fix Plan

## Goal

Fix the academic container startup failure in the latest deployment logs, verify that exam-paper authorization still works, and determine whether the accompanying edge DNS errors are a separate issue or a consequence of the academic service failing to become healthy.

## Findings

### Confirmed startup defect

The deployment log shows:

```text
Error: Cannot find module 'src/middleware/examAccess'
Require stack:
- /app/dist/server.cjs
```

`services/academic/src/routes/examPaperRoutes.ts` imported the middleware through the bare specifier `src/middleware/examAccess`. The academic build uses esbuild with `--bundle --packages=external`, while the runtime image copies `dist` and production dependencies, not the `src` tree. The bare specifier was therefore left as a runtime `require("src/middleware/examAccess")`, which cannot resolve in the container. The source middleware itself exists.

The working-tree fix changes this to the relative import `../middleware/examAccess`. A search of `services/` after that change found no other `src/...` bare imports.

### Related but not yet diagnosed

The same deployment log contains Caddy errors resolving `api-gateway` and `frontend-spa` through Docker DNS. These may be downstream of the academic service failing and its dependents not becoming healthy. The log alone does not establish that; confirm service health and DNS after fixing the academic startup before changing network or TLS configuration.

## Implementation Plan

### 1. Keep the import fix narrow

- Retain the relative import in `services/academic/src/routes/examPaperRoutes.ts`.
- Do not change middleware logic, route permissions, service ports, Docker networks, or Caddy's on-demand TLS authorization as part of this fix.
- Preserve the existing `requireExamCapability` and `requirePaperAuthor` route middleware behavior.

### 2. Add build-time regression protection

- Run the academic TypeScript check and production build in an environment with the locked dependencies installed:
  - `npm ci` in `services/academic`
  - `npm run lint`
  - `npm run build`
- Treat the deployment-equivalent Docker build as the authoritative image check because the Dockerfile itself runs `npm install`, generates Prisma, and builds the bundle:
  - `docker build -f services/academic/Dockerfile services/academic`
- Inspect the generated `services/academic/dist/server.cjs` and fail validation if it contains a runtime import for `src/middleware/examAccess` (or any unresolved `src/...` import).
- Add a focused regression check to the academic build/test pipeline so a future bare source alias cannot silently be externalized by esbuild.
- Keep the check specific to unresolved source aliases; do not reject legitimate external package imports.

### 3. Preserve exam authorization behavior

Run the existing root-level tests:

- `npm run test:exam-paper`
- `npm run test:exam-hardening`
- `npm run test:exam-author-scope`

Confirm that the relative import only changes module resolution and does not change role, capability, tenant, author, or paper-review enforcement.

### 4. Verify container startup and readiness

In nightly CI, build the academic image with the same Dockerfile and base Compose service definition. The production deployment workflow separately validates readiness with the production Compose configuration. Verify:

- The academic container stays running and reaches Docker `healthy`; note that its Docker healthcheck calls `/health/live` only and does not establish database readiness.
- `GET /health/live` returns success.
- `GET /health/ready` returns success, confirming its database query succeeds, before treating academic as ready for gateway smoke tests.
- Academic startup logs contain no `Cannot find module` error.
- The database entrypoint completes its Prisma schema step before the server starts.

Then verify the dependent chain:

1. The gateway liveness endpoint or auth route responds.
2. The frontend serves its HTTP entry point.
3. Gateway and HTTP smoke tests pass.

The nightly workflow should explicitly report the academic health state on failure rather than relying only on gateway liveness, and include relevant service logs when the dependent chain fails.

### Separate database-safety risk

The existing academic entrypoint runs `prisma db push --skip-generate --accept-data-loss` unless `DB_SYNC_STRATEGY=migrate` is set. This is not the cause of the missing-module failure, and changing schema-sync strategy is outside this fix. Track it separately: confirm the production schema strategy is intentional and assess a migration-based approach before changing it.

### 5. Diagnose edge DNS only after upstreams are healthy

If Caddy still reports Docker DNS failures after academic, gateway, and frontend health checks pass:

- Check that `edge`, `api-gateway`, `frontend-spa`, and `minio` are attached to the same Compose network.
- From the edge container, resolve each upstream service name and request its internal health endpoint.
- Check container restart counts and inspect the Compose network/service aliases.
- Consider changing the production `edge.depends_on` conditions to `service_healthy` only if a startup race is reproduced and all referenced services have valid health checks.
- Re-run the production Compose startup and confirm Caddy can reach its upstreams.

Do not weaken the TLS `ask` policy or permit certificates for IP addresses to mask upstream DNS failures.

### 6. Production acceptance

- Push the source fix (the plan document alone is ignored by the deploy workflow's Markdown path filter).
- Confirm the deployment uses the newly built academic image for that commit.
- Confirm academic database readiness in the deployment workflow, then confirm the gateway, frontend, and configured public HTTPS health check.
- Confirm the configured public HTTPS health check returns HTTP 200.
- Save the relevant build, startup, health, and edge DNS results with the deployment record.

## Current Status and Validation Limits

- The relative-import fix is present in the working tree.
- A bundle check is integrated into the academic build, and the Docker builder copies the check script.
- Nightly CI waits for academic Docker health plus liveness/readiness and frontend HTTP availability, and emits service logs on readiness failures.
- Production deployment gates rollout completion on the academic database readiness endpoint.
- `docker compose config -q` passed for the base Compose configuration with CI test secrets.
- The bundle-check script ran successfully against the existing local bundle, but that artifact predates this change; it is not evidence that the updated academic source has been rebuilt.
- Local TypeScript, bundle-build, and exam authorization tests could not run because project dependencies (`tsc`, `esbuild`, and `tsx`) are unavailable. A previous dependency restore failed with `ENOSPC`, and C: currently has no free space.
- The Docker image build and container startup could not run because the local Docker daemon is unavailable.
- The exact import target exists in the source tree, and the remaining `src/...` import search under `services/` returned no matches.
- CI must run the fresh image build, exam authorization tests, academic/gateway/frontend health checks, and public HTTPS health check before considering the deployment issue resolved.
- The edge DNS errors have not been independently reproduced or diagnosed; investigate them in the deployed Compose network only if they persist after upstream services are healthy.
