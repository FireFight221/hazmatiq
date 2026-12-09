import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { Resend } from "resend";
import { getDb } from "./db.js";
import * as schema from "./schema.js";

export type CustomerRequestType = "demo" | "trial" | "support";

export interface CustomerRequestInput {
  id: string;
  requestType: CustomerRequestType;
  name: string;
  email: string;
  organization: string;
  phone: string;
  message: string;
  source: string;
}

const DEFAULT_FROM = "EMERGENZ <hello@getemergenz.com>";
const DEFAULT_SUPPORT = "getemergenz@gmail.com";
const DEFAULT_DEMO = "getemergenz@gmail.com";
const DEFAULT_APP_URL = "https://app.getemergenz.com";
const DEFAULT_SITE_URL = "https://getemergenz.com";
const DEFAULT_DEMO_TEMPLATE = "emergenz-demo-confirmation";
const DEFAULT_TRIAL_TEMPLATE = "emergenz-trial-confirmation";
const DEFAULT_SUPPORT_TEMPLATE = "emergenz-support-confirmation";
const DEFAULT_INTERNAL_TEMPLATE = "emergenz-internal-notification";

function setting(name: string, fallback = "") {
  return process.env[name]?.trim() || fallback;
}

function config() {
  return {
    apiKey: setting("RESEND_API_KEY"),
    from: setting("RESEND_FROM", DEFAULT_FROM),
    support: setting("RESEND_SUPPORT_ADDRESS", DEFAULT_SUPPORT),
    demo: setting("RESEND_DEMO_ADDRESS", DEFAULT_DEMO),
    internal: setting("RESEND_INTERNAL_NOTIFICATION_TO", DEFAULT_DEMO),
    appUrl: setting("EMERGENZ_APP_URL", DEFAULT_APP_URL),
    siteUrl: setting("EMERGENZ_SITE_URL", DEFAULT_SITE_URL),
    logoUrl: setting("EMERGENZ_EMAIL_LOGO_URL", `${setting("EMERGENZ_APP_URL", DEFAULT_APP_URL)}/assets/emergenz-logo-transparent.png`),
    demoTemplate: setting("RESEND_TEMPLATE_DEMO_CONFIRMATION", DEFAULT_DEMO_TEMPLATE),
    trialTemplate: setting("RESEND_TEMPLATE_TRIAL_CONFIRMATION", DEFAULT_TRIAL_TEMPLATE),
    supportTemplate: setting("RESEND_TEMPLATE_SUPPORT_CONFIRMATION", DEFAULT_SUPPORT_TEMPLATE),
    internalTemplate: setting("RESEND_TEMPLATE_INTERNAL_NOTIFICATION", DEFAULT_INTERNAL_TEMPLATE),
  };
}

export function resendConfiguration() {
  const values = config();
  return {
    configured: Boolean(values.apiKey && values.internal && values.support),
    hasApiKey: Boolean(values.apiKey),
    hasInternalRecipient: Boolean(values.internal),
    hasSupportRecipient: Boolean(values.support),
    hasDemoRecipient: Boolean(values.demo),
    from: values.from,
    internal: values.internal,
    support: values.support,
    demo: values.demo,
    appUrl: values.appUrl,
    siteUrl: values.siteUrl,
    templateIds: {
      demoConfirmation: Boolean(values.demoTemplate),
      trialConfirmation: Boolean(values.trialTemplate),
      supportConfirmation: Boolean(values.supportTemplate),
      internalNotification: Boolean(values.internalTemplate),
    },
  };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[character] || character);
}

function text(value: string) {
  return value.trim() || "Not provided";
}

