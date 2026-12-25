import { describe, expect, it } from "vitest";
import { docxContent } from "../../supabase/functions/extract-document/documentText";
import { prepareVerbatimScript, SCREEN_BREAK_MARKER } from "@/lib/verbatimScript";
import { parseDocumentScreens } from "@/lib/documentScreens";
import { positionedLinesFromItems, joinIntoParagraphs, type PdfTextItem } from "@/lib/pdfText";

const shownText = (screens: ReturnType<typeof parseDocumentScreens>) => screens.map((s) => s.paragraphs.join("\n"));

describe("<break> as a forced screen break", () => {
  it("Word text: a <break> line ends the screen and is never shown", () => {
    const xml = `<w:document><w:body>${[
      `<w:p><w:r><w:t>Can you guess which defect was recorded most often?</w:t></w:r></w:p>`,
      `<w:p><w:r><w:t>&lt;break&gt;</w:t></w:r></w:p>`,
      `<w:p><w:r><w:t>You are right. Damaged seal.</w:t></w:r></w:p>`,
    ].join("")}</w:body></w:document>`;
    const script = prepareVerbatimScript(docxContent(xml, "").text);
    expect(script).toContain(SCREEN_BREAK_MARKER);
    const screens = parseDocumentScreens(script);
    expect(shownText(screens)).toEqual(["Can you guess which defect was recorded most often?", "You are right. Damaged seal."]);
    expect(JSON.stringify(screens)).not.toContain("break");
  });

  it("PDF text: a <break> line from the PDF reader ends the screen the same way", () => {
    const at = (str: string, y: number) => ({ str, transform: [1, 0, 0, 1, 72, y], width: str.length * 5 });
    const items: PdfTextItem[] = [at("Check sheet question?", 700), at("<break>", 680), at("Answer text.", 660)];
    const lines = joinIntoParagraphs(positionedLinesFromItems(items)).map((l) => l.text).join("\n");
    const screens = parseDocumentScreens(prepareVerbatimScript(lines));
    expect(shownText(screens)).toEqual(["Check sheet question?", "Answer text."]);
    expect(JSON.stringify(screens)).not.toContain("<break>");
  });

  it("a PAUSE and a <break> both end a screen", () => {
    const script = prepareVerbatimScript("Question?\n[PAUSE 5s]\nAnswer.\n<break>\nNext topic.");
    const screens = parseDocumentScreens(script);
    expect(shownText(screens)).toEqual(["Question?", "Answer.", "Next topic."]);
    expect(screens[0].pauseSeconds).toBe(5);
  });

  it("a <break> with nothing after it does not create an empty screen", () => {
    const screens = parseDocumentScreens(prepareVerbatimScript("First part.\n<break>"));
    expect(shownText(screens)).toEqual(["First part."]);
  });
});

import { joinIntoParagraphs as joinLines } from "@/lib/pdfText";
describe("markers in PDF text stay on their own line", () => {
  it("a full-width line before or after <break> or [PAUSE] is not joined to it", () => {
    const row = (text: string, y: number) => ({ text, y, left: 72, right: 540 });
    const out = joinLines([
      row("A full line of text that runs right across the page width for this test case.", 700),
      row("<break>", 686),
      row("A full line of text that runs right across the page width for this test case.", 672),
      row("[PAUSE 5s]", 658),
      row("Closing line.", 644),
    ]).map((p) => p.text);
    expect(out).toContain("<break>");
    expect(out).toContain("[PAUSE 5s]");
    expect(out).toHaveLength(5);
  });
});
