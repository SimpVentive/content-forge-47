import { describe, expect, it } from "vitest";
import { buildSlides } from "@/components/contentforge/SlidePreview";

const script = [
  "[NEW SLIDE]", "# Renvion at a glance", "Thirty years of excellence in sustainability.",
  "[NEW SLIDE]", "# Ramky Group", "Ramky Group is a diversified group.",
].join("\n");

describe("output panel slide preview in document mode", () => {
  it("shows one group per document section and the section picture on its first screen", () => {
    const visual = JSON.stringify({
      verbatimScript: true,
      documentPictures: [{ name: "r.png", mimeType: "image/png", dataUrl: "data:ramky", sectionTitle: "Ramky Group" }],
    });
    const slides = buildSlides("{}", visual, script, "Induction");
    const content = slides.filter((s) => s.type === "content");
    expect(content.map((s) => s.topicTitle)).toEqual(["Renvion at a glance", "Ramky Group"]);
    expect(content[1].imageDataUrl).toBe("data:ramky");
    expect(content[0].imageDataUrl).toBeUndefined();
  });

  it("keeps the original topic-based preview when document mode is off", () => {
    const slides = buildSlides(JSON.stringify({ modules: [{ module_title: "M1", topics: [{ topic_title: "T1" }] }] }), "{}", "", "Course");
    expect(slides.length).toBeGreaterThan(0);
  });
});
