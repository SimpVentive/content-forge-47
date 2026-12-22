// Edits to the list of screens of a course: change text, insert, delete, and images.
// Works on plain objects so the same list can be saved, previewed and packaged.

export interface EditableSlide {
  type: string;
  moduleIndex?: number;
  moduleTitle?: string;
  topicIndex?: number;
  topicTitle?: string;
  topicPartIndex?: number;
  topicPartCount?: number;
  content?: string;
  slideHeading?: string;
  visualImageDataUrl?: string;
  visualApproved?: boolean;
  visualImageFromUpload?: boolean;
  [key: string]: unknown;
}

export function setScreenText<T extends EditableSlide>(slides: T[], index: number, text: string): T[] {
  return slides.map((slide, i) => (i === index && slide.type === "content" ? { ...slide, content: text } : slide));
}

/** A new, empty text screen placed after `index` (or first, when index is -1). */
export function insertTextScreenAfter<T extends EditableSlide>(slides: T[], index: number): T[] {
  const anchor = slides[index] ?? slides[slides.length - 1];
  const fresh = {
    type: "content",
    moduleIndex: anchor?.moduleIndex ?? 0,
    moduleTitle: anchor?.moduleTitle ?? "",
    topicIndex: anchor?.topicIndex ?? 0,
    topicTitle: anchor?.topicTitle ?? "",
    topicPartIndex: 0,
    topicPartCount: 1,
    content: "",
    slideHeading: "",
  } as unknown as T;
  const at = index < 0 ? 0 : index + 1;
  return [...slides.slice(0, at), fresh, ...slides.slice(at)];
}

/** Removes a screen. The last remaining screen cannot be removed. */
export function deleteScreen<T extends EditableSlide>(slides: T[], index: number): T[] {
  if (slides.length <= 1 || index < 0 || index >= slides.length) return slides;
  return slides.filter((_, i) => i !== index);
}

export function setScreenImage<T extends EditableSlide>(slides: T[], index: number, dataUrl: string): T[] {
  return slides.map((slide, i) => (i === index && slide.type === "content"
    ? { ...slide, visualImageDataUrl: dataUrl, visualApproved: true, visualImageFromUpload: true }
    : slide));
}

export function removeScreenImage<T extends EditableSlide>(slides: T[], index: number): T[] {
  return slides.map((slide, i) => {
    if (i !== index) return slide;
    const { visualImageDataUrl: _a, visualApproved: _b, visualImageFromUpload: _c, ...rest } = slide;
    return rest as T;
  });
}
