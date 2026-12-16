import { describe, expect, it } from "vitest";
import { containsNarratorWord, prepareVerbatimScript } from "@/lib/verbatimScript";

describe("prepareVerbatimScript", () => {
  it("keeps the user's wording exactly", () => {
    const source = "Change is hard for most people. We can learn to adapt.";
    expect(prepareVerbatimScript(source)).toBe(source);
  });

  it("removes the Narrator label but keeps the spoken words", () => {
    expect(prepareVerbatimScript("Narrator: Welcome to the course.\nNarrator - Let us begin."))
      .toBe("Welcome to the course.\nLet us begin.");
  });

  it("removes other speaker labels such as Lady:", () => {
    expect(prepareVerbatimScript("Lady: Welcome you to the course.")).toBe("Welcome you to the course.");
  });

  it("turns a Slide N heading into a new-slide break and keeps its title", () => {
    expect(prepareVerbatimScript("Slide 2 · Renvion at a glance\nNarrator: Thirty years of excellence."))
      .toBe("[NEW SLIDE]\n# Renvion at a glance\nThirty years of excellence.");
  });

  it("drops a line that is only the Narrator label", () => {
    expect(prepareVerbatimScript("Narrator:\nWelcome.")).toBe("Welcome.");
  });

  it("removes bracketed stage notes on their own line", () => {
    expect(prepareVerbatimScript("[IMAGE PLACEHOLDER: office scene]\nWe start here.\n[Pause]"))
      .toBe("We start here.");
  });

  it("removes IMAGE PLACEHOLDER lines, bracketed or not", () => {
    expect(prepareVerbatimScript("IMAGE PLACEHOLDER - Slide 2: Pillars of a circular economy\nWe start here."))
      .toBe("We start here.");
  });

  it("removes 'On screen, not spoken' notes", () => {
    expect(prepareVerbatimScript("On screen, not spoken: Key takeaways\nThe main point is clear."))
      .toBe("The main point is clear.");
  });

  it("collapses the blank lines left behind", () => {
    expect(prepareVerbatimScript("One.\n\n[Pause]\n\n\n\nTwo.")).toBe("One.\n\nTwo.");
  });

  it("normalises Windows line endings", () => {
    expect(prepareVerbatimScript("One.\r\nTwo.")).toBe("One.\nTwo.");
  });

  it("reports whether the word narrator is still present", () => {
    expect(containsNarratorWord("The narrator explains it.")).toBe(true);
    expect(containsNarratorWord("No production words here.")).toBe(false);
  });
});
