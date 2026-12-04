import { afterEach, describe, expect, it } from "vitest";
import app from "../server/src/app.js";
import { webhookStatus } from "../server/src/email.js";

describe("Resend customer request integration", () => {
  afterEach(() => {
    delete process.env.RESEND_WEBHOOK_SECRET;
    delete process.env.EMERGENZ_ALLOWED_FORM_ORIGINS;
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
