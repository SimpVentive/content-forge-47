import { describe, expect, it } from "vitest";
import { buildSlides } from "@/components/contentforge/LearnerPreview";
import { serializeCourseData } from "@/lib/learnerScormPackage";
import { extractEmbeddedCourseJson } from "@/lib/scormImport";
import { insertTextScreenAfter, setScreenText, deleteScreen } from "@/lib/slideEdits";

const rawOutputs: any = {
  writer: "[NEW SLIDE]\n# Renvion at a glance\nThirty years of excellence.\n[NEW SLIDE]\n# Ramky Group\nRamky Group is diversified.",
  architect: JSON.stringify({ modules: [{ module_title: "Module 1", topics: [{ topic_title: "T" }] }] }),
  visual: JSON.stringify({ verbatimScript: true }),
  assessment: "{}",
};

describe("SCORM editor round trip", () => {
  it("edited screens are what the package builds, and survive being embedded and read back", () => {
    const built = buildSlides(rawOutputs, [], "5 min", 10, "standard" as any).slides as any[];
    let edited = setScreenText(built, 1, "Our work spans four areas.");
    edited = insertTextScreenAfter(edited, 1);
    edited = deleteScreen(edited, edited.length - 1);

    const props = { courseTitle: "Induction", rawOutputs: { ...rawOutputs, slidesOverride: edited } };
    // What the package builds from the stored course:
    const inPackage = buildSlides(props.rawOutputs, [], "5 min", 10, "standard" as any).slides as any[];
    expect(inPackage.map((s) => s.content)).toEqual(edited.map((s) => s.content));
    expect(inPackage.find((s) => s.content === "Our work spans four areas.")).toBeTruthy();

    // What the editor reads back from the package file:
    const html = `<script>window.__CONTENTFORGE_COURSE__=${serializeCourseData(props)};</script>`;
    const back = JSON.parse(extractEmbeddedCourseJson(html) as string);
    expect(back.rawOutputs.slidesOverride.length).toBe(edited.length);
    expect(back.rawOutputs.slidesOverride[1].content).toBe("Our work spans four areas.");
  });

  it("without edits the package keeps the screens built from the outputs", () => {
    const built = buildSlides(rawOutputs, [], "5 min", 10, "standard" as any).slides as any[];
    const again = buildSlides({ ...rawOutputs, slidesOverride: undefined }, [], "5 min", 10, "standard" as any).slides as any[];
    expect(again.length).toBe(built.length);
  });
});
