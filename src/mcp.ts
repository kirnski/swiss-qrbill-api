// Remote MCP server (Streamable HTTP, stateless): lets AI assistants create and
// check Swiss QR-bills. Every call goes through the same strict validation as
// the REST API; nothing is stored between requests.

import { McpServer, WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server";
import { z } from "zod";
import { SwissQRBill } from "swissqrbill/svg";
import { ValidationError } from "swissqrbill/errors";
import { getReferenceType, isQRIBAN } from "swissqrbill/utils";
import { InputError, parseRequest } from "./validate";
import { optimizeSvg } from "./optimize";

export const MCP_VERSION = "1.0.0";

const text = z.string();
const code = z.union([z.string(), z.number()]);

const party = {
  name: text.describe("Name of the person or company, max 70 characters."),
  address: text.describe("Street name only, without the house number, max 70 characters."),
  buildingNumber: code.optional().describe("House number, e.g. \"12\" or \"3a\"."),
  zip: code.describe("Postcode, e.g. \"3011\"."),
  city: text.describe("Town, max 35 characters."),
  country: text.describe("Two-letter ISO country code, e.g. \"CH\"."),
};

const billSchema = z.object({
  currency: z.enum(["CHF", "EUR"]).describe("Currency of the bill."),
  amount: z.number().optional().describe("Amount, 0.01 to 999999999.99 with at most two decimals. Omit for a bill with a blank amount."),
  creditor: z
    .object({ account: text.describe("Swiss (CH) or Liechtenstein (LI) IBAN or QR-IBAN of the payee. Spaces are allowed."), ...party })
    .describe("Who gets paid."),
  debtor: z.object(party).optional().describe("Who pays. Optional; omit to leave the payer blank on the slip."),
  reference: text
    .optional()
    .describe("Payment reference. Required with a QR-IBAN (27-digit QR reference). With a normal IBAN use an RF creditor reference (e.g. RF18 5390 0754 7034) or omit it."),
  message: text.optional().describe("Free text shown on the slip, e.g. the invoice number. Max 140 characters."),
  additionalInformation: text.optional().describe("Structured bill information for automated booking. Max 140 characters together with message."),
  options: z
    .object({
      language: z.enum(["DE", "FR", "IT", "EN", "RM"]).optional().describe("Language of the slip's labels. Default DE."),
      scissors: z.boolean().optional().describe("Show scissors symbols on the cut lines. Default true."),
      outlines: z.boolean().optional().describe("Draw the cut lines. Default true."),
    })
    .optional(),
});

type Bill = z.infer<typeof billSchema>;

function toBase64(value: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function problem(err: unknown) {
  if (err instanceof InputError || err instanceof ValidationError) {
    return { isError: true, content: [{ type: "text" as const, text: `The bill data is not valid: ${err.message}` }] };
  }
  throw err;
}

function summary(bill: Bill): string {
  const amount = bill.amount === undefined ? "a blank amount" : `${bill.currency} ${bill.amount.toFixed(2)}`;
  return `Swiss QR-bill payment part (SVG, 210 × 105 mm) for ${amount} to ${bill.creditor.name}.`;
}

function buildServer(): McpServer {
  const server = new McpServer(
    { name: "swissqr", title: "Swiss QR-bill", version: MCP_VERSION },
    {
      instructions:
        "Creates and checks Swiss QR-bill payment slips (QR-Rechnung, QR-facture, QR-fattura). " +
        "Addresses must be structured: street and house number in separate fields. " +
        "A QR-IBAN always needs a 27-digit QR reference; a normal IBAN takes an RF reference or none. " +
        "Run validate_qr_bill first when you are unsure about the data. Nothing sent here is stored.",
    },
  );

  server.registerTool(
    "create_qr_bill",
    {
      title: "Create Swiss QR-bill",
      description:
        "Creates the payment part of a Swiss QR-bill (receipt and payment slip with Swiss QR code) as an SVG file, " +
        "ready to print at the bottom of an A4 invoice. Validates IBAN, reference and addresses first and explains any problem.",
      inputSchema: billSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const { data, options } = parseRequest(args);
        const svg = optimizeSvg(new SwissQRBill(data, options).toString());
        return {
          content: [
            { type: "text", text: summary(args) },
            {
              type: "resource",
              resource: { uri: "swissqr://qr-bill.svg", mimeType: "image/svg+xml", blob: toBase64(svg) },
            },
          ],
        };
      } catch (err) {
        return problem(err);
      }
    },
  );

  server.registerTool(
    "validate_qr_bill",
    {
      title: "Check Swiss QR-bill data",
      description:
        "Checks Swiss QR-bill data against the bank rules without drawing the slip: IBAN and checksum, QR-IBAN vs. reference type, " +
        "reference checksums, structured addresses, allowed characters and lengths.",
      inputSchema: billSchema,
      outputSchema: z.object({
        valid: z.boolean(),
        accountType: z.enum(["IBAN", "QR-IBAN"]),
        referenceType: z.enum(["QRR", "SCOR", "NON"]).describe("QRR = QR reference, SCOR = RF creditor reference, NON = no reference."),
      }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const { data, options } = parseRequest(args);
        new SwissQRBill(data, options);
        const result = {
          valid: true,
          accountType: isQRIBAN(data.creditor.account) ? ("QR-IBAN" as const) : ("IBAN" as const),
          referenceType: getReferenceType(data.reference),
        };
        return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
      } catch (err) {
        return problem(err);
      }
    },
  );

  return server;
}

export async function handleMcp(request: Request): Promise<Response> {
  const server = buildServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}
