import { describe, expect, it } from "vitest";
import app from "../src/index";
import { optimizeSvg } from "../src/optimize";
import { SwissQRBill } from "swissqrbill/svg";

const allow = { RATE_LIMITER: { limit: async () => ({ success: true }) } } as never;
const deny = { RATE_LIMITER: { limit: async () => ({ success: false }) } } as never;

const bill = {
  currency: "CHF",
  amount: 1250,
  creditor: { account: "CH93 0076 2011 6238 5295 7", name: "Muster AG", address: "Bahnhofstrasse", buildingNumber: "12", zip: "3011", city: "Bern", country: "CH" },
  message: "Invoice 2026-118",
};

let id = 0;
async function rpc(method: string, params: unknown = {}, env = allow) {
  const res = await app.request("/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": "2025-06-18",
      "CF-Connecting-IP": "203.0.113.9",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  }, env);
  return res;
}
async function call(name: string, args: unknown) {
  const res = await rpc("tools/call", { name, arguments: args });
  expect(res.status).toBe(200);
  return ((await res.json()) as { result: Record<string, any> }).result;
}
const decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));

describe("MCP endpoint", () => {
  it("initializes", async () => {
    const res = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.result.serverInfo.name).toBe("swissqr");
    expect(json.result.instructions).toContain("QR-IBAN");
  });

  it("lists the two tools", async () => {
    const json = (await (await rpc("tools/list")).json()) as any;
    expect(json.result.tools.map((t: any) => t.name).sort()).toEqual(["create_qr_bill", "validate_qr_bill"]);
  });

  it("creates a bill as an SVG resource", async () => {
    const result = await call("create_qr_bill", bill);
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain("CHF 1250.00 to Muster AG");
    const res = result.content[1].resource;
    expect(res.mimeType).toBe("image/svg+xml");
    const svg = decode(res.blob);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain("Muster AG");
  });

  it("validates and explains problems", async () => {
    expect((await call("validate_qr_bill", { ...bill, reference: "RF18 5390 0754 7034" })).structuredContent)
      .toEqual({ valid: true, accountType: "IBAN", referenceType: "SCOR" });
    const bad = await call("validate_qr_bill", { ...bill, creditor: { ...bill.creditor, account: "CH44 3199 9123 0008 8901 2" } });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain("conventional IBAN");
  });

  it("applies the same strict validation and escaping", async () => {
    const bad = await call("create_qr_bill", { ...bill, creditor: { ...bill.creditor, name: "Evil‮name" } });
    expect(bad.isError).toBe(true);
    const ok = await call("create_qr_bill", { ...bill, creditor: { ...bill.creditor, name: "<script>alert(1)</script>" } });
    const svg = decode(ok.content[1].resource.blob);
    expect(svg).not.toMatch(/<script/i);
  });

  it("is rate limited and size limited", async () => {
    expect((await rpc("tools/list", {}, deny)).status).toBe(429);
    const huge = await app.request("/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { pad: "x".repeat(40_000) } }),
    }, allow);
    expect(huge.status).toBe(413);
  });

  it("sends sandboxing headers", async () => {
    const res = await rpc("tools/list");
    expect(res.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });
});

describe("SVG optimizer", () => {
  const original = new SwissQRBill({
    currency: "CHF", amount: 10,
    creditor: { account: "CH9300762011623852957", name: "Muster AG", address: "Weg", zip: "3011", city: "Bern", country: "CH" },
  }).toString();

  it("shrinks the QR code without touching the rest", () => {
    const small = optimizeSvg(original);
    expect(small.length).toBeLessThan(original.length / 2);
    expect((small.match(/<rect/g) ?? []).length).toBeLessThan(10);
    const tspans = (s: string) => s.match(/<tspan[^>]*>[^<]*<\/tspan>/g);
    expect(tspans(small)).toEqual(tspans(original));
    expect(tspans(small)?.length).toBeGreaterThan(5);
  });

  it("returns unknown SVGs unchanged", () => {
    expect(optimizeSvg("<svg><circle/></svg>")).toBe("<svg><circle/></svg>");
    const qrOpen = '<svg xmlns="http://www.w3.org/2000/svg" width="46mm" height="46mm" x="67mm" y="17mm">';
    expect(original).toContain(qrOpen);
    const tampered = original.replace(qrOpen, qrOpen + "<script/>");
    expect(optimizeSvg(tampered)).toBe(tampered);
  });
});
