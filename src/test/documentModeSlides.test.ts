import { parseDocumentScreens } from "@/lib/documentScreens";
import { describe, expect, it } from "vitest";
import { buildSlides } from "@/components/contentforge/LearnerPreview";

const script = [
  "[NEW SLIDE]",
  "# Renvion at a glance",
  "Thirty years of excellence in sustainability.",
  "[NEW SLIDE]",
  "# Ramky Group",
  "Ramky Group is a diversified group.",
  "[NEW SLIDE]",
  "# Leadership team",
  "The leadership team meets monthly.",
].join("\n");

const question = (n: number) => ({ question: `Q${n}?`, options: ["A", "B", "C", "D"], correct_answer: "A", explanation: "" });

describe("document mode screens", () => {
  const raw: any = {
    writer: script,
    architect: JSON.stringify({ modules: [{ module_title: "Module 1", topics: [{ topic_title: "Something else" }] }] }),
    assessment: JSON.stringify({ mcq: [question(1), question(2), question(3)] }),
    visual: JSON.stringify({
      verbatimScript: true,
      documentPictures: [{ name: "a.png", mimeType: "image/png", dataUrl: "data:a", sectionNumber: 3, sectionTitle: "Ramky Group" }],
    }),
  };

  it("keeps every document slide together, followed by all quiz questions without a summary screen", () => {
    const { slides } = buildSlides(raw, [], "5 min", 10, "standard" as any);
    const kinds = slides.map((s: any) => (s.type === "content" ? `content:${s.slideHeading}` : s.type));
    expect(kinds).toEqual(["title", "content:Renvion at a glance", "content:Ramky Group", "content:Leadership team", "assessment", "assessment", "assessment"]);
    expect(slides.filter((s) => s.type === "assessment").map((s) => s.question?.question)).toEqual(["Q1?", "Q2?", "Q3?"]);
    expect(slides.filter((s) => s.type === "content").map((s) => s.content)).toEqual([
      "Thirty years of excellence in sustainability.",
      "Ramky Group is a diversified group.",
      "The leadership team meets monthly.",
    ]);
  });

  it("adds no quiz screens when no assessment questions were authored", () => {
    const { slides } = buildSlides({ ...raw, assessment: "{}" }, [], "5 min", 10, "standard" as any);
    expect(slides.map((s) => s.type)).toEqual(["title", "content", "content", "content"]);
  });

  it("keeps the picture on its section", () => {
    const { slides } = buildSlides(raw, [], "5 min", 10, "standard" as any);
    const ramky = slides.find((s: any) => s.slideHeading === "Ramky Group") as any;
    expect(ramky.visualImageDataUrl).toBe("data:a");
  });

  it("never shows the title page or a production note, also in a course saved before they were removed", () => {
    const saved = "Renvion\n Induction: E-Learning Script\n[NEW SLIDE]\n# Welcome\nRenvion welcomes you.\n[NEW SLIDE]\n# At a glance (THIS INFO GRAPHIC TO BE PLACED on CONFIRMATION)\nThirty years.";
    const screens = parseDocumentScreens(saved);
    expect(screens.map((s) => [s.heading, s.paragraphs])).toEqual([["Welcome", ["Renvion welcomes you."]], ["At a glance", ["Thirty years."]]]);
  });
});
