// Static docs + "try it" page. Served with a strict CSP: no inline scripts or
// styles, so all behaviour lives in /app.js and all styling in /style.css.

export const DOCS_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Swiss QR-bill API</title>
<meta name="description" content="Free API to generate Swiss QR-bill payment slips (QR-Rechnung) as SVG. No data stored.">
<link rel="stylesheet" href="/style.css">
</head>
<body>
<main>
<header>
  <h1>Swiss QR-bill API</h1>
  <p class="lead">Send invoice data as JSON, get back the QR-bill payment part as an SVG. Free, open source, and <strong>nothing you send is stored or logged.</strong></p>
</header>

<section>
  <h2>Try it</h2>
  <form id="try" novalidate>
    <fieldset>
      <legend>Pay to (creditor)</legend>
      <label class="wide">IBAN or QR-IBAN<input name="creditor.account" required value="CH93 0076 2011 6238 5295 7"></label>
      <label class="wide">Name<input name="creditor.name" required value="Muster AG"></label>
      <label>Street<input name="creditor.address" required value="Musterstrasse"></label>
      <label class="short">No.<input name="creditor.buildingNumber" value="7"></label>
      <label class="short">Postcode<input name="creditor.zip" required value="3011"></label>
      <label>Town<input name="creditor.city" required value="Bern"></label>
      <label class="short">Country<input name="creditor.country" required value="CH" maxlength="2"></label>
    </fieldset>
    <fieldset>
      <legend>Payment</legend>
      <label>Amount<input name="amount" inputmode="decimal" value="450.00"></label>
      <label class="short">Currency<select name="currency"><option>CHF</option><option>EUR</option></select></label>
      <label class="wide">Reference <small>(QR reference with a QR-IBAN, RF reference or empty with a normal IBAN)</small><input name="reference"></label>
      <label class="wide">Message<input name="message" value="Invoice 2026-042"></label>
    </fieldset>
    <fieldset>
      <legend>Payable by (debtor, optional)</legend>
      <label class="wide">Name<input name="debtor.name"></label>
      <label>Street<input name="debtor.address"></label>
      <label class="short">No.<input name="debtor.buildingNumber"></label>
      <label class="short">Postcode<input name="debtor.zip"></label>
      <label>Town<input name="debtor.city"></label>
      <label class="short">Country<input name="debtor.country" maxlength="2"></label>
    </fieldset>
    <div class="actions">
      <label class="short">Language<select name="options.language"><option>DE</option><option>FR</option><option>IT</option><option>EN</option><option>RM</option></select></label>
      <button type="submit">Generate QR-bill</button>
    </div>
  </form>
  <p id="error" role="alert" hidden></p>
  <div id="result" hidden>
    <img id="preview" alt="Generated QR-bill payment part">
    <a id="download" download="qr-bill.svg">Download SVG</a>
  </div>
</section>

<section>
  <h2>API</h2>
  <h3><code>POST /v1/qrbill</code></h3>
  <p>Returns the payment part (210 × 105 mm) as <code>image/svg+xml</code>.</p>
  <pre><code>curl -X POST https://api.swissqr.dev/v1/qrbill \\
  -H "Content-Type: application/json" \\
  -o qr-bill.svg \\
  -d '{
    "currency": "CHF",
    "amount": 450.00,
    "creditor": {
      "account": "CH93 0076 2011 6238 5295 7",
      "name": "Muster AG",
      "address": "Musterstrasse", "buildingNumber": "7",
      "zip": "3011", "city": "Bern", "country": "CH"
    },
    "debtor": {
      "name": "Peter Muster",
      "address": "Beispielweg", "buildingNumber": "1",
      "zip": "8000", "city": "Zürich", "country": "CH"
    },
    "message": "Invoice 2026-042",
    "options": { "language": "DE" }
  }'</code></pre>
  <h3><code>POST /v1/validate</code></h3>
  <p>Same body. Returns <code>{"valid": true, "accountType": "IBAN", "referenceType": "NON"}</code> or an error.</p>

  <h3>MCP for AI assistants</h3>
  <p>The same service is available as a remote MCP server at <code>https://api.swissqr.dev/mcp</code> (Streamable HTTP, no sign-in). It offers two tools: <code>create_qr_bill</code> returns the payment part as an SVG file, <code>validate_qr_bill</code> checks the data. Add it as a custom connector in Claude, ChatGPT or any MCP client.</p>

  <h3>Fields</h3>
  <table>
    <tr><th>Field</th><th>Rules</th></tr>
    <tr><td><code>currency</code></td><td>Required. <code>CHF</code> or <code>EUR</code>.</td></tr>
    <tr><td><code>amount</code></td><td>Optional (blank amount on the slip). 0.01–999999999.99, max 2 decimals.</td></tr>
    <tr><td><code>creditor</code></td><td>Required. <code>account</code> (CH/LI IBAN), <code>name</code>, <code>address</code> (street), <code>buildingNumber</code>, <code>zip</code>, <code>city</code>, <code>country</code>.</td></tr>
    <tr><td><code>debtor</code></td><td>Optional. Same fields without <code>account</code>.</td></tr>
    <tr><td><code>reference</code></td><td>With a QR-IBAN: 27-digit QR reference (required). With a normal IBAN: RF creditor reference or omit.</td></tr>
    <tr><td><code>message</code></td><td>Optional, max 140 characters.</td></tr>
    <tr><td><code>additionalInformation</code></td><td>Optional structured bill information, max 140 characters (together with message).</td></tr>
    <tr><td><code>options</code></td><td><code>language</code> (DE, FR, IT, EN, RM), <code>scissors</code>, <code>outlines</code> (true/false).</td></tr>
  </table>
  <p>Addresses are always written as structured addresses, as required by banks since November 2025. Text may only use Latin characters (the QR-bill character set). Unknown fields are rejected.</p>

  <h3>Errors</h3>
  <p>Errors are JSON with an HTTP status: <code>422</code> invalid data (with <code>field</code> or <code>code</code>), <code>400</code> invalid JSON, <code>413</code> body over 16 KB, <code>415</code> wrong content type, <code>429</code> rate limit (60 requests per minute).</p>

  <h3>Privacy</h3>
  <p>Requests are processed in memory and discarded. Nothing is stored, logged or cached. Please check the first bills you create with your bank before sending them out.</p>
