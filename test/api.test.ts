import { describe, expect, it } from "vitest";
import app from "../src/index";

const IBAN = "CH93 0076 2011 6238 5295 7";
const QR_IBAN = "CH44 3199 9123 0008 8901 2";
const QR_REF = "21 00000 00003 13947 14300 09017";
const RF_REF = "RF18 5390 0754 7034";

const creditor = (extra: Record<string, unknown> = {}) => ({
  account: IBAN, name: "Muster AG", address: "Musterstrasse", buildingNumber: "7", zip: "3011", city: "Bern", country: "CH", ...extra,
});
const valid = (extra: Record<string, unknown> = {}) => ({ currency: "CHF", amount: 450, creditor: creditor(), ...extra });

const allow = { RATE_LIMITER: { limit: async () => ({ success: true }) } } as never;
const deny = { RATE_LIMITER: { limit: async () => ({ success: false }) } } as never;

function post(path: string, body: unknown, init: RequestInit = {}, env = allow) {
  return app.request(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.1" },
    body: typeof body === "string" ? body : JSON.stringify(body),
    ...init,
  }, env);
}

async function expectError(res: Response, status: number, error: string) {
  expect(res.status).toBe(status);
  const json = (await res.json()) as Record<string, unknown>;
  expect(json.error).toBe(error);
  expect(JSON.stringify(json)).not.toMatch(/at .*\.(js|ts):\d+/); // no stack traces
  return json;
}

