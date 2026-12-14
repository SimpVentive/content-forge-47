import { describe, expect, it } from "vitest";
import { splitTopicContentIntoSlides } from "@/lib/slideBuilder";

const texts = (input: string) => splitTopicContentIntoSlides(input, 10).map((chunk) => chunk.text);

describe("[NEW SLIDE] marker", () => {
  it("starts a new slide at the marker", () => {
    expect(texts("First point.\n[NEW SLIDE]\nSecond point.")).toEqual(["First point.", "Second point."]);
  });

  it("never shows the marker on screen", () => {
    const all = texts("A.\n[NEW SLIDE]\nB.\n[new slide]\nC.").join(" ");
    expect(all).not.toMatch(/NEW SLIDE/i);
  });

  it("makes no empty slide when the marker is at the start or end", () => {
    expect(texts("[NEW SLIDE]\nOnly point.\n[NEW SLIDE]")).toEqual(["Only point."]);
  });

  it("leaves text without the marker unchanged", () => {
    expect(texts("A short sentence.")).toEqual(["A short sentence."]);
  });
});

import { buildSlides } from "@/components/contentforge/LearnerPreview";

describe("[NEW SLIDE] through the whole slide builder", () => {
  it("makes two content slides for one topic, and neither shows the marker", () => {
    const topic = "Circular Shift";
    const { slides } = buildSlides({
      architect: JSON.stringify({ modules: [{ module_title: "Module A", topics: [topic] }] }),
      writer: `# Module 1: Module A\n\n## ${topic}\nWe reduce waste at source.\n[NEW SLIDE]\nWe then recover value from it.`,
      assessment: "{}", visual: "{}",
    }, [], "3", 10);
    const content = slides.filter((s) => s.type === "content");
    expect(content.length).toBe(2);
    expect(content.map((s) => s.content).join(" ")).not.toMatch(/NEW SLIDE/i);
  });
});
