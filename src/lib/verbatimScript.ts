// "Use uploaded document without change": the uploaded script is used word for word.
// Only production labels are removed, so the learner never hears or sees them:
//   - a speaker label at the start of a line: "Narrator:", "Lady:", "Man:" and similar
//   - a line that is only a bracketed stage note, e.g. [IMAGE PLACEHOLDER ...] or [Pause]
//   - a line that is only an "On screen, not spoken" or "Voice-over note" note
//   - a note to the production team inside a slide heading, e.g. "(THIS INFOGRAPHIC TO BE PLACED on CONFIRMATION)"
//   - the title page: anything written above the first "Slide N" heading, e.g. "Induction: E-Learning Script"
// Everything else is kept exactly as the user wrote it.
//
// The result also carries the document's own structure as marker lines, which never reach the learner:
//   [NEW SLIDE]      a "Slide N · title" heading: the document's page break. The title follows as "# title".
//   [CHAPTER] title  a document heading that groups slides (Word Heading 1 / Heading 2).
//   [PICTURE n]      picture n of the document sits here (1-based).
// A document without "Slide N" headings is paged at its own headings instead.

/** "Slide 4 · Title", "Slide 4: Title", "Slide 4 - Title" or "Slide 4" alone. Same rule as the document reader. */
export const SLIDE_HEADING = /^\s*slide\s+(\d+)\s*(?:[·.:–—-]\s*(.*))?$/i;
/** A heading line: "# Title" (the document reader marks Word headings this way). */
export const DOCUMENT_HEADING = /^\s*#{1,3}\s+(.+?)\s*$/;
export const PICTURE_MARKER = /^\s*\[PICTURE (\d+)\]\s*$/;
export const CHAPTER_MARKER = /^\s*\[CHAPTER\]\s*(.*)$/;
/** "[PAUSE 10s]": the learner must wait this many seconds after the screen's narration before Next is allowed. */
// A line that is only <break> is a forced screen break written by the author. It is never shown or read.
export const SCREEN_BREAK_LINE = /^\s*<break>\s*$/i;
export const SCREEN_BREAK_MARKER = "[SCREEN BREAK]";

export const PAUSE_MARKER = /^\s*\[\s*pause\s+(\d+)\s*(?:s|sec|secs|seconds?)?\s*\]\s*$/i;