describe("generating QR-bills", () => {
  it("returns an SVG for a normal IBAN without reference", async () => {
    const res = await post("/v1/qrbill", valid({ message: "Invoice 2026-042" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("image/svg+xml");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Security-Policy")).toContain("sandbox");
    const svg = await res.text();
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("Muster AG");
  });

  it("accepts a QR-IBAN with a QR reference", async () => {
    const res = await post("/v1/qrbill", valid({ creditor: creditor({ account: QR_IBAN }), reference: QR_REF }));
    expect(res.status).toBe(200);
  });

  it("accepts an RF creditor reference with a normal IBAN, plus debtor and options", async () => {
    const res = await post("/v1/qrbill", valid({
      reference: RF_REF,
      debtor: { name: "Peter Müller", address: "Beispielweg", buildingNumber: 1, zip: 8000, city: "Zürich", country: "ch" },
      options: { language: "fr", scissors: false },
    }));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Récépissé");
  });

  it("allows an open amount", async () => {
    const { amount: _omit, ...noAmount } = valid();
    expect((await post("/v1/qrbill", noAmount)).status).toBe(200);
  });

  it("validates without rendering", async () => {
    const res = await post("/v1/validate", valid({ creditor: creditor({ account: QR_IBAN }), reference: QR_REF }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ valid: true, accountType: "QR-IBAN", referenceType: "QRR" });
  });
});

describe("QR-bill rules", () => {
  it("rejects a QR-IBAN without reference", async () => {
    const json = await expectError(await post("/v1/qrbill", valid({ creditor: creditor({ account: QR_IBAN }) })), 422, "invalid_qr_bill");
    expect(json.code).toBe("ACCOUNT_IS_QR_IBAN_BUT_REFERENCE_IS_MISSING");
  });

  it("rejects a QR reference with a normal IBAN", async () => {
    await expectError(await post("/v1/qrbill", valid({ reference: QR_REF })), 422, "invalid_qr_bill");
  });

  it("rejects an IBAN with a wrong checksum", async () => {
    await expectError(await post("/v1/qrbill", valid({ creditor: creditor({ account: "CH93 0076 2011 6238 5295 8" }) })), 422, "invalid_qr_bill");
  });

  it("rejects non-Swiss IBANs", async () => {
    const json = await expectError(await post("/v1/qrbill", valid({ creditor: creditor({ account: "DE89370400440532013000" }) })), 422, "invalid_input");
    expect(json.field).toBe("creditor.account");
  });

  it.each([
    ["3 decimals", 10.123],
    ["negative", -5],
    ["zero", 0],
    ["too large", 1e12],
    ["string", "450"],
  ])("rejects amount: %s", async (_label, amount) => {
    await expectError(await post("/v1/qrbill", valid({ amount })), 422, "invalid_input");
  });

  it("rejects missing required fields", async () => {
    const json = await expectError(await post("/v1/qrbill", valid({ creditor: creditor({ city: "" }) })), 422, "invalid_input");
    expect(json.field).toBe("creditor.city");
  });

  it("rejects text that is too long", async () => {
    await expectError(await post("/v1/qrbill", valid({ message: "x".repeat(141) })), 422, "invalid_input");
  });
});

describe("security", () => {
  it("escapes markup in user text so the SVG cannot carry scripts", async () => {
    const res = await post("/v1/qrbill", valid({
      creditor: creditor({ name: '<script>alert(1)</script>' }),
      message: '</text><foreignObject><iframe src="javascript:alert(1)"/></foreignObject>',
    }));
    expect(res.status).toBe(200);
    const svg = await res.text();
    expect(svg).not.toMatch(/<script|<foreignObject|<iframe/i);
    expect(svg).toContain("&lt;script&gt;");
  });

  it.each([
    ["control characters", "Muster\u0000AG"],
    ["newline injection", "Muster\nAG"],
    ["emoji", "Muster 🚀"],
    ["right-to-left override", "Muster‮AG"],
    ["cyrillic look-alikes", "Мuster AG"],
  ])("rejects %s", async (_label, name) => {
    const json = await expectError(await post("/v1/qrbill", valid({ creditor: creditor({ name }) })), 422, "invalid_input");
    expect(json.field).toBe("creditor.name");
  });

  it("rejects unknown fields, including prototype pollution keys", async () => {
    await expectError(await post("/v1/qrbill", '{"currency":"CHF","creditor":{},"__proto__":{"admin":true}}'), 422, "invalid_input");
    const nested = JSON.stringify(valid()).replace('"name":', '"__proto__":{"polluted":true},"name":');
    await expectError(await post("/v1/qrbill", nested), 422, "invalid_input");
    await expectError(await post("/v1/qrbill", valid({ av1: "x" })), 422, "invalid_input");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });

  it("rejects non-object bodies", async () => {
    for (const body of ["[]", "null", '"x"', "42"]) {
      await expectError(await post("/v1/qrbill", body), 422, "invalid_input");
    }
  });

  it("rejects wrong types instead of coercing them", async () => {
    await expectError(await post("/v1/qrbill", valid({ creditor: creditor({ name: { toString: "x" } }) })), 422, "invalid_input");
    await expectError(await post("/v1/qrbill", valid({ options: { scissors: "false" } })), 422, "invalid_input");
    await expectError(await post("/v1/qrbill", valid({ creditor: [creditor()] })), 422, "invalid_input");
  });

  it("rejects invalid JSON", async () => {
    await expectError(await post("/v1/qrbill", "{not json"), 400, "invalid_json");
  });

  it("requires a JSON content type", async () => {
    await expectError(await post("/v1/qrbill", valid(), { headers: { "Content-Type": "text/plain" } }), 415, "unsupported_media_type");
  });

  it("rejects bodies over 16 KB", async () => {
    await expectError(await post("/v1/qrbill", valid({ message: "x".repeat(20_000) })), 413, "payload_too_large");
  });

  it("enforces the rate limit", async () => {
    const res = await post("/v1/qrbill", valid(), {}, deny);
    await expectError(res, 429, "rate_limited");
    expect(res.headers.get("Retry-After")).toBe("60");
  });

  it("only exposes the documented routes", async () => {
    await expectError(await app.request("/v1/qrbill", {}, allow), 404, "not_found");
    await expectError(await app.request("/.env", {}, allow), 404, "not_found");
    await expectError(await app.request("/v1/qrbill", { method: "PUT" }, allow), 404, "not_found");
  });

  it("answers CORS preflight without credentials", async () => {
    const res = await app.request("/v1/qrbill", {
      method: "OPTIONS",
      headers: { Origin: "https://example.com", "Access-Control-Request-Method": "POST" },
    }, allow);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });

  it("serves the docs page with a strict CSP and no inline scripts", async () => {
    const res = await app.request("/", {}, allow);
    expect(res.status).toBe(200);
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain("unsafe");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const html = await res.text();
    expect(html).not.toMatch(/<script>(?!<\/script>)|<script(?![^>]*\bsrc=)[^>]*>/);
    expect(html).not.toMatch(/ on[a-z]+=/i);
  });
});
