import { describe, expect, it } from "vitest";
import { docxContent, SLIDE_LINE } from "../../supabase/functions/extract-document/documentText";
import { SLIDE_HEADING, documentPaginationOf, prepareVerbatimScript, withoutProductionNotes } from "@/lib/verbatimScript";
import { parseDocumentScreens } from "@/lib/documentScreens";
import { buildSlideNarration, buildSlides, inferContentTemplate } from "@/components/contentforge/LearnerPreview";

// "Use uploaded document without change": the output is exactly the document.
const rels = [1, 2, 3, 4]
  .map((n) => `<Relationship Id="rId${n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${n}.png"/>`)
  .join("");
const p = (inner: string, style = "") => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${inner}</w:p>`;
const t = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const pic = (n: number) => `<w:r><w:drawing><a:blip r:embed="rId${n}"/></w:drawing></w:r>`;
const xml = `<w:document><w:body>${[
  p(t("Induction script"), "Heading1"),
  p(t("Slide 1 · Welcome"), "Heading3"),
  p(pic(1)),
  p(t("On screen, not spoken: October 2026")),
  // one word stored as two runs: no space may appear inside it
  p(t("Lady: Ren") + t("vion welcomes you &amp; your team.")),
  p(t("Leadership"), "Heading2"),
  p(t("Slide 2 · Founder"), "Heading3"),
  p(t("Narrator: First paragraph. It has two sentences.")),
  p(t("Narrator: : Second paragraph?")),
  p(pic(2)),
  // heading and narration in one paragraph, separated by a manual line break
  p(t("Slide 3: Claims") + `<w:r><w:br/><w:br/></w:r>` + pic(3) + t("[Narrator: Before the second picture.")),
  p(pic(4) + t("Narrator: After the second picture.")),
  p(t("Voice-over note: read @ as at.")),
].join("")}</w:body></w:document>`;

describe("uploaded document, used without change", () => {
  const content = docxContent(xml, rels);
  const script = prepareVerbatimScript(content.text, content.pictures);
  const screens = parseDocumentScreens(script);

  it("reads the wording exactly: no space inside a word, entities decoded, line breaks kept", () => {
    expect(content.text).toContain("Lady: Renvion welcomes you & your team.");
    expect(content.text.split("\n")).toContain("Slide 3: Claims");
    expect(content.text.split("\n")[0]).toBe("# Induction script");
  });

  it("uses the same slide-heading rule in the reader and in the app", () => {
    expect(SLIDE_LINE.source).toBe(SLIDE_HEADING.source);
    expect(documentPaginationOf(content.text)).toBe("slides");
  });

  it("makes one screen per document slide, and a further screen only where a slide has a second picture", () => {
    expect(screens.map((s) => [s.heading, s.partIndex + 1, s.partCount])).toEqual([
      ["Welcome", 1, 1],
      ["Founder", 1, 1],
      ["Claims", 1, 2],
      ["Claims", 2, 2],
    ]);
  });

  it("keeps every paragraph word for word, without labels, stage notes or the document title", () => {
    expect(screens.map((s) => s.paragraphs)).toEqual([
      ["Renvion welcomes you & your team."],
      ["First paragraph. It has two sentences.", "Second paragraph?"],
      ["Before the second picture."],
      ["After the second picture."],
    ]);
  });

  it("puts each picture on the screen of the slide it sits in, also one standing just above the next slide heading", () => {
    const names = screens.map((s) => (s.pictureIndex === null ? null : content.pictures[s.pictureIndex].path));
    expect(names).toEqual(["word/media/image1.png", "word/media/image2.png", "word/media/image3.png", "word/media/image4.png"]);
  });

  it("uses a document heading between slides as the chapter, never as slide text", () => {
    expect(screens.map((s) => s.chapter)).toEqual(["", "Leadership", "Leadership", "Leadership"]);
  });

  it("shows and speaks the document's screens unchanged in the learner course", () => {
    const raw: any = {
      writer: script,
      architect: JSON.stringify({ modules: [{ module_title: "Module 1", topics: ["Anything"] }] }),
      assessment: "{}",
      visual: JSON.stringify({
        verbatimScript: true,
        documentPagination: "slides",
        documentPictures: content.pictures.map((picture) => ({ name: picture.path, dataUrl: `data:${picture.path}` })),
      }),
    };
    const { slides } = buildSlides(raw, [], "5 min", 3, "standard" as any);
    const lesson = slides.filter((s: any) => s.type === "content") as any[];
    expect(lesson.map((s) => s.slideHeading)).toEqual(["Welcome", "Founder", "Claims", "Claims"]);
    expect(lesson.map((s) => s.visualImageDataUrl)).toEqual([1, 2, 3, 4].map((n) => `data:word/media/image${n}.png`));
    expect(lesson.map((s) => buildSlideNarration(s))).toEqual([
      "Renvion welcomes you & your team.",
      "First paragraph. It has two sentences. Second paragraph?",
      "Before the second picture.",
      "After the second picture.",
    ]);
    // No screen is rebuilt into a scenario or consolidation layout.
    expect(lesson.every((s) => inferContentTemplate(s, true) === "guided-notes")).toBe(true);
  });

  it("leaves out the title page above the first slide, whether or not it is styled as a heading", () => {
    const out = prepareVerbatimScript("Renvion\n Induction: E-Learning Script\nSlide 1 · Welcome\nLady: Renvion welcomes you.");
    expect(out).toBe("[NEW SLIDE]\n# Welcome\nRenvion welcomes you.");
  });

  it("removes a note to the production team from a slide heading and keeps ordinary brackets", () => {
    expect(withoutProductionNotes("Renvion at a glance (THIS INFO GRAPHIC TO BE PLACED on CONFIRMATION)")).toBe("Renvion at a glance");
    expect(withoutProductionNotes("Overview [image to be added]")).toBe("Overview");
    expect(withoutProductionNotes("Municipal solid waste (MSW)")).toBe("Municipal solid waste (MSW)");
    expect(withoutProductionNotes("Renvion ethics (part one)")).toBe("Renvion ethics (part one)");
    expect(prepareVerbatimScript("Slide 2 · At a glance (THIS INFO GRAPHIC TO BE PLACED on CONFIRMATION)\nNarrator: Thirty years.")).toBe("[NEW SLIDE]\n# At a glance\nThirty years.");
  });

  it("does not read a hyphenated word as a speaker label", () => {
    expect(prepareVerbatimScript("Man-made hazards are common.")).toBe("Man-made hazards are common.");
  });

  it("pages a document without slide headings at its own headings, splitting only long passages", () => {
    const source = "# Safety\nWear a helmet.\n## Fire\nKnow the exits.";
    expect(documentPaginationOf(source)).toBe("headings");
    const out = parseDocumentScreens(prepareVerbatimScript(source), { paginate: (text) => [text] });
    expect(out.map((s) => [s.heading, s.paragraphs])).toEqual([["Safety", ["Wear a helmet."]], ["Fire", ["Know the exits."]]]);
  });
});