// A speaker label needs a colon, or a dash with spaces around it, so "Man-made" is not read as a label.
const NARRATOR_LABEL = /^\s*(\[?)\s*(narrator|lady|man|woman|host|presenter|speaker)\s*(?::|\s[-–—]\s)[\s:]*/i;
const BRACKETED_ONLY = /^\s*\[[^\]]*\]\s*$/;
const ON_SCREEN_NOTE = /^\s*\(?\s*on[- ]screen\b[^\n]*not spoken[^\n]*$/i;
const VOICE_OVER_NOTE = /^\s*\(?\s*voice[- ]?over note\b/i;
const IMAGE_PLACEHOLDER = /^\s*\[?\s*IMAGE PLACEHOLDER\b/i;
// Directions to the designer, such as "Figure / sample: Show five bars" or "Build note: ...". Learners never hear them.
const PRODUCTION_DIRECTION = /^\s*(figure\s*\/\s*sample|figure\s*:|build note\b|visual\s*:|image\s*:|graphic\s*:|designer note\b)/i;

// A note to the production team in brackets: it names a production task, or is written mostly in capitals.
const BRACKETED_NOTE = /\s*[(\[]([^()\[\]]*)[)\]]/g;
const PRODUCTION_WORDS = /\b(to be (placed|added|inserted|confirmed|decided|updated|replaced|finali[sz]ed|provided|shared)|placeholder|info\s?graphic|tbc|tbd|on confirmation|insert (image|picture|graphic|video)|not spoken|for (the )?(designer|developer|editor|production))\b/i;

function isProductionNote(note: string): boolean {
  if (PRODUCTION_WORDS.test(note)) return true;
  const words = note.split(/\s+/).filter((word) => /[a-z]/i.test(word));
  const capitals = words.filter((word) => word.length > 1 && word === word.toUpperCase());
  return words.length >= 3 && capitals.length / words.length >= 0.6;
}

/** A heading without the production notes written into it; other brackets, such as "(MSW)" or "(part one)", stay. */
export function withoutProductionNotes(heading: string): string {
  const cleaned = heading.replace(BRACKETED_NOTE, (whole, note: string) => (isProductionNote(note) ? "" : whole)).replace(/\s{2,}/g, " ").trim();
  return cleaned || heading.trim();
}

/** Where a picture sits in the uploaded text, as reported by the document reader. */
export interface PictureAnchor {
  line?: number | null;
  position?: "before" | "in" | string | null;
}

export type DocumentPagination = "slides" | "headings" | "none";

/** How the document pages itself: by its "Slide N" headings, by its own headings, or not at all. */
export function documentPaginationOf(source: string): DocumentPagination {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  if (lines.some((line) => SLIDE_HEADING.test(line))) return "slides";
  if (lines.some((line) => DOCUMENT_HEADING.test(line))) return "headings";
  return "none";
}

export function prepareVerbatimScript(source: string, pictures: PictureAnchor[] = []): string {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const pagination = documentPaginationOf(source);
  const kept: string[] = [];
  const markers = (lineIndex: number, position: "before" | "in") => {
    pictures.forEach((picture, n) => {
      if (typeof picture?.line !== "number") return;
      const where = picture.position === "in" ? "in" : "before";
      const at = Math.min(Math.max(0, picture.line), lines.length);
      if (at === lineIndex && where === position) kept.push(`[PICTURE ${n + 1}]`);
    });
  };

  lines.forEach((rawLine, i) => {
    // A picture standing alone above this line stays with the text before it.
    markers(i, "before");
    const slide = rawLine.match(SLIDE_HEADING);
    const heading = slide ? null : rawLine.match(DOCUMENT_HEADING);
    if (slide || (heading && pagination === "headings")) {
      const title = withoutProductionNotes((slide ? slide[2] || "" : heading![1]).trim());
      kept.push("[NEW SLIDE]");
      // A "# " heading: shown as the slide heading, and left out of the narration.
      if (title) kept.push(`# ${title}`);
      markers(i, "in");
      return;
    }
    if (heading) {
      // A top-level heading above the first slide is the document's title, not a chapter of slides.
      const isDocumentTitle = /^\s*#\s/.test(rawLine) && !kept.includes("[NEW SLIDE]");
      if (!isDocumentTitle) kept.push(`[CHAPTER] ${heading[1].trim()}`);
      markers(i, "in");
      return;
    }
    markers(i, "in");
    // The title page above the first slide is not one of the document's slides, so it is not shown or read out.
    if (pagination === "slides" && !kept.includes("[NEW SLIDE]")) return;
    if (ON_SCREEN_NOTE.test(rawLine) || VOICE_OVER_NOTE.test(rawLine) || IMAGE_PLACEHOLDER.test(rawLine) || PRODUCTION_DIRECTION.test(rawLine)) return;
    if (SCREEN_BREAK_LINE.test(rawLine)) {
      kept.push(SCREEN_BREAK_MARKER);
      return;
    }
    const pause = rawLine.match(PAUSE_MARKER);
    if (pause) {
      kept.push(`[PAUSE ${Number(pause[1])}s]`);
      return;
    }
    const label = rawLine.match(NARRATOR_LABEL);
    if (!label && BRACKETED_ONLY.test(rawLine)) return;
    let line = rawLine;
    if (label) {
      line = rawLine.slice(label[0].length);
      // "[Narrator: text]" is narration in brackets, not a stage note: the words are kept.
      if (label[1]) line = line.replace(/\]\s*$/, "");
    }
    // A line that was only "Narrator:" becomes empty; drop it rather than leave a blank line.
    if (rawLine.trim() !== "" && line.trim() === "") return;
    kept.push(line.replace(/\s+$/, ""));
  });
  markers(lines.length, "before");
  markers(lines.length, "in");
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** True when the text still contains the production word "narrator" in any case. */
export function containsNarratorWord(text: string): boolean {
  return /\bnarrator\b/i.test(text);
}
