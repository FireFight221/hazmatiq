import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, it } from "vitest";

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../server");
const testDbPath = path.join(mkdtempSync(path.join(os.tmpdir(), "emergenz-resend-")), "test.db");
process.env.SQLITE_PATH = testDbPath;
execFileSync(process.execPath, ["--import", "tsx", "src/init-sqlite.ts"], { cwd: serverRoot, env: process.env, stdio: "pipe" });
const { default: app } = await import("../server/src/app.js");
const { resendConfiguration, requestFingerprint, webhookStatus } = await import("../server/src/email.js");

describe("Resend customer request integration", () => {
  afterEach(() => {
    delete process.env.RESEND_WEBHOOK_SECRET;
    delete process.env.RESEND_API_KEY;
    delete process.env.RESEND_INTERNAL_NOTIFICATION_TO;
    delete process.env.RESEND_SUPPORT_ADDRESS;
    delete process.env.RESEND_DEMO_ADDRESS;
    delete process.env.EMERGENZ_ALLOWED_FORM_ORIGINS;
  });

  afterAll(() => {
    delete process.env.SQLITE_PATH;
  });

  it("rejects incomplete customer requests before touching email delivery", async () => {
    const response = await app.request("/api/customer-requests", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ requestType: "demo", name: "A", email: "not-an-email", organization: "" }),
    });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: expect.any(String) });
  });

  it("allows only explicitly configured marketing origins", async () => {
    process.env.EMERGENZ_ALLOWED_FORM_ORIGINS = "https://getemergenz.com";
    const response = await app.request("/api/customer-requests", {
      method: "POST",
      headers: { "content-type": "application/json", Origin: "https://malicious.example" },
      body: JSON.stringify({ requestType: "demo", name: "Responder", email: "responder@example.gov", organization: "Example Fire" }),
    });
    expect(response.status).toBe(403);
  });

  it("supports the marketing site's cross-origin JSON preflight", async () => {
    process.env.EMERGENZ_ALLOWED_FORM_ORIGINS = "https://getemergenz.com";
    const response = await app.request("/api/customer-requests", {
      method: "OPTIONS",
      headers: {
        Origin: "https://getemergenz.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,idempotency-key",
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("https://getemergenz.com");
    expect(response.headers.get("access-control-allow-methods")).toContain("POST");
    expect(response.headers.get("access-control-allow-headers")).toContain("Content-Type");
  });

  it("records a request once and returns the saved request on an idempotent retry", async () => {
    process.env.EMERGENZ_ALLOWED_FORM_ORIGINS = "https://getemergenz.com";
    const body = {
      requestType: "trial",
      name: "Trial Responder",
      email: `trial-${Date.now()}@example.gov`,
      organization: "Example Fire Department",
      message: "Evaluate guided response.",
      source: "marketing-trial",
      website: "",
    };
    const idempotencyKey = `test-trial-${Date.now()}`;
    const headers = {
      "content-type": "application/json",
      Origin: "https://getemergenz.com",
      "Idempotency-Key": idempotencyKey,
    };
    const first = await app.request("/api/customer-requests", { method: "POST", headers, body: JSON.stringify(body) });
    expect(first.status).toBe(503);
    const firstBody = await first.json() as { requestId: string };
    expect(firstBody.requestId).toMatch(/^[0-9a-f-]{36}$/);

    const retry = await app.request("/api/customer-requests", { method: "POST", headers, body: JSON.stringify(body) });
    expect(retry.status).toBe(200);
    await expect(retry.json()).resolves.toMatchObject({ accepted: true, duplicate: true, requestId: firstBody.requestId });
  });

  it("keeps production recipient configuration observable without exposing secrets", () => {
    process.env.RESEND_API_KEY = "re_sending_only_test_key";
    process.env.RESEND_INTERNAL_NOTIFICATION_TO = "getemergenz@gmail.com";
    process.env.RESEND_SUPPORT_ADDRESS = "getemergenz@gmail.com";
    process.env.RESEND_DEMO_ADDRESS = "getemergenz@gmail.com";
    const configuration = resendConfiguration();
    expect(configuration).toMatchObject({
      configured: true,
      hasApiKey: true,
      hasInternalRecipient: true,
      hasSupportRecipient: true,
      hasDemoRecipient: true,
      internal: "getemergenz@gmail.com",
      support: "getemergenz@gmail.com",
      demo: "getemergenz@gmail.com",
    });
    expect(JSON.stringify(configuration)).not.toContain("re_sending_only_test_key");
  });

  it("uses the same deterministic fingerprint when a browser cannot supply an idempotency key", () => {
    const request = { requestType: "support" as const, email: "captain@example.gov", organization: "Example Fire", message: "Help" };
    expect(requestFingerprint(request)).toBe(requestFingerprint({ ...request }));
    expect(requestFingerprint(request)).not.toBe(requestFingerprint({ ...request, message: "Different help" }));
  });

  it("rejects unsigned Resend webhook requests", async () => {
    process.env.RESEND_WEBHOOK_SECRET = "whsec_test";
    const response = await app.request("/api/webhooks/resend", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "svix-id": "msg_test",
        "svix-timestamp": "1700000000",
        "svix-signature": "v1,invalid",
      },
      body: JSON.stringify({ type: "email.delivered", data: { email_id: "email_test" } }),
    });
    expect(response.status).toBe(400);
  });

  it("maps Resend delivery failures into durable failure status", () => {
    expect(webhookStatus("email.delivered")).toBe("delivered");
    expect(webhookStatus("email.delivery_delayed")).toBe("delayed");
    for (const eventType of ["email.bounced", "email.complained", "email.failed", "email.suppressed"]) {
      expect(webhookStatus(eventType)).toBe("failed");
    }
  });
});
