// Document fidelity check: compares an uploaded document with the screens the learner will see.
// Deterministic (no AI): every kept line must appear, in order, and every picture must sit on the
// screen that holds the text it came before.
import type { DocumentScreen } from "@/lib/documentScreens";

export interface FidelityPicture {
  /** Index of the text line the picture comes before (same numbering as the document text). */
  line?: number | null;
}

export interface PictureCheck {
  index: number;
  expectedScreen: number | null;
  actualScreens: number[];
  ok: boolean;
}

export interface FidelityReport {
  ok: boolean;
  /** Document lines the script kept, but that are not on any screen. These are errors. */
  lostLines: string[];
  /** Document lines the script removed on purpose (production notes, stage notes). Listed for review only. */
  removedLines: string[];
  /** Screens whose text is out of the document's order. */
  outOfOrder: string[];
  pictures: PictureCheck[];
  problems: string[];
}

const MARKER = /^\s*(\[(PAUSE|SCREEN BREAK|NEW SLIDE|CHAPTER|PICTURE)\b[^\]]*\]|<break>|#\s)/i;

const norm = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * @param documentText the text the document was read as (its lines are what the picture anchors count)
 * @param pictures the pictures with their anchors, in the order the script numbered them
 * @param script the script built from the document (prepareVerbatimScript output)
 * @param screens the learner screens built from that script (parseDocumentScreens output)
 */
export function checkDocumentFidelity(
  documentText: string,
  pictures: FidelityPicture[],
  script: string,
  screens: DocumentScreen[],
): FidelityReport {
  const docLines = documentText.replace(/\r\n?/g, "\n").split("\n");
  const sourceLines = docLines.map(norm).filter((l) => l && !MARKER.test(l));
  const scriptLines = script.replace(/\r\n?/g, "\n").split("\n").map(norm).filter((l) => l && !MARKER.test(l));

  // Each screen's text, in order, with its index.
  const screenTexts = screens.map((screen) => screen.paragraphs.map(norm).join("\n"));
  const allScreenText = screenTexts.join("\n");

  const lostLines: string[] = [];
  for (const line of scriptLines) {
    if (!allScreenText.includes(line)) lostLines.push(line);
  }

  const removedLines = sourceLines.filter((line) => !scriptLines.includes(line));

  // Order: the screen each kept line is found on must never go back to an earlier screen.
  const outOfOrder: string[] = [];
  let last = -1;
  for (const line of scriptLines) {
    const at = screens.findIndex((_, i) => screenTexts[i].includes(line));
    if (at === -1) continue;
    if (at < last) outOfOrder.push(line);
    last = Math.max(last, at);
  }

  // Pictures: each one must be on exactly one screen, and that screen must hold the text it came before.
  const pictureChecks: PictureCheck[] = pictures.map((picture, index) => {
    const actualScreens = screens.flatMap((screen, s) => (screen.pictureIndex === index ? [s] : []));
    let expectedScreen: number | null = null;
    if (typeof picture.line === "number") {
      // The text the picture came before: the next kept document line at or after its anchor.
      for (let l = picture.line; l < docLines.length; l++) {
        const text = norm(docLines[l]);
        if (!text || MARKER.test(text)) continue;
        const at = screenTexts.findIndex((t) => t.includes(text));
        if (at !== -1) { expectedScreen = at; break; }
      }
      if (expectedScreen === null) expectedScreen = screens.length ? screens.length - 1 : null; // after all text
    }
    const ok = actualScreens.length === 1 && (expectedScreen === null || actualScreens[0] === expectedScreen);
    return { index, expectedScreen, actualScreens, ok };
  });

  const problems: string[] = [];
  for (const line of lostLines) problems.push(`Text not on any screen: "${line.slice(0, 80)}"`);
  for (const line of outOfOrder) problems.push(`Text out of order: "${line.slice(0, 80)}"`);
  for (const p of pictureChecks) {
    if (p.actualScreens.length === 0) problems.push(`Picture ${p.index + 1} is not on any screen`);
    else if (p.actualScreens.length > 1) problems.push(`Picture ${p.index + 1} is on ${p.actualScreens.length} screens`);
    else if (!p.ok) problems.push(`Picture ${p.index + 1} is on screen ${p.actualScreens[0] + 1}, expected screen ${(p.expectedScreen ?? 0) + 1}`);
  }

  return { ok: problems.length === 0, lostLines, removedLines, outOfOrder, pictures: pictureChecks, problems };
}