function shell(title: string, content: string, logoUrl: string, siteUrl: string, supportAddress: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escapeHtml(title)}</title></head><body style="margin:0;background:#eef2f5;color:#102c40;font-family:Arial,Helvetica,sans-serif"><div style="padding:28px 12px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:620px;margin:0 auto;background:#fff;border:1px solid #d5e0e7;border-radius:12px;overflow:hidden"><tr><td style="padding:24px 28px;background:#102c40"><a href="${escapeHtml(siteUrl)}"><img src="${escapeHtml(logoUrl)}" alt="EMERGENZ" width="190" style="display:block;max-width:100%;height:auto;border:0"></a></td></tr><tr><td style="padding:32px 28px">${content}</td></tr><tr><td style="padding:20px 28px;background:#f5f7f9;color:#506579;font-size:12px;line-height:1.6">EMERGENZ · Emergency response intelligence<br><a href="mailto:${escapeHtml(supportAddress)}" style="color:#0d628d">${escapeHtml(supportAddress)}</a> · <a href="${escapeHtml(siteUrl)}" style="color:#0d628d">${escapeHtml(siteUrl.replace(/^https?:\/\//, ""))}</a></td></tr></table></div></body></html>`;
}

function requestVariables(request: CustomerRequestInput, values: ReturnType<typeof config>) {
  return {
    // Resend templates use triple-brace variables. Escape request-controlled
    // values before passing them so a customer cannot inject markup into the
    // internal notification template.
    NAME: escapeHtml(request.name),
    REQUESTER_EMAIL: escapeHtml(request.email),
    ORGANIZATION: escapeHtml(request.organization),
    PHONE: escapeHtml(request.phone || "Not provided"),
    MESSAGE: escapeHtml(request.message || "Not provided"),
    REQUEST_TYPE: escapeHtml(request.requestType === "demo" ? "Demo request" : request.requestType === "trial" ? "Free-trial request" : "Support inquiry"),
    APP_URL: escapeHtml(values.appUrl),
    SITE_URL: escapeHtml(values.siteUrl),
    SUPPORT_EMAIL: escapeHtml(values.support),
  };
}

function customerEmail(request: CustomerRequestInput, values: ReturnType<typeof config>) {
  const requestLabel = request.requestType === "demo" ? "demo request" : request.requestType === "trial" ? "free-trial request" : "support inquiry";
  const title = `We received your ${requestLabel}`;
  const content = `<p style="margin:0 0 18px;font-size:18px;font-weight:700">Thanks, ${escapeHtml(request.name)}.</p><p style="margin:0 0 18px;line-height:1.7">Your ${requestLabel} is with the EMERGENZ team. We will review the details and follow up from <a href="mailto:${values.support}" style="color:#0d628d">${values.support}</a>.</p><p style="margin:0 0 24px;line-height:1.7">While you wait, learn more about the platform and field-ready response workflows.</p><a href="${escapeHtml(values.siteUrl)}" style="display:inline-block;padding:13px 18px;background:#d7a62a;color:#102c40;text-decoration:none;border-radius:6px;font-weight:700">Visit EMERGENZ</a>`;
  return {
    subject: `EMERGENZ — ${requestLabel} received`,
    html: shell(title, content, values.logoUrl, values.siteUrl, values.support),
    text: `Thanks, ${request.name}.\n\nYour ${requestLabel} is with the EMERGENZ team. We will follow up from ${values.support}.\n\nVisit EMERGENZ: ${values.siteUrl}`,
  };
}

function internalEmail(request: CustomerRequestInput, values: ReturnType<typeof config>) {
  const requestLabel = request.requestType === "demo" ? "demo" : request.requestType === "trial" ? "free-trial" : "support";
  const title = `New ${requestLabel} request`;
  const content = `<p style="margin:0 0 20px;font-size:20px;font-weight:700">New ${requestLabel} request</p><table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;font-size:14px;line-height:1.7"><tr><td style="padding:7px 0;color:#506579;width:34%">Name</td><td style="padding:7px 0;font-weight:700">${escapeHtml(request.name)}</td></tr><tr><td style="padding:7px 0;color:#506579">Email</td><td style="padding:7px 0"><a href="mailto:${escapeHtml(request.email)}" style="color:#0d628d">${escapeHtml(request.email)}</a></td></tr><tr><td style="padding:7px 0;color:#506579">Organization</td><td style="padding:7px 0">${escapeHtml(request.organization)}</td></tr><tr><td style="padding:7px 0;color:#506579">Phone</td><td style="padding:7px 0">${escapeHtml(text(request.phone))}</td></tr><tr><td style="padding:7px 0;color:#506579;vertical-align:top">Message</td><td style="padding:7px 0;white-space:pre-wrap">${escapeHtml(text(request.message))}</td></tr></table><p style="margin:24px 0 0;color:#506579;font-size:12px">Request ID: ${escapeHtml(request.id)}</p>`;
  return {
    subject: `New EMERGENZ ${request.requestType} request — ${request.organization}`,
    html: shell(title, content, values.logoUrl, values.siteUrl, values.support),
    text: `New EMERGENZ ${request.requestType} request\n\nName: ${request.name}\nEmail: ${request.email}\nOrganization: ${request.organization}\nPhone: ${text(request.phone)}\nMessage: ${text(request.message)}\n\nRequest ID: ${request.id}`,
  };
}

type Delivery = "customer_confirmation" | "internal_notification";

function templateFor(request: CustomerRequestInput, delivery: Delivery, values: ReturnType<typeof config>) {
  if (delivery === "internal_notification") return values.internalTemplate;
  if (request.requestType === "demo") return values.demoTemplate;
  if (request.requestType === "trial") return values.trialTemplate;
  return values.supportTemplate;
}

function recipientFor(request: CustomerRequestInput, delivery: Delivery, values: ReturnType<typeof config>) {
  return delivery === "internal_notification" ? [request.requestType === "support" ? values.support : values.internal] : [request.email];
}

function idempotencyKey(requestId: string, delivery: Delivery) {
  return `customer-request/${requestId}/${delivery}`;
}

function safeError(error: unknown) {
  const record = typeof error === "object" && error !== null ? error as Record<string, unknown> : {};
  const statusCode = Number(record.statusCode);
  const code = typeof record.name === "string" ? record.name : typeof record.code === "string" ? record.code : "";
  const message = error instanceof Error ? error.message : typeof record.message === "string" ? record.message : String(error);
  const details = [
    Number.isFinite(statusCode) && statusCode > 0 ? `status=${statusCode}` : "",
    code ? `code=${code}` : "",
    message,
  ].filter(Boolean).join(" ");
  return details.replace(/re_[A-Za-z0-9_-]+/g, "[redacted]").slice(0, 500);
}

function templateClientError(error: unknown) {
  const status = typeof error === "object" && error !== null && "statusCode" in error
    ? Number((error as { statusCode?: unknown }).statusCode)
    : null;
  return status !== null && status >= 400 && status < 500;
}

function retryable(error: unknown) {
  const status = typeof error === "object" && error !== null && "statusCode" in error
    ? Number((error as { statusCode?: unknown }).statusCode)
    : null;
  return status === null || status === 429 || status >= 500;
}

async function wait(milliseconds: number) {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function sendTracked(request: CustomerRequestInput, delivery: Delivery) {
  const values = config();
  if (!values.apiKey || !values.internal) throw new Error("Resend is not configured");
  const db = getDb();
  const key = idempotencyKey(request.id, delivery);
  const existing = db.select().from(schema.emailDeliveries).where(eq(schema.emailDeliveries.idempotencyKey, key)).get();
  if (existing?.status === "sent") return existing.resendId || "already-sent";
  if (!existing) {
    db.insert(schema.emailDeliveries).values({ requestId: request.id, emailType: delivery, idempotencyKey: key }).onConflictDoNothing().run();
  }
  const templateId = templateFor(request, delivery, values);
  const message = delivery === "internal_notification" ? internalEmail(request, values) : customerEmail(request, values);
  const variables = requestVariables(request, values);
  const resend = new Resend(values.apiKey);
  let lastError: unknown = new Error("Email delivery failed");
  let useTemplate = Boolean(templateId);
  let apiIdempotencyKey = key;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    db.update(schema.emailDeliveries).set({ attempts: attempt, status: "sending", updatedAt: sql`datetime('now')` }).where(eq(schema.emailDeliveries.idempotencyKey, key)).run();
    try {
      const result = await resend.emails.send({
        from: values.from,
        to: recipientFor(request, delivery, values),
        replyTo: delivery === "internal_notification" ? request.email : values.support,
        subject: message.subject,
        ...(useTemplate
          ? { template: { id: templateId, variables } }
          : { html: message.html, text: message.text }),
      }, { idempotencyKey: apiIdempotencyKey });
      if (result.error) throw result.error;
      const resendId = result.data?.id || "accepted";
      db.update(schema.emailDeliveries).set({ status: "sent", resendId, error: null, updatedAt: sql`datetime('now')` }).where(eq(schema.emailDeliveries.idempotencyKey, key)).run();
      return resendId;
    } catch (error) {
      lastError = error;
      if (useTemplate && templateClientError(error)) {
        // A template can be deleted, unpublished, or have an incompatible
        // variable contract without affecting the branded inline fallback.
        // Retry the same request with the fallback body using a fresh key so a
        // failed template request cannot poison the fallback attempt.
        useTemplate = false;
        apiIdempotencyKey = `${key}/html`;
        attempt = 0;
        continue;
      }
      if (!retryable(error) || attempt === 3) break;
      await wait(250 * 2 ** (attempt - 1));
    }
  }
  console.error(`[email] ${delivery} failed: ${safeError(lastError)}`);
  db.update(schema.emailDeliveries).set({ status: "failed", error: safeError(lastError), updatedAt: sql`datetime('now')` }).where(eq(schema.emailDeliveries.idempotencyKey, key)).run();
  throw lastError;
}

export async function sendCustomerRequestEmails(request: CustomerRequestInput) {
  const values = config();
  if (!values.apiKey || !values.internal) return { configured: false, customer: null, internal: null, errors: [] as string[] };
  const [customer, internal] = await Promise.allSettled([
    sendTracked(request, "customer_confirmation"),
    sendTracked(request, "internal_notification"),
  ]);
  const errors = [customer, internal].flatMap((result) => result.status === "rejected" ? [safeError(result.reason)] : []);
  return {
    configured: true,
    customer: customer.status === "fulfilled" ? customer.value : null,
    internal: internal.status === "fulfilled" ? internal.value : null,
    errors,
  };
}

function secureAccountEmail(title: string, content: string, values: ReturnType<typeof config>) {
  return shell(title, content, values.logoUrl, values.siteUrl, values.support);
}

export async function sendOwnerActivationEmail(email: string, displayName: string, token: string) {
  const values = config();
  if (!values.apiKey) throw new Error("Resend is not configured");
  const activationUrl = `${values.appUrl.replace(/\/$/, "")}/activate?token=${encodeURIComponent(token)}`;
  const greeting = escapeHtml(displayName || "Platform Owner");
  const subject = "EMERGENZ — establish your Platform Owner account";
  const html = secureAccountEmail(subject, `<p style="margin:0 0 18px;font-size:18px;font-weight:700">Welcome to EMERGENZ, ${greeting}.</p><p style="margin:0 0 18px;line-height:1.7">Use the secure link below to activate your permanent Platform Owner account and privately establish your 10-digit administrator access code. The link expires in 30 minutes and can be used once.</p><p style="margin:0 0 24px"><a href="${escapeHtml(activationUrl)}" style="display:inline-block;padding:13px 18px;background:#d7a62a;color:#102c40;text-decoration:none;border-radius:6px;font-weight:700">Activate Administrator Account</a></p><p style="margin:0;color:#506579;font-size:12px;line-height:1.6">If you did not request this, do not use the link and contact ${escapeHtml(values.support)}. EMERGENZ will never ask you to send an access code by email.</p>`, values);
  const result = await new Resend(values.apiKey).emails.send({ from: values.from, to: [email], replyTo: values.support, subject, html, text: `Welcome to EMERGENZ, ${displayName || "Platform Owner"}.\n\nActivate your permanent administrator account using this one-time link (expires in 30 minutes):\n${activationUrl}\n\nEMERGENZ will never ask you to send an access code by email.` }, { idempotencyKey: `owner-activation/${createHash("sha256").update(token).digest("hex")}` });
  if (result.error) throw result.error;
  return result.data?.id || "accepted";
}

export async function sendOwnerAccessCodeRecoveryEmail(email: string, displayName: string, token: string) {
  const values = config();
  if (!values.apiKey) throw new Error("Resend is not configured");
  const recoveryUrl = `${values.appUrl.replace(/\/$/, "")}/recover-admin-code?token=${encodeURIComponent(token)}`;
  const subject = "EMERGENZ — recover administrator access code";
  const html = secureAccountEmail(subject, `<p style="margin:0 0 18px;font-size:18px;font-weight:700">Recover administrator access, ${escapeHtml(displayName || "Platform Owner")}.</p><p style="margin:0 0 18px;line-height:1.7">Use this one-time link to establish a new 10-digit administrator access code. It expires in 30 minutes and invalidates prior sessions.</p><p style="margin:0 0 24px"><a href="${escapeHtml(recoveryUrl)}" style="display:inline-block;padding:13px 18px;background:#d7a62a;color:#102c40;text-decoration:none;border-radius:6px;font-weight:700">Recover Access Code</a></p><p style="margin:0;color:#506579;font-size:12px;line-height:1.6">If you did not request this, ignore the message. EMERGENZ will never ask you to send an access code by email.</p>`, values);
  const result = await new Resend(values.apiKey).emails.send({ from: values.from, to: [email], replyTo: values.support, subject, html, text: `Recover your EMERGENZ administrator access code using this one-time link (expires in 30 minutes):\n${recoveryUrl}` }, { idempotencyKey: `owner-access-code-recovery/${createHash("sha256").update(token).digest("hex")}` });
  if (result.error) throw result.error;
  return result.data?.id || "accepted";
}

export async function sendPasswordRecoveryEmail(email: string, displayName: string, token: string) {
  const values = config();
  if (!values.apiKey) throw new Error("Resend is not configured");
  const resetUrl = `${values.appUrl.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(token)}`;
  const subject = "EMERGENZ — reset your password";
  const html = secureAccountEmail(subject, `<p style="margin:0 0 18px;font-size:18px;font-weight:700">Reset your EMERGENZ password, ${escapeHtml(displayName || "responder")}.</p><p style="margin:0 0 18px;line-height:1.7">Use this one-time link to establish a new password. It expires in 30 minutes.</p><p style="margin:0 0 24px"><a href="${escapeHtml(resetUrl)}" style="display:inline-block;padding:13px 18px;background:#d7a62a;color:#102c40;text-decoration:none;border-radius:6px;font-weight:700">Reset Password</a></p><p style="margin:0;color:#506579;font-size:12px;line-height:1.6">If you did not request this, ignore this message. EMERGENZ will never ask you to send a password by email.</p>`, values);
  const result = await new Resend(values.apiKey).emails.send({ from: values.from, to: [email], replyTo: values.support, subject, html, text: `Reset your EMERGENZ password using this one-time link (expires in 30 minutes):\n${resetUrl}` }, { idempotencyKey: `password-recovery/${createHash("sha256").update(token).digest("hex")}` });
  if (result.error) throw result.error;
  return result.data?.id || "accepted";
}

export async function sendOwnerMfaCode(email: string, displayName: string, code: string) {
  const values = config();
  if (!values.apiKey) throw new Error("Resend is not configured");
  const subject = "EMERGENZ — Platform Owner verification code";
  const html = secureAccountEmail(subject, `<p style="margin:0 0 18px;font-size:18px;font-weight:700">Verify administrative access, ${escapeHtml(displayName || "Platform Owner")}.</p><p style="margin:0 0 18px;line-height:1.7">Your one-time EMERGENZ Platform Owner verification code is:</p><p style="margin:0 0 24px;font-size:28px;letter-spacing:7px;font-weight:800;color:#102c40">${escapeHtml(code)}</p><p style="margin:0;color:#506579;font-size:12px;line-height:1.6">The code expires in 10 minutes. If you did not request this, contact ${escapeHtml(values.support)}.</p>`, values);
  const result = await new Resend(values.apiKey).emails.send({ from: values.from, to: [email], replyTo: values.support, subject, html, text: `Your EMERGENZ Platform Owner verification code is ${code}. It expires in 10 minutes.` }, { idempotencyKey: `owner-mfa/${createHash("sha256").update(`${email}:${code}`).digest("hex")}` });
  if (result.error) throw result.error;
  return result.data?.id || "accepted";
}

export function requestFingerprint(request: Pick<CustomerRequestInput, "requestType" | "email" | "organization" | "message">) {
  return createHash("sha256").update(`${request.requestType}|${request.email}|${request.organization}|${request.message}`).digest("hex");
}

export function webhookStatus(eventType: string) {
  if (eventType === "email.delivered") return "delivered";
  if (eventType === "email.bounced" || eventType === "email.complained" || eventType === "email.failed" || eventType === "email.suppressed") return "failed";
  if (eventType === "email.delivery_delayed") return "delayed";
  return null;
}
