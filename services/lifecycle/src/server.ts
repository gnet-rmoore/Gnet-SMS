import "dotenv/config";
import app from "./app";
import { assertTokenSigningConfigured } from "./lib/tokenSigning";

const PORT = Number(process.env.PORT) || 3010;

// Fail fast: production must never start with forgeable admission tokens.
assertTokenSigningConfigured();

app.listen(PORT, () => {
  console.log(`[lifecycle] listening on :${PORT}`);
});
