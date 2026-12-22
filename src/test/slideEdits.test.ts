import { describe, expect, it } from "vitest";
import { deleteScreen, insertTextScreenAfter, removeScreenImage, setScreenImage, setScreenText, type EditableSlide } from "@/lib/slideEdits";

const base = (): EditableSlide[] => [
  { type: "title", moduleTitle: "M" },
  { type: "content", moduleTitle: "M", content: "One." },
  { type: "content", moduleTitle: "M", content: "Two." },
];

describe("slide edits", () => {
  it("changes the text of a content screen only", () => {
    const out = setScreenText(base(), 1, "Changed.");
    expect(out[1].content).toBe("Changed.");
    expect(setScreenText(base(), 0, "x")[0].content).toBeUndefined();
  });

  it("inserts an empty text screen after the chosen screen", () => {
    const out = insertTextScreenAfter(base(), 1);
    expect(out.length).toBe(4);
    expect(out[2].type).toBe("content");
    expect(out[2].content).toBe("");
    expect(out[3].content).toBe("Two.");
  });

  it("deletes a screen but never the last one", () => {
    expect(deleteScreen(base(), 1).map((s) => s.content)).toEqual([undefined, "Two."]);
    expect(deleteScreen([{ type: "content", content: "only" }], 0).length).toBe(1);
  });

  it("adds and removes an image on a content screen", () => {
    const withImage = setScreenImage(base(), 1, "data:image/png;base64,AAA");
    expect(withImage[1].visualImageDataUrl).toBe("data:image/png;base64,AAA");
    expect(withImage[1].visualImageFromUpload).toBe(true);
    const without = removeScreenImage(withImage, 1);
    expect(without[1].visualImageDataUrl).toBeUndefined();
    expect(without[1].content).toBe("One.");
  });

  it("does not add images to title screens", () => {
    expect(setScreenImage(base(), 0, "data:x")[0].visualImageDataUrl).toBeUndefined();
  });
});
