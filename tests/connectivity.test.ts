import assert from "node:assert/strict";
import { probeAppReachability } from "../src/lib/connectivity";

let requestedUrl = "";
let requestedInit: RequestInit | undefined;
const reachable = await probeAppReachability(async (input, init) => {
  requestedUrl = String(input);
  requestedInit = init;
  return new Response(null, { status: 503 });
});

assert.equal(reachable, true, "an HTTP response confirms server reachability");
assert.equal(requestedUrl, "/api/health");
assert.equal(requestedInit?.cache, "no-store");
assert.equal(requestedInit?.credentials, "same-origin");

const unreachable = await probeAppReachability(async () => {
  throw new TypeError("Failed to fetch");
});
assert.equal(unreachable, false, "a failed network probe is unreachable");

console.log("connectivity: ok");
