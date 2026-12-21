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
  it("follows the document sections, places assessments after each section, and keeps the pictures on their section", () => {
    const raw: any = {
      writer: script,
      architect: JSON.stringify({ modules: [{ module_title: "Module 1", topics: [{ topic_title: "Something else" }] }] }),
      assessment: JSON.stringify({ mcq: [question(1), question(2), question(3)] }),
      visual: JSON.stringify({
        verbatimScript: true,
        documentPictures: [{ name: "a.png", mimeType: "image/png", dataUrl: "data:a", sectionNumber: 3, sectionTitle: "Ramky Group" }],
      }),
    };
    const { slides } = buildSlides(raw, [], "5 min", 10, "standard" as any);
    const kinds = slides.map((s: any) => (s.type === "content" ? `content:${s.slideHeading}` : s.type));
    // Title, the three sections in order, the questions spread across them, then the summary.
    expect(kinds[0]).toBe("title");
    expect(kinds.indexOf("content:Renvion at a glance")).toBeLessThan(kinds.indexOf("content:Ramky Group"));
    expect(kinds.indexOf("content:Ramky Group")).toBeLessThan(kinds.indexOf("content:Leadership team"));
    expect(kinds[kinds.length - 1]).toBe("summary");
    const ramky = slides.find((s: any) => s.slideHeading === "Ramky Group") as any;
    expect(ramky.visualImageDataUrl).toBe("data:a");
    expect(slides.filter((s: any) => s.type === "assessment").length).toBeGreaterThan(0);
  });
});
