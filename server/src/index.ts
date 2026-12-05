// Server entrypoint — starts the Hono API on the configured port.
// Default: http://localhost:3000

import { serve } from "@hono/node-server";
import app from "./app.js";
import { getDb } from "./db.js";
import { resendCredentialDiagnostics } from "./email.js";

if (process.env.EMERGENZ_AUTH_MODE && !['pilot', 'required'].includes(process.env.EMERGENZ_AUTH_MODE)) {
  throw new Error('EMERGENZ_AUTH_MODE must be pilot or required.');
}
const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "0.0.0.0";

// Warm the DB connection so errors surface at startup.
getDb();
console.log(`[resend] credential diagnostics ${JSON.stringify(resendCredentialDiagnostics())}`);

serve({ fetch: app.fetch, hostname, port }, (info) => {
  console.log(
    `[server] Hono API listening on http://localhost:${info.port} (bound to ${hostname})`,
  );
  console.log(`[server] Try: http://localhost:${port}/api/manifest`);
});
