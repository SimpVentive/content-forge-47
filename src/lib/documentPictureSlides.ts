// Puts each picture from the uploaded document on the first screen of the section it sits under.
// A section is a "Slide N · title" block; its screens carry the title as slideHeading.

export interface SectionPicture {
  name: string;
  mimeType: string;
  dataUrl: string;
  sectionNumber: number | null;
  sectionTitle: string;
}

export interface PictureSlideLike {
  type: string;
  slideHeading?: string;
  visualImageDataUrl?: string;
  visualApproved?: boolean;
  visualImageFromUpload?: boolean;
}

function key(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Returns the same slides, with the document picture of each section on its first screen. */
export function attachDocumentPictures<T extends PictureSlideLike>(slides: T[], pictures: SectionPicture[] | undefined | null): T[] {
  if (!Array.isArray(pictures) || pictures.length === 0) return slides;
  const byTitle = new Map<string, SectionPicture>();
  for (const picture of pictures) {
    const k = key(picture.sectionTitle || "");
    if (k && !byTitle.has(k)) byTitle.set(k, picture);
  }
  const done = new Set<string>();
  return slides.map((slide) => {
    if (slide.type !== "content" || !slide.slideHeading) return slide;
    const k = key(slide.slideHeading);
    const picture = byTitle.get(k);
    if (!picture || done.has(k)) return slide;
    done.add(k);
    return { ...slide, visualImageDataUrl: picture.dataUrl, visualApproved: true, visualImageFromUpload: true };
  });
}
