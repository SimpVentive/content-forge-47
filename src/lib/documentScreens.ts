// "Use uploaded document without change": turns the prepared script into the learner's screens.
// The document decides everything: one screen per "Slide N" section, the paragraphs in their own order
// and wording, and each picture on the screen of the section it sits in.
// A section with more than one picture continues on a new screen at each further picture, so every
// picture stays next to the text that follows it in the document.

import { CHAPTER_MARKER, DOCUMENT_HEADING, PAUSE_MARKER, PICTURE_MARKER, withoutProductionNotes } from "@/lib/verbatimScript";

const NEW_SLIDE = /^\s*\[NEW SLIDE\]\s*$/i;
const SCREEN_BREAK = /^\s*\[SCREEN BREAK\]\s*$/i;

/**
 * Where quiz questions go when the document is used unchanged.
 * "none": the document's slides are the whole course, so the screen count matches the document.
 * "end": every document slide first, then the questions. "each": a section's questions follow that section.
 */
export type DocumentQuizPlacement = "none" | "end" | "each";
export const DOCUMENT_QUIZ_PLACEMENT: DocumentQuizPlacement = "end";

export interface DocumentScreen {
  /** Position of the screen's section in the document, from 0. */
  sectionIndex: number;
  /** The section's heading ("Slide N · heading"), without the "Slide N" part. */
  heading: string;
  /** The document chapter the section sits under, or "". */
  chapter: string;
  /** The paragraphs of the screen, exactly as written, in document order. */
  paragraphs: string[];
  /** Index into the document's pictures, or null when the screen has no picture. */
  pictureIndex: number | null;
  /** "[PAUSE 10s]" in the document: seconds the learner waits after this screen's narration, or null. */
  pauseSeconds: number | null;
  partIndex: number;
  partCount: number;
}

export interface DocumentScreenOptions {
  /**
   * Only for documents that have no "Slide N" sections: splits a long passage into screen-sized pieces.
   * Left out when the document sets its own pages.
   */
  paginate?: (text: string) => string[];
}

interface Part {
  paragraphs: string[];
  pictureIndex: number | null;
  pauseSeconds?: number | null;
}

interface Section {
  heading: string;
  chapter: string;
  fromMarker: boolean;
  parts: Part[];
}

export function hasPictureMarkers(script: string): boolean {
  return script.split("\n").some((line) => PICTURE_MARKER.test(line));
}

