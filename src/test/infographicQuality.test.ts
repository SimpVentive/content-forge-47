import { describe, it, expect } from "vitest";
import { assessInfographicSvg, normalizeInfographicSvg } from "@/lib/infographicQuality";

describe("infographic quality rule", () => {
  it("rejects a sparse formula widget like the bitrate calculator", () => {
    const svg = `<svg viewBox="0 0 1200 800"><rect/><line/><text>BITRATE x 10.8 x CAMERAS x DAYS</text><text>H.265 COMPRESSION = 50% SAVINGS</text><rect/><text>CALCULATE</text></svg>`;
    expect(assessInfographicSvg(svg).ok).toBe(false);
  });
  it("accepts a labelled teaching diagram", () => {
    const t = ["Storage needed grows with every camera", "Bitrate", "data per second per camera", "10.8", "converts Mbps to GB per day", "Cameras", "number of cameras recording", "Days", "how long footage is kept", "Example: 4 Mbps x 10.8 x 8 x 30 = 10,368 GB"];
    const svg = `<svg viewBox="0 0 1200 800">${"<rect/>".repeat(6)}${t.map((x) => `<text>${x}</text>`).join("")}</svg>`;
    expect(assessInfographicSvg(svg).ok).toBe(true);
  });
  it("rejects an infographic with tiny illegible body text on a 1200x800 canvas", () => {
    const t = ["Cleaning Verification Methods", "Visual Inspection", "Swab Sampling", "Rinse Sampling", "Pros: Immediate, obvious", "Cons: Cannot see microbes", "Pros: Highly sensitive", "Cons: Site-specific only"];
    const svg = `<svg viewBox="0 0 1200 800">${"<rect/>".repeat(6)}<text font-size="34">${t[0]}</text>${t.slice(1).map((x) => `<text font-size="12">${x}</text>`).join("")}</svg>`;
    const result = assessInfographicSvg(svg);
    expect(result.ok).toBe(false);
    expect(result.reasons).toContain("text too small");
  });
  it("normalizes SVGs with sans-serif typography, preserved viewBox, and readable font floor", () => {
    const raw = `<svg width="1200" height="800"><rect width="1200" height="800"/><text font-size="12" font-weight="300">Pros: Immediate</text><text style="font-size:11px;font-weight:200">Cons: Tiny</text></svg>`;
    const out = normalizeInfographicSvg(raw);
    expect(out).toContain('viewBox="0 0 1200 800"');
    expect(out).toContain('font-family:"Inter"');
    expect(out).toContain('font-size="18"');
    expect(out).toContain("font-size:18px");
    expect(out).toContain('font-weight="500"');
    expect(out).toContain("font-weight:500");
  });
});
