// Strict input validation. Everything that reaches swissqrbill has been rebuilt
// here from an allowlist of keys, so unknown or dangerous keys (e.g. __proto__)
// never travel further.

import type { Data, Debtor, Creditor, SVGOptions } from "swissqrbill/types";

export class InputError extends Error {
  constructor(public field: string, message: string) {
    super(message);
  }
}

// Character set allowed in QR-bill text fields (SIX IG QR-bill v2.3, Nov 2025):
// Basic Latin, Latin-1 Supplement, Latin Extended-A, Ș ș Ț ț and €.
// Control characters, emoji and everything else are rejected.
const ALLOWED_CHARS = /^[ -~ -ſȘ-ț€]*$/;

type Json = Record<string, unknown>;

function isPlainObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function rejectUnknownKeys(obj: Json, allowed: readonly string[], path: string) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw new InputError(path ? `${path}.${key}` : key, `Unknown field "${path ? path + "." : ""}${key}".`);
    }
  }
}

function text(obj: Json, key: string, path: string, max: number, required: boolean): string | undefined {
  const field = path ? `${path}.${key}` : key;
  const raw = Object.hasOwn(obj, key) ? obj[key] : undefined;
  if (raw === undefined || raw === null || raw === "") {
    if (required) throw new InputError(field, `${field} is required.`);
    return undefined;
  }
  if (typeof raw !== "string" && typeof raw !== "number") {
    throw new InputError(field, `${field} must be a string.`);
  }
  const value = String(raw).trim();
  if (value.length === 0) {
    if (required) throw new InputError(field, `${field} is required.`);
    return undefined;
  }
  if (value.length > max) throw new InputError(field, `${field} must be at most ${max} characters.`);
  if (!ALLOWED_CHARS.test(value)) {
    throw new InputError(field, `${field} contains characters that are not allowed in a QR-bill (Latin characters only).`);
  }
  return value;
}

const PARTY_KEYS = ["name", "address", "buildingNumber", "zip", "city", "country"] as const;

function party(input: unknown, path: "creditor" | "debtor"): Debtor {
  if (!isPlainObject(input)) throw new InputError(path, `${path} must be an object.`);
  const allowed = path === "creditor" ? [...PARTY_KEYS, "account"] : PARTY_KEYS;
  rejectUnknownKeys(input, allowed, path);

  const country = text(input, "country", path, 2, true)!.toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) throw new InputError(`${path}.country`, `${path}.country must be a 2-letter ISO code, e.g. "CH".`);

  const result: Debtor = {
    name: text(input, "name", path, 70, true)!,
    address: text(input, "address", path, 70, true)!,
    zip: text(input, "zip", path, 16, true)!,
    city: text(input, "city", path, 35, true)!,
    country,
  };
  const buildingNumber = text(input, "buildingNumber", path, 16, false);
  if (buildingNumber !== undefined) result.buildingNumber = buildingNumber;
  return result;
}

const TOP_KEYS = ["creditor", "debtor", "amount", "currency", "reference", "message", "additionalInformation", "options"] as const;
const OPTION_KEYS = ["language", "scissors", "outlines"] as const;
const LANGUAGES = ["DE", "EN", "FR", "IT", "RM"] as const;

export interface ParsedRequest {
  data: Data;
  options: SVGOptions;
}

export function parseRequest(body: unknown): ParsedRequest {
  if (!isPlainObject(body)) throw new InputError("", "Request body must be a JSON object.");
  rejectUnknownKeys(body, TOP_KEYS, "");

  // Creditor + IBAN
  const creditorBase = party(body.creditor, "creditor");
  const creditorInput = body.creditor as Json;
  const account = text(creditorInput, "account", "creditor", 42, true)!.replace(/\s+/g, "").toUpperCase();
  if (!/^(CH|LI)[0-9]{2}[0-9A-Z]{17}$/.test(account)) {
    throw new InputError("creditor.account", "creditor.account must be a Swiss (CH) or Liechtenstein (LI) IBAN with 21 characters.");
  }
  const creditor: Creditor = { ...creditorBase, account };

  // Currency
  const currency = text(body, "currency", "", 3, true)!.toUpperCase();
  if (currency !== "CHF" && currency !== "EUR") throw new InputError("currency", 'currency must be "CHF" or "EUR".');

  const data: Data = { creditor, currency };

  // Amount (optional: omitted = amount left blank on the slip)
  if (Object.hasOwn(body, "amount") && body.amount !== null && body.amount !== undefined && body.amount !== "") {
    const amount = body.amount;
    if (typeof amount !== "number" || !Number.isFinite(amount)) throw new InputError("amount", "amount must be a number.");
    if (amount < 0.01 || amount > 999_999_999.99) throw new InputError("amount", "amount must be between 0.01 and 999999999.99.");
    if (Math.round(amount * 100) !== Number((amount * 100).toFixed(6))) {
      throw new InputError("amount", "amount can have at most 2 decimal places.");
    }
    data.amount = amount;
  }

  if (body.debtor !== undefined && body.debtor !== null) data.debtor = party(body.debtor, "debtor");

  const reference = text(body, "reference", "", 40, false)?.replace(/\s+/g, "").toUpperCase();
  if (reference !== undefined) {
    if (!/^[0-9A-Z]+$/.test(reference)) throw new InputError("reference", "reference may only contain digits and letters.");
    data.reference = reference;
  }

  const message = text(body, "message", "", 140, false);
  if (message !== undefined) data.message = message;
  const additionalInformation = text(body, "additionalInformation", "", 140, false);
  if (additionalInformation !== undefined) data.additionalInformation = additionalInformation;

  // Rendering options
  const options: SVGOptions = {};
  if (body.options !== undefined && body.options !== null) {
    if (!isPlainObject(body.options)) throw new InputError("options", "options must be an object.");
    rejectUnknownKeys(body.options, OPTION_KEYS, "options");
    const o = body.options;
    if (o.language !== undefined) {
      const lang = typeof o.language === "string" ? o.language.toUpperCase() : "";
      if (!(LANGUAGES as readonly string[]).includes(lang)) throw new InputError("options.language", 'options.language must be one of "DE", "EN", "FR", "IT", "RM".');
      options.language = lang as SVGOptions["language"];
    }
    for (const key of ["scissors", "outlines"] as const) {
      if (o[key] !== undefined) {
        if (typeof o[key] !== "boolean") throw new InputError(`options.${key}`, `options.${key} must be true or false.`);
        options[key] = o[key];
      }
    }
  }

  return { data, options };
}
