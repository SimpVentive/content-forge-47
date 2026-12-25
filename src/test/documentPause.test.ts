import { describe, expect, it } from "vitest";
import { PAUSE_MARKER, prepareVerbatimScript } from "@/lib/verbatimScript";
import { parseDocumentScreens } from "@/lib/documentScreens";
import { buildSlides } from "@/components/contentforge/LearnerPreview";

// "[PAUSE 10s]" in an uploaded document: the learner waits 10 seconds after that screen's narration.
const script = [
  "Slide 1 · Defects",
  "A packaging line inspected 100 cartons.",
  "Stop and think about the last defect you saw.",
  "[PAUSE 10s]",
  "Now compare it with the table.",
  "Slide 2 · Next step",
  "Log every defect before you start the shift.",
].join("\n");

describe("pause markers in an unchanged document", () => {
  it("recognises the pause line in its usual forms", () => {
    expect(PAUSE_MARKER.test("[PAUSE 10s]")).toBe(true);
    expect(PAUSE_MARKER.test("[pause 10 seconds]")).toBe(true);
    expect(PAUSE_MARKER.test("  [Pause 5]  ")).toBe(true);
    expect(PAUSE_MARKER.test("[Pause]")).toBe(false);
    expect(PAUSE_MARKER.test("Pause for ten seconds.")).toBe(false);
  });

  it("keeps the pause through the script cleanup, normalised to seconds", () => {
    const prepared = prepareVerbatimScript(script);
    expect(prepared.split("\n")).toContain("[PAUSE 10s]");
  });

  it("puts the pause on the screen it follows, and starts a new screen after it", () => {
    const screens = parseDocumentScreens(prepareVerbatimScript(script));
    expect(screens).toHaveLength(3);
    expect(screens[0].paragraphs).toEqual([
      "A packaging line inspected 100 cartons.",
      "Stop and think about the last defect you saw.",
    ]);
    expect(screens[0].pauseSeconds).toBe(10);
    expect(screens[1].paragraphs).toEqual(["Now compare it with the table."]);
    expect(screens[1].pauseSeconds).toBeNull();
    expect(screens[2].pauseSeconds).toBeNull();
  });

  it("does not add an empty screen for a pause at the end of a section", () => {
    const screens = parseDocumentScreens(prepareVerbatimScript("Slide 1 · Only\nA line of text.\n[PAUSE 3s]\nSlide 2 · Next\nAnother line."));
    expect(screens.map((s) => s.paragraphs)).toEqual([["A line of text."], ["Another line."]]);
    expect(screens[0].pauseSeconds).toBe(3);
  });

  it("carries the pause onto the learner's content screen, and leaves other screens alone", () => {
    const visual = JSON.stringify({ verbatimScript: true, documentPagination: "slides", documentPictures: [] });
    const architect = JSON.stringify({ modules: [{ module_title: "Induction", topics: ["A"] }] });
    const { slides } = buildSlides({ writer: prepareVerbatimScript(script), architect, visual, assessment: "{}" } as any, [], "5 min", 10, "standard" as any);
    const content = slides.filter((s: any) => s.type === "content") as any[];
    expect(content.map((s) => s.pauseSeconds)).toEqual([10, undefined, undefined]);
    expect(content.some((s) => /\[PAUSE/.test(String(s.content)))).toBe(false);
  });
});
