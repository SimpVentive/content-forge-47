import { describe, expect, it } from "vitest";
import { narratorSideForSlide } from "@/lib/narratorLayout";

const sides = (total: number, side: "right" | "left" | "alternate", every: 3 | 4) =>
  Array.from({ length: total }, (_, i) => narratorSideForSlide(i, total, side, every));

describe("narratorSideForSlide", () => {
  it("keeps the narrator on the chosen side when it is fixed", () => {
    expect(new Set(sides(8, "right", 3))).toEqual(new Set(["right"]));
    expect(new Set(sides(8, "left", 4))).toEqual(new Set(["left"]));
  });

  it("switches sides every 4 slides in a 40-slide course", () => {
    const s = sides(40, "alternate", 4);
    expect(s.slice(0, 4).every((x) => x === "right")).toBe(true);
    expect(s.slice(4, 8).every((x) => x === "left")).toBe(true);
    expect(s.slice(8, 12).every((x) => x === "right")).toBe(true);
  });

  it("switches every 3 slides in a 30-slide course", () => {
    const s = sides(30, "alternate", 3);
    expect(s.slice(0, 3).every((x) => x === "right")).toBe(true);
    expect(s.slice(3, 6).every((x) => x === "left")).toBe(true);
  });

  it("spreads a course that does not divide evenly, with no short last block", () => {
    const s = sides(10, "alternate", 4);
    const blocks: number[] = [];
    let run = 1;
    for (let i = 1; i < s.length; i++) {
      if (s[i] === s[i - 1]) run++;
      else { blocks.push(run); run = 1; }
    }
    blocks.push(run);
    expect(Math.min(...blocks)).toBeGreaterThanOrEqual(3);
    expect(Math.max(...blocks) - Math.min(...blocks)).toBeLessThanOrEqual(1);
  });

  it("starts on the right and never switches within a short course", () => {
    expect(new Set(sides(3, "alternate", 4))).toEqual(new Set(["right"]));
  });
});