</section>
</main>
<script src="/app.js" defer></script>
</body>
</html>
`;

export const DOCS_JS = `"use strict";
(function () {
  var form = document.getElementById("try");
  var errorBox = document.getElementById("error");
  var result = document.getElementById("result");
  var preview = document.getElementById("preview");
  var download = document.getElementById("download");
  var lastUrl = null;

  function setPath(obj, path, value) {
    var parts = path.split(".");
    var target = obj;
    for (var i = 0; i < parts.length - 1; i++) {
      if (!target[parts[i]]) target[parts[i]] = {};
      target = target[parts[i]];
    }
    target[parts[parts.length - 1]] = value;
  }

  function buildBody() {
    var body = {};
    var fields = form.querySelectorAll("input, select");
    for (var i = 0; i < fields.length; i++) {
      var value = fields[i].value.trim();
      if (value === "") continue;
      if (fields[i].name === "amount") {
        var n = Number(value.replace(/'/g, "").replace(",", "."));
        setPath(body, "amount", isNaN(n) ? value : n);
      } else {
        setPath(body, fields[i].name, value);
      }
    }
    if (body.debtor && !body.debtor.name) delete body.debtor;
    return body;
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    errorBox.hidden = true;
    fetch("/v1/qrbill", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildBody())
    }).then(function (res) {
      if (res.ok) return res.blob();
      return res.json().then(function (err) { throw new Error(err.message || "Request failed."); });
    }).then(function (blob) {
      if (lastUrl) URL.revokeObjectURL(lastUrl);
      lastUrl = URL.createObjectURL(blob);
      preview.src = lastUrl;   // shown as an image: SVG scripts can never run here
      download.href = lastUrl;
      result.hidden = false;
    }).catch(function (err) {
      result.hidden = true;
      errorBox.textContent = err.message; // textContent, never innerHTML
      errorBox.hidden = false;
    });
  });
})();
`;

export const DOCS_CSS = `
:root { color-scheme: light dark; --fg: #1a1a1a; --muted: #5f5f5f; --bg: #fafaf8; --card: #fff; --line: #e3e3de; --accent: #d52b1e; }
@media (prefers-color-scheme: dark) { :root { --fg: #ececec; --muted: #a3a3a3; --bg: #151515; --card: #1e1e1e; --line: #333; --accent: #ff5a4c; } }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg); }
main { max-width: 860px; margin: 0 auto; padding: 48px 20px 80px; }
h1 { font-size: 2rem; margin: 0 0 8px; letter-spacing: -0.01em; }
h1::before { content: ""; display: inline-block; width: 0.8em; height: 0.8em; margin-right: 0.35em; vertical-align: -0.05em; background: var(--accent);
  clip-path: polygon(38% 15%, 62% 15%, 62% 38%, 85% 38%, 85% 62%, 62% 62%, 62% 85%, 38% 85%, 38% 62%, 15% 62%, 15% 38%, 38% 38%); }
h2 { margin: 48px 0 16px; font-size: 1.35rem; }
h3 { margin: 28px 0 8px; font-size: 1.05rem; }
.lead { color: var(--muted); font-size: 1.1rem; margin: 0; }
form { display: grid; gap: 16px; }
fieldset { border: 1px solid var(--line); border-radius: 10px; background: var(--card); padding: 14px 16px 16px; margin: 0;
  display: grid; grid-template-columns: repeat(6, 1fr); gap: 10px 12px; }
legend { font-weight: 600; padding: 0 6px; }
label { grid-column: span 2; display: flex; flex-direction: column; gap: 4px; font-size: 0.85rem; color: var(--muted); }
label.wide { grid-column: span 6; }
label.short { grid-column: span 1; }
label small { font-size: 0.8em; }
input, select { font: inherit; color: var(--fg); background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 7px 9px; min-width: 0; }
input:focus, select:focus { outline: 2px solid var(--accent); outline-offset: 0; }
.actions { display: flex; gap: 12px; align-items: end; }
.actions label { flex: 0 0 110px; }
button { font: inherit; font-weight: 600; color: #fff; background: var(--accent); border: 0; border-radius: 8px; padding: 9px 18px; cursor: pointer; }
button:hover { filter: brightness(1.08); }
#error { color: var(--accent); font-weight: 500; }
#result { margin-top: 20px; }
#preview { width: 100%; height: auto; background: #fff; border: 1px solid var(--line); border-radius: 6px; }
#download { display: inline-block; margin-top: 8px; color: var(--accent); }
pre { background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 14px; overflow-x: auto; font-size: 0.85rem; }
code { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 0.92em; }
table { border-collapse: collapse; width: 100%; font-size: 0.92rem; }
th, td { text-align: left; vertical-align: top; padding: 8px 10px; border-bottom: 1px solid var(--line); }
@media (max-width: 640px) { fieldset { grid-template-columns: repeat(2, 1fr); } label, label.wide { grid-column: span 2; } label.short { grid-column: span 1; } }
`;
