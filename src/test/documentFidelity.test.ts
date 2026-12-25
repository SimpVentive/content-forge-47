import { describe, expect, it } from "vitest";
import { checkDocumentFidelity } from "@/lib/documentFidelity";
import { prepareVerbatimScript } from "@/lib/verbatimScript";
import { parseDocumentScreens } from "@/lib/documentScreens";

const DOC = [
  "Introduction to QC tools.",
  "Check sheet is a tool that records defects.",
  "Can you guess which defect was recorded most often?",
  "[PAUSE 5s]",
  "You are right. Damaged seal.",
  "Figure / sample: Show five bars.",
  "Pareto chart ranks causes.",
].join("\n");

function run(text: string, pictures: { line?: number | null }[] = []) {
  const script = prepareVerbatimScript(text, pictures);
  const screens = parseDocumentScreens(script);
  return checkDocumentFidelity(text, pictures, script, screens);
}

describe("document fidelity check", () => {
  it("passes when every line is on screen in order", () => {
    const report = run(DOC);
    expect(report.ok).toBe(true);
    expect(report.lostLines).toEqual([]);
    expect(report.outOfOrder).toEqual([]);
  });

  it("lists production directions as removed, not as errors", () => {
    const report = run(DOC);
    expect(report.removedLines).toContain("Figure / sample: Show five bars.");
    expect(report.problems.join(" ")).not.toContain("Figure");
  });

  it("reports a line the screens lost", () => {
    const text = "Alpha line of text.\nBeta line of text.";
    const script = prepareVerbatimScript(text);
    const screens = parseDocumentScreens(script).map((s) => ({ ...s, paragraphs: s.paragraphs.filter((p) => !p.startsWith("Beta")) }));
    const report = checkDocumentFidelity(text, [], script, screens);
    expect(report.ok).toBe(false);
    expect(report.lostLines).toEqual(["Beta line of text."]);
  });

  it("passes when a picture is on the screen that holds the text it came before", () => {
    const text = "Intro paragraph here.\nCheck sheet explanation.\nNext topic here.";
    const pictures = [{ line: 1 }]; // before "Check sheet explanation."
    const report = run(text, pictures);
    expect(report.pictures[0]).toMatchObject({ ok: true, expectedScreen: report.pictures[0].actualScreens[0] });
    expect(report.ok).toBe(true);
  });

  it("reports a picture that is not on any screen", () => {
    const text = "Intro paragraph here.\nCheck sheet explanation.";
    const script = prepareVerbatimScript(text, [{ line: 1 }]).replace(/\[PICTURE 1\]\n?/, "");
    const screens = parseDocumentScreens(script);
    const report = checkDocumentFidelity(text, [{ line: 1 }], script, screens);
    expect(report.ok).toBe(false);
    expect(report.problems.join(" ")).toContain("Picture 1 is not on any screen");
  });

  it("reports a picture on the wrong screen", () => {
    const text = "First section text.\n<break>\nSecond section text.";
    const pictures = [{ line: 2 }]; // before "Second section text."
    const script = prepareVerbatimScript(text, pictures);
    const screens = parseDocumentScreens(script);
    // Move the picture onto the first screen.
    const moved = screens.map((s, i) => ({ ...s, pictureIndex: i === 0 ? 0 : null }));
    const report = checkDocumentFidelity(text, pictures, script, moved);
    expect(report.ok).toBe(false);
    expect(report.problems.join(" ")).toContain("expected screen 2");
  });
});
