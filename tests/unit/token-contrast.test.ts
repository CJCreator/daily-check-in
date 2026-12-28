import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

/** WCAG contrast worked out from the OKLCH tokens in styles.css, for both themes. */
const css = readFileSync("src/styles.css", "utf8");
type Rgb = [number, number, number];

function tokens(selector: string): Record<string, Rgb> {
  const start = css.indexOf(`\n${selector} {`);
  const block = css.slice(start, css.indexOf("\n}", start));
  const out: Record<string, Rgb> = {};
  for (const m of block.matchAll(
    /--([\w-]+): oklch\(([\d.]+) ([\d.]+) ([\d.]+)\);/g,
  )) {
    out[m[1]!] = toLinearRgb(Number(m[2]), Number(m[3]), Number(m[4]));
  }
  return out;
}

function toLinearRgb(l: number, c: number, h: number): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return [
    clamp(4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S),
    clamp(-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S),
    clamp(-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S),
  ];
}

const encode = (n: number) =>
  n <= 0.0031308 ? 12.92 * n : 1.055 * n ** (1 / 2.4) - 0.055;
const decode = (n: number) =>
  n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;

/** A tint such as bg-warning/10, blended in sRGB as the browser does. */
function tint(top: Rgb, alpha: number, under: Rgb): Rgb {
  return top.map((c, i) =>
    decode(encode(c) * alpha + encode(under[i]!) * (1 - alpha)),
  ) as Rgb;
}

function contrast(a: Rgb, b: Rgb): number {
  const lum = ([r, g, bl]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT: [string, string][] = [
  ["foreground", "background"],
  ["foreground", "card"],
  ["popover-foreground", "popover"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["muted-foreground", "popover"],
  ["muted-foreground", "muted"],
  ["muted-foreground", "sidebar"],
  ["muted-foreground", "sidebar-accent"],
  ["primary-foreground", "primary"],
  ["destructive-foreground", "destructive"],
  ["secondary-foreground", "secondary"],
  ["primary", "background"],
  ["primary", "card"],
];
const NON_TEXT: [string, string][] = [
  ["input", "background"],
  ["input", "card"],
  ["ring", "background"],
  ["ring", "card"],
  ["ring", "sidebar"],
];

for (const [theme, selector] of [
  ["light", ":root"],
  ["dark", ".dark"],
] as const) {
  describe(`token contrast, ${theme}`, () => {
    const t = tokens(selector);
    for (const [fg, bg] of TEXT) {
      test(`${fg} on ${bg} is at least 4.5:1`, () => {
        expect(contrast(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(4.5);
      });
    }
    for (const [fg, bg] of NON_TEXT) {
      test(`${fg} on ${bg} is at least 3:1`, () => {
        expect(contrast(t[fg]!, t[bg]!)).toBeGreaterThanOrEqual(3);
      });
    }
    for (const tone of ["success", "warning", "info", "destructive"]) {
      test(`${tone}-text on its /15 tint is at least 4.5:1`, () => {
        expect(
          contrast(t[`${tone}-text`]!, tint(t[tone]!, 0.15, t["card"]!)),
        ).toBeGreaterThanOrEqual(4.5);
      });
    }
  });
}
