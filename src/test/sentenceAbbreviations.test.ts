import { describe, expect, it } from "vitest";
import { splitSentences } from "@/lib/slideBuilder";

describe("splitSentences keeps abbreviations together", () => {
  it("does not split after Mr. (the screen case), with or without a space", () => {
    expect(splitSentences("Today the company is growing under the leadership of Mr. Ishan the CEO. Aided by a team.")).toEqual([
      "Today the company is growing under the leadership of Mr. Ishan the CEO.",
      "Aided by a team.",
    ]);
    expect(splitSentences("Led by Mr.Ishan the CEO.")).toEqual(["Led by Mr. Ishan the CEO."]);
  });

  it("keeps Dr. and Mrs. together", () => {
    expect(splitSentences("Ask Dr. Rao or Mrs. Iyer for help. They can help.")).toEqual(["Ask Dr. Rao or Mrs. Iyer for help.", "They can help."]);
  });

  it("keeps initials together", () => {
    expect(splitSentences("Written by J. K. Rowling. It sold well.")).toEqual(["Written by J. K. Rowling.", "It sold well."]);
  });

  it("keeps decimals together", () => {
    expect(splitSentences("Revenue grew 3.5 percent. Costs fell.")).toEqual(["Revenue grew 3.5 percent.", "Costs fell."]);
  });

  it("still splits ordinary sentences", () => {
    expect(splitSentences("One point. Another point! A question?")).toEqual(["One point.", "Another point!", "A question?"]);
  });
});
