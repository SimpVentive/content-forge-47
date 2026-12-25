import { describe, expect, it } from "vitest";
import { textLinesFromItems } from "@/lib/pdfText";

const at = (str: string, x: number, y: number, width = str.length * 5) => ({ str, transform: [1, 0, 0, 1, x, y], width });

describe("textLinesFromItems", () => {
  it("starts a new line when the baseline moves, even without hasEOL", () => {
    const lines = textLinesFromItems([at("Check", 72, 700), at("sheet", 110, 700), at("Next", 72, 680)]);
    expect(lines).toEqual(["Check sheet", "Next"]);
  });
  it("keeps a word split across fragments together", () => {
    expect(textLinesFromItems([at("h", 72, 700, 5), at("elps", 77, 700, 20)])).toEqual(["helps"]);
  });
  it("uses hasEOL when positions are missing", () => {
    const lines = textLinesFromItems([{ str: "First" }, { str: "line", hasEOL: true }, { str: "Second" }]);
    expect(lines).toEqual(["First line", "Second"]);
  });
});

import { lineBeforePicture, positionedLinesFromItems } from "@/lib/pdfText";

describe("picture placement", () => {
  // Page lines from the top: heading at 700, body at 680, next paragraph at 600.
  const lines = [
    { text: "Check sheet", y: 700 },
    { text: "A check sheet helps identify patterns.", y: 680 },
    { text: "Next section", y: 600 },
  ];
  it("puts a picture before the line that follows it", () => {
    expect(lineBeforePicture(lines, 650)).toBe(2); // between body and next section
  });
  it("puts a picture above the first line before that line", () => {
    expect(lineBeforePicture(lines, 750)).toBe(0);
  });
  it("puts a picture below all text at the end of the page", () => {
    expect(lineBeforePicture(lines, 100)).toBe(3);
  });
  it("keeps the baseline of each rebuilt line", () => {
    const rebuilt = positionedLinesFromItems([at("Check", 72, 700), at("sheet", 110, 700), at("Next", 72, 680)]);
    expect(rebuilt.map((l) => l.y)).toEqual([700, 680]);
  });
});
