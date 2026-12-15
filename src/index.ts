import { Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { SwissQRBill } from "swissqrbill/svg";
import { ValidationError } from "swissqrbill/errors";
import { getReferenceType, isQRIBAN } from "swissqrbill/utils";
import { InputError, parseRequest } from "./validate";
import { DOCS_CSS, DOCS_HTML, DOCS_JS } from "./docs";
import { handleMcp } from "./mcp";
import { optimizeSvg } from "./optimize";

export interface Env {
  RATE_LIMITER?: RateLimit;
}

const MAX_BODY_BYTES = 16 * 1024;
const MAX_MCP_BODY_BYTES = 32 * 1024; // JSON-RPC envelope around the same bill data

const app = new Hono<{ Bindings: Env }>();

// ---------------------------------------------------------------------------
// Security headers. API responses get a sandboxed CSP (an SVG opened directly
// can never run or load anything). The docs page needs only same-origin
// scripts, styles, fetches and blob: images; everything else is blocked.
// ---------------------------------------------------------------------------
const baseHeaders = {
  crossOriginResourcePolicy: "cross-origin", // API is meant to be called from other sites
  xFrameOptions: "DENY",
  referrerPolicy: "no-referrer",
} as const;

const apiHeaders = secureHeaders({
  ...baseHeaders,
  contentSecurityPolicy: { defaultSrc: ["'none'"], styleSrc: ["'unsafe-inline'"], frameAncestors: ["'none'"], sandbox: [] },
});
const isApi = (path: string) => path.startsWith("/v1/") || path === "/mcp";

app.use("/v1/*", apiHeaders);
app.use("/mcp", apiHeaders);

app.use(
  "*",
  async (c, next) => {
    if (isApi(c.req.path)) return next();
    return secureHeaders({
      ...baseHeaders,
      contentSecurityPolicy: {
        defaultSrc: ["'none'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "blob:"],
        connectSrc: ["'self'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
        frameAncestors: ["'none'"],
      },
    })(c, next);
  },
);

// ---------------------------------------------------------------------------
// API: CORS (no cookies/credentials are ever used), rate limit, size limit.
// ---------------------------------------------------------------------------
app.use(
  "/v1/*",
  cors({ origin: "*", allowMethods: ["POST", "OPTIONS"], allowHeaders: ["Content-Type"], maxAge: 86400 }),
);

app.use(
  "/mcp",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: ["Content-Type", "Accept", "Mcp-Session-Id", "Mcp-Protocol-Version", "Last-Event-ID"],
    exposeHeaders: ["Mcp-Session-Id"],
    maxAge: 86400,
  }),
);

const rateLimit: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (c.req.method === "OPTIONS") return next();
  if (c.env?.RATE_LIMITER) {
    const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
    const { success } = await c.env.RATE_LIMITER.limit({ key: ip });
    if (!success) {
      c.header("Retry-After", "60");
      return c.json({ error: "rate_limited", message: "Too many requests. Try again in a minute." }, 429);
    }
  }
  c.header("Cache-Control", "no-store"); // responses contain personal data
  await next();
};
app.use("/v1/*", rateLimit);
app.use("/mcp", rateLimit);

app.use(
  "/v1/*",
  bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) => c.json({ error: "payload_too_large", message: `Request body must be at most ${MAX_BODY_BYTES} bytes.` }, 413),
  }),
);
app.use(
  "/mcp",
  bodyLimit({
    maxSize: MAX_MCP_BODY_BYTES,
    onError: (c) => c.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: `Request body must be at most ${MAX_MCP_BODY_BYTES} bytes.` } }, 413),
  }),
);

async function readJson(req: Request): Promise<unknown> {
  const type = req.headers.get("Content-Type") ?? "";
  if (!/^application\/json\s*(;|$)/i.test(type)) throw new HttpError(415, "unsupported_media_type", "Content-Type must be application/json.");
  try {
    return JSON.parse(await req.text());
  } catch {
    throw new HttpError(400, "invalid_json", "Request body is not valid JSON.");
  }
}

class HttpError extends Error {
  constructor(public status: 400 | 415, public code: string, message: string) {
    super(message);
  }
}

function buildBill(body: unknown): SwissQRBill {
  const { data, options } = parseRequest(body);
  return new SwissQRBill(data, options); // throws ValidationError on IBAN/reference problems
}

// POST /v1/qrbill → SVG payment part
app.post("/v1/qrbill", async (c) => {
  const bill = buildBill(await readJson(c.req.raw));
  return c.body(optimizeSvg(bill.toString()), 200, {
    "Content-Type": "image/svg+xml; charset=utf-8",
    "Content-Disposition": 'inline; filename="qr-bill.svg"',
  });
});

// POST /v1/validate → checks the data without rendering
app.post("/v1/validate", async (c) => {
  const { data, options } = parseRequest(await readJson(c.req.raw));
  new SwissQRBill(data, options);
  return c.json({
    valid: true,
    accountType: isQRIBAN(data.creditor.account) ? "QR-IBAN" : "IBAN",
    referenceType: getReferenceType(data.reference),
  });
});

// MCP endpoint for AI assistants (stateless Streamable HTTP)
app.all("/mcp", (c) => handleMcp(c.req.raw));

// ---------------------------------------------------------------------------
// Docs page (static, no user data)
// ---------------------------------------------------------------------------
app.get("/", (c) => c.html(DOCS_HTML));
app.get("/app.js", (c) => c.body(DOCS_JS, 200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=3600" }));
app.get("/style.css", (c) => c.body(DOCS_CSS, 200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=3600" }));

// ---------------------------------------------------------------------------
// Errors: clear messages for bad input, nothing internal ever leaks.
// ---------------------------------------------------------------------------
app.notFound((c) => c.json({ error: "not_found", message: "Not found." }, 404));

app.onError((err, c) => {
  c.header("Cache-Control", "no-store");
  if (err instanceof HttpError) return c.json({ error: err.code, message: err.message }, err.status);
  if (err instanceof InputError) return c.json({ error: "invalid_input", field: err.field, message: err.message }, 422);
  if (err instanceof ValidationError) return c.json({ error: "invalid_qr_bill", code: err.code, message: err.message }, 422);
  return c.json({ error: "internal_error", message: "Something went wrong." }, 500);
});

export default app;
