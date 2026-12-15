// swissqrbill draws every QR module as its own <rect> in millimetres, which
// makes a bill ~210 KB. Merging consecutive rects of the same colour into one
// <path> inside a viewBox gives an identical picture at about a quarter of the
// size. If the SVG doesn't look exactly as expected, it is returned unchanged.

const QR_OPEN = /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="46mm" height="46mm" x="([\d.]+)mm" y="([\d.]+)mm">/;
const RECT = /<rect x="([\d.]+)mm" y="([\d.]+)mm" width="([\d.]+)mm" height="([\d.]+)mm" fill="(black|white)" \/>/g;

const num = (v: string) => {
  const s = Number(v).toFixed(3);
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
};

export function optimizeSvg(svg: string): string {
  const open = QR_OPEN.exec(svg);
  if (!open) return svg;
  const start = open.index;
  const bodyStart = start + open[0].length;
  const end = svg.indexOf("</svg>", bodyStart);
  if (end === -1) return svg;
  const body = svg.slice(bodyStart, end);

  // Only rects may be inside; anything else means the format changed.
  if (body.replace(RECT, "").trim() !== "") return svg;

  const runs: { fill: string; d: string[] }[] = [];
  for (const [, x, y, w, h, fill] of body.matchAll(RECT)) {
    const d = `M${num(x)} ${num(y)}h${num(w)}v${num(h)}h-${num(w)}z`;
    const last = runs.at(-1);
    if (last && last.fill === fill) last.d.push(d);
    else runs.push({ fill, d: [d] });
  }
  if (runs.length === 0) return svg;

  const paths = runs.map((r) => `<path fill="${r.fill}" d="${r.d.join("")}"/>`).join("");
  const qr = `<svg width="46mm" height="46mm" x="${open[1]}mm" y="${open[2]}mm" viewBox="0 0 46 46" shape-rendering="crispEdges">${paths}</svg>`;
  return svg.slice(0, start) + qr + svg.slice(end + "</svg>".length);
}
