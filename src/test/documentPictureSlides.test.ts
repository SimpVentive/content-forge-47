import { describe, expect, it } from "vitest";
import { attachDocumentPictures, type PictureSlideLike, type SectionPicture } from "@/lib/documentPictureSlides";

const pic = (title: string, n: number): SectionPicture => ({ name: `p${n}.png`, mimeType: "image/png", dataUrl: `data:${n}`, sectionNumber: n, sectionTitle: title });

describe("attachDocumentPictures", () => {
  it("puts a section's picture on its first screen only", () => {
    const slides: PictureSlideLike[] = [
      { type: "content", slideHeading: "Leadership team" },
      { type: "content", slideHeading: "Leadership team" },
      { type: "content", slideHeading: "Ramky Group" },
    ];
    const out = attachDocumentPictures(slides, [pic("Leadership team", 7)]);
    expect(out[0].visualImageDataUrl).toBe("data:7");
    expect(out[1].visualImageDataUrl).toBeUndefined();
    expect(out[2].visualImageDataUrl).toBeUndefined();
  });

  it("matches titles regardless of case and punctuation", () => {
    const out = attachDocumentPictures<PictureSlideLike>([{ type: "content", slideHeading: "Renvion at a glance" }], [pic("renvion AT a glance!", 1)]);
    expect(out[0].visualImageDataUrl).toBe("data:1");
  });

  it("leaves slides alone when there are no pictures", () => {
    const slides: PictureSlideLike[] = [{ type: "content", slideHeading: "Welcome" }];
    expect(attachDocumentPictures(slides, [])).toBe(slides);
    expect(attachDocumentPictures(slides, undefined)).toBe(slides);
  });

  it("does not touch assessment slides", () => {
    const out = attachDocumentPictures<PictureSlideLike>([{ type: "assessment", slideHeading: "Welcome" }], [pic("Welcome", 1)]);
    expect(out[0].visualImageDataUrl).toBeUndefined();
  });
});
