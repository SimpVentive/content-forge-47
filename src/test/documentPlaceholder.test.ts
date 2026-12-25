import { describe, expect, it } from "vitest";
import { isDocumentPlaceholderOnly } from "@/lib/documentPlaceholder";

describe("isDocumentPlaceholderOnly", () => {
  it("blocks the failed-upload warning on its own", () => {
    expect(isDocumentPlaceholderOnly("[Document] Uploaded: 7 QC Tools.docx (15014 KB)\n\nWarning: Could not extract content automatically. Please paste the key topics and notes manually below.")).toBe(true);
  });
  it("blocks the single-line failure and the in-progress message", () => {
    expect(isDocumentPlaceholderOnly("[Document] Uploaded: notes.docx - Could not extract text. Try pasting content directly.")).toBe(true);
    expect(isDocumentPlaceholderOnly("[Document] Extracting content from notes.docx...")).toBe(true);
  });
  it("allows generation once the user has pasted their own notes under the warning", () => {
    expect(isDocumentPlaceholderOnly("[Document] Uploaded: a.docx (10 KB)\n\nWarning: Could not extract content.\n\nFire safety starts with the exits.")).toBe(false);
  });
  it("allows ordinary typed text and empty text is left to the existing checks", () => {
    expect(isDocumentPlaceholderOnly("Fire safety starts with the exits.")).toBe(false);
    expect(isDocumentPlaceholderOnly("")).toBe(false);
  });
});
