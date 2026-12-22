import express from "express";
import helmet from "helmet";
import { mountEntitlementGate } from "./lib/entitlements";
import { LIFECYCLE_ENTITLEMENT_RULES } from "./lib/entitlementRules";
import admissionRoutes from "./routes/admissionRoutes";
import attendanceRoutes from "./routes/attendanceRoutes";
import prisma from "./lib/prisma";

const app = express();

// Required so req.ip reflects the client behind the gateway, not the gateway itself.
// An explicit hop count still wins; otherwise trust private proxy ranges, which
// stays correct whether the chain is gateway only or Caddy -> nginx -> gateway.
const trustProxyHops = process.env.TRUST_PROXY_HOPS;
if (trustProxyHops !== undefined && trustProxyHops.trim() !== "") {
  const hops = Number.parseInt(trustProxyHops, 10);
  app.set("trust proxy", Number.isFinite(hops) && hops >= 0 ? hops : 1);
} else {
  app.set("trust proxy", "loopback, linklocal, uniquelocal");
}

app.use(helmet());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
mountEntitlementGate(app, LIFECYCLE_ENTITLEMENT_RULES);

app.get("/health/live", (_req, res) => {
  res.status(200).json({ status: "live", service: "lifecycle" });
});

app.get("/health/ready", async (_req, res) => {
  try {
    await prisma.$queryRawUnsafe("SELECT 1;");
    res.status(200).json({ status: "ready", service: "lifecycle", db: "connected" });
  } catch (err: any) {
    res.status(503).json({ status: "not_ready", service: "lifecycle", db: "error", error: err.message });
  }
});

// Same path surface as the monolith — gateway routes here after Phase 3 cutover.
app.use(admissionRoutes);
app.use(attendanceRoutes);

app.all("/api/*", (req, res) => {
  res.status(404).json({ error: `API route ${req.method} ${req.url} not found` });
});

app.use((err: any, _req: any, res: any, _next: any) => {
  console.error("[lifecycle] express_error:", err);
  const status = Number(err?.status || err?.statusCode);
  // Body-parser errors are client errors, not internal failures.
  if (err?.type === "entity.too.large" || status === 413) {
    return res.status(413).json({ error: "Request body is too large" });
  }
  if (err?.type === "entity.parse.failed" || status === 400) {
    return res.status(400).json({ error: "Invalid request body" });
  }
  if (process.env.NODE_ENV === "production") {
    res.status(500).json({ error: "Internal Server Error" });
  } else {
    res.status(500).json({ error: "Internal Server Error", message: err.message });
  }
});

export default app;
