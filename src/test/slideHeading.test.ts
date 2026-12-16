import { describe, expect, it } from "vitest";
import { splitTopicContentIntoSlides } from "@/lib/slideBuilder";

describe("script headings become slide headings", () => {
  it("gives each slide its own heading and leaves the heading out of the text", () => {
    const script = [
      "[NEW SLIDE]",
      "# Renvion at a glance",
      "Thirty years of excellence in sustainability.",
      "[NEW SLIDE]",
      "# Our leadership",
      "The leadership team meets every month.",
    ].join("\n");
    const chunks = splitTopicContentIntoSlides(script, 5);
    expect(chunks.map((c) => c.heading)).toEqual(["Renvion at a glance", "Our leadership"]);
    for (const chunk of chunks) expect(chunk.text).not.toMatch(/#/);
    expect(chunks[0].text).toContain("Thirty years of excellence");
  });

  it("slides without a heading have none", () => {
    const chunks = splitTopicContentIntoSlides("Just some plain text for one slide.", 5);
    expect(chunks.every((c) => c.heading === undefined)).toBe(true);
  });
});