export function parseDocumentScreens(script: string, options: DocumentScreenOptions = {}): DocumentScreen[] {
  const sections: Section[] = [];
  let chapter = "";
  let section: Section | null = null;
  const open = (fromMarker: boolean): Section => {
    section = { heading: "", chapter, fromMarker, parts: [{ paragraphs: [], pictureIndex: null }] };
    sections.push(section);
    return section;
  };

  for (const rawLine of script.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    if (NEW_SLIDE.test(line)) {
      open(true);
      continue;
    }
    if (SCREEN_BREAK.test(line)) {
      // A forced break: whatever follows starts a new screen, and the marker itself is never shown.
      section = null;
      continue;
    }
    const chapterLine = line.match(CHAPTER_MARKER);
    if (chapterLine) {
      // A chapter heading sits between sections: it names the sections that follow.
      chapter = chapterLine[1].trim();
      section = null;
      continue;
    }
    const current: Section = section ?? open(false);
    const picture = line.match(PICTURE_MARKER);
    if (picture) {
      const last = current.parts[current.parts.length - 1];
      if (last.pictureIndex === null) last.pictureIndex = Number(picture[1]) - 1;
      else current.parts.push({ paragraphs: [], pictureIndex: Number(picture[1]) - 1 });
      continue;
    }
    const pause = line.match(PAUSE_MARKER);
    if (pause) {
      // The pause belongs to the screen before it. A new screen starts after it, so the text that follows is its own screen.
      const before = [...current.parts].reverse().find((p) => p.paragraphs.length > 0 || p.pictureIndex !== null) ?? current.parts[current.parts.length - 1];
      before.pauseSeconds = Number(pause[1]);
      current.parts.push({ paragraphs: [], pictureIndex: null });
      continue;
    }
    const heading = line.match(DOCUMENT_HEADING);
    const last = current.parts[current.parts.length - 1];
    if (heading && current.fromMarker && !current.heading && current.parts.length === 1 && last.paragraphs.length === 0) {
      // Also for courses saved before headings were cleaned: a note to the production team is never shown.
      current.heading = withoutProductionNotes(heading[1].trim());
      continue;
    }
    last.paragraphs.push(heading ? heading[1].trim() : line);
  }

  // A document paged by its own "Slide N" headings: the title page above the first slide is not a slide,
  // so its text is not shown or read out (also for courses saved before the script left it out).
  const firstSlide = sections.findIndex((s) => s.fromMarker);
  if (!options.paginate && firstSlide > 0) {
    for (const s of sections.slice(0, firstSlide)) for (const part of s.parts) part.paragraphs = [];
  }

  const screens: DocumentScreen[] = [];
  let sectionIndex = 0;
  for (const s of sections) {
    const parts = s.parts.filter((part) => part.paragraphs.length > 0 || part.pictureIndex !== null);
    // Text outside any section with nothing in it is not a screen; a "Slide N" heading always is.
    if (parts.length === 0 && !(s.fromMarker && s.heading)) continue;
    const pieces: Part[] = [];
    for (const part of parts.length ? parts : [{ paragraphs: [], pictureIndex: null }]) {
      const chunks = options.paginate && part.paragraphs.length > 0 ? options.paginate(part.paragraphs.join("\n\n")) : [];
      if (chunks.length <= 1) {
        pieces.push(part);
        continue;
      }
      chunks.forEach((chunk, ci) => {
        pieces.push({ paragraphs: chunk.split(/\n\n+/).map((p) => p.trim()).filter(Boolean), pictureIndex: ci === 0 ? part.pictureIndex : null, pauseSeconds: ci === chunks.length - 1 ? part.pauseSeconds ?? null : null });
      });
    }
    pieces.forEach((piece, partIndex) => {
      screens.push({ sectionIndex, heading: s.heading, chapter: s.chapter, paragraphs: piece.paragraphs, pictureIndex: piece.pictureIndex, pauseSeconds: piece.pauseSeconds ?? null, partIndex, partCount: pieces.length });
    });
    sectionIndex++;
  }
  return screens;
}

/** The lines shown on a screen of an unchanged document: its paragraphs, one line each, in order. */
export function verbatimParagraphs(content: string): string[] {
  return String(content || "").split(/\n\n+/).map((paragraph) => paragraph.trim()).filter(Boolean);
}

/** A table row as the document reader writes it: "| cell | cell | cell |". */
export function isTableRow(line: string): boolean {
  const t = line.trim();
  return t.length >= 2 && t.startsWith("|") && t.endsWith("|");
}

/** The cells of a table row, in order. An empty cell stays "" so the columns line up. */
export function tableRowCells(line: string): string[] {
  return line.trim().slice(1, -1).split("|").map((cell) => cell.trim());
}

/** A screen's paragraphs as blocks: consecutive table rows form one table block. */
export interface VerbatimBlock {
  text: string;
  table?: string[][];
}

export function verbatimBlocks(content: string): VerbatimBlock[] {
  const blocks: VerbatimBlock[] = [];
  for (const paragraph of verbatimParagraphs(content)) {
    if (!isTableRow(paragraph)) {
      blocks.push({ text: paragraph });
      continue;
    }
    const row = tableRowCells(paragraph);
    const last = blocks[blocks.length - 1];
    if (last?.table) last.table.push(row);
    else blocks.push({ text: "", table: [row] });
  }
  return blocks;
}

/** A table row read aloud: its non-empty cells, comma-separated, as one sentence. */
export function spokenTableRow(cells: string[]): string {
  const spoken = cells.filter(Boolean).join(", ");
  return /[.!?]$/.test(spoken) ? spoken : `${spoken}.`;
}

/** True when the course was made with "Use uploaded document without change" (read from the visual step's output). */
export function isDocumentModeCourse(visualRaw: string | undefined | null): boolean {
  return typeof visualRaw === "string" && /"verbatimScript"\s*:\s*true/.test(visualRaw);
}
