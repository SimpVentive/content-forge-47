import { describe, expect, it } from "vitest";
import { checkRepagination, splitDocumentSections } from "@/lib/repaginationGuardrail";

const doc = [
  "Slide 1 · Welcome",
  "Lady: Welcome to Renvion. The Shape of Recovered Value.",
  "Slide 2 · Renvion at a glance",
  "Narrator: Thirty years of excellence in sustainability. Enabling sustainable cities.",
  "Slide 3 · Ramky Group",
  "Narrator: Ramky Group is a diversified business group operating in infrastructure.",
].join("\n");

describe("splitDocumentSections", () => {
  it("splits at Slide N lines and keeps numbers and titles", () => {
    const sections = splitDocumentSections(doc);
    expect(sections.map((s) => [s.number, s.title])).toEqual([[1, "Welcome"], [2, "Renvion at a glance"], [3, "Ramky Group"]]);
  });

  it("treats a document with no Slide lines as one section", () => {
    expect(splitDocumentSections("Just some text.")).toHaveLength(1);
  });
});

describe("checkRepagination", () => {
  it("passes when each section has one screen, in order", () => {
    const report = checkRepagination(doc, [
      "Welcome to Renvion. The Shape of Recovered Value.",
      "Thirty years of excellence in sustainability. Enabling sustainable cities.",
      "Ramky Group is a diversified business group operating in infrastructure.",
    ]);
    expect(report.ok).toBe(true);
    expect(report.screensPerSection).toEqual([1, 1, 1]);
  });

  it("flags a section cut into too many screens", () => {
    const longDoc = [
      "Slide 1 · Long section",
      "Narrator: Alpha beta gamma delta. Epsilon zeta eta theta. Iota kappa lambda mu. Nu xi omicron pi.",
    ].join("\n");
    const screens = [
      "Alpha beta gamma delta.",
      "Epsilon zeta eta theta.",
      "Iota kappa lambda mu.",
      "Nu xi omicron pi.",
    ];
    expect(checkRepagination(longDoc, screens, 4).ok).toBe(true);
    const tight = checkRepagination(longDoc, screens, 2);
    expect(tight.ok).toBe(false);
    expect(tight.problems.some((p) => p.includes("Slide 1 (Long section) is split into 4 screens (limit 2)."))).toBe(true);
  });

  it("flags screens that appear out of document order", () => {
    const report = checkRepagination(doc, [
      "Ramky Group is a diversified business group operating in infrastructure.",
      "Thirty years of excellence in sustainability.",
    ]);
    expect(report.problems.some((p) => p.includes("out of order"))).toBe(true);
  });

  it("flags a document section that has no screen", () => {
    const report = checkRepagination(doc, ["Welcome to Renvion. The Shape of Recovered Value."]);
    expect(report.problems.some((p) => p.includes("Slide 2") && p.includes("has no screen"))).toBe(true);
    expect(report.problems.some((p) => p.includes("Slide 3") && p.includes("has no screen"))).toBe(true);
  });

  it("flags a screen whose text is not in the document", () => {
    const report = checkRepagination(doc, ["Completely invented sentence about something else entirely."]);
    expect(report.problems.some((p) => p.includes("not in the document"))).toBe(true);
  });
});
