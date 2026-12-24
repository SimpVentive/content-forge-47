// Reads a Word document's text exactly as written, and records where each picture sits in that text.
// Pure string logic (no Deno APIs) so it can be unit-tested from the app's test runner.
//
// - The words of a paragraph are joined exactly as Word stores them, so no space is added inside a word.
// - A paragraph end and a manual line break both start a new line.
// - Title / Heading 1 lines start with "# " and Heading 2 lines with "## ", so chapter headings can be told from body text.
// - Each picture is anchored to a line of the returned text:
//     position "in"     : the picture is in that line's own paragraph
//     position "before" : the picture stands alone, before that line (line === line count: after the last line)

import { IMAGE_MIME, imageRelationships, resolveZipPath } from "./documentImages.ts";

export interface DocxPicture {
  /** Path inside the zip, e.g. "word/media/image1.png". */
  path: string;
  mimeType: string;
  /** Index into text.split("\n"). */
  line: number;
  position: "before" | "in";
  /** "Slide N" section the picture sits in, or null before the first one. */
  sectionNumber: number | null;
  sectionTitle: string;
}

export interface DocxContent {
  text: string;
  pictures: DocxPicture[];
}

/** "Slide 4 · Title", "Slide 4: Title", "Slide 4 - Title" or "Slide 4" alone. Same rule as src/lib/verbatimScript.ts. */
export const SLIDE_LINE = /^\s*slide\s+(\d+)\s*(?:[·.:–—-]\s*(.*))?$/i;

const TOKEN = /<w:p(?=[ >])[^>]*>|<\/w:p>|<w:tbl(?=[ >])[^>]*>|<\/w:tbl>|<w:tr(?=[ >])[^>]*>|<\/w:tr>|<w:tc(?=[ >])[^>]*>|<\/w:tc>|<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:br\b[^>]*\/>|<w:cr\/>|<w:tab\/>|<w:noBreakHyphen\/>|<w:pStyle\s+w:val="([^"]+)"|\br:embed="([^"]+)"/g;

// A table is written as one line per row: "| cell | cell | cell |". The learner screen draws such lines as a table.
interface TableFrame {
  rows: string[][];
  row: string[] | null;
  cell: { text: string } | null;
  pictures: { path: string; mimeType: string }[];
}

function tableRowLine(cells: string[]): string {
  return `| ${cells.map((cell) => cell.replace(/\s+/g, " ").trim().replace(/\|/g, "/")).join(" | ")} |`;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, "&");
}

function headingPrefix(style: string): string {
  const s = style.toLowerCase().replace(/[\s_-]+/g, "");
  if (s === "title" || s === "heading1") return "# ";
  if (s === "heading2") return "## ";
  return "";
}

interface RawLine {
  text: string;
  style: string;
  pictures: { path: string; mimeType: string }[];
}

export function docxContent(documentXml: string, relsXml: string, xmlPath = "word/document.xml"): DocxContent {
  const baseDir = xmlPath.includes("/") ? xmlPath.slice(0, xmlPath.lastIndexOf("/")) : "";
  const rels = imageRelationships(relsXml);
  const bodyStart = documentXml.indexOf("<w:body");
  const body = (bodyStart >= 0 ? documentXml.slice(bodyStart) : documentXml)
    // Word stores a legacy copy of every shape; reading it would repeat its text and pictures.
    .replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, "");

  const rawLines: RawLine[] = [];
  let current: RawLine = { text: "", style: "", pictures: [] };
  const endLine = () => {
    rawLines.push(current);
    current = { text: "", style: "", pictures: [] };
  };
  const seen = new Set<string>();
  const tables: TableFrame[] = [];
  const openCell = () => (tables.length ? tables[tables.length - 1].cell : null);
  let depth = 0;
  let match: RegExpExecArray | null;
  TOKEN.lastIndex = 0;
  while ((match = TOKEN.exec(body)) !== null) {
    const token = match[0];
    const cell = openCell();
    if (match[1] !== undefined) {
      if (cell) cell.text += decodeEntities(match[1]);
      else current.text += decodeEntities(match[1]);
    } else if (match[2] !== undefined) {
      if (!cell && !current.text && !current.style) current.style = match[2];
    } else if (match[3] !== undefined) {
      const target = rels.get(match[3]);
      if (!target) continue;
      const path = resolveZipPath(baseDir, target);
      if (seen.has(path)) continue; // a picture used twice is kept once, at its first position
      const mimeType = IMAGE_MIME[path.split(".").pop()?.toLowerCase() || ""];
      if (!mimeType) continue;
      seen.add(path);
      if (tables.length) tables[tables.length - 1].pictures.push({ path, mimeType });
      else current.pictures.push({ path, mimeType });
    } else if (token === "</w:p>") {
      if (cell) cell.text += " "; // a paragraph inside a table cell: its text joins the cell's text
      else endLine();
      depth = Math.max(0, depth - 1);
    } else if (token.startsWith("<w:p")) {
      // A paragraph inside a paragraph (a text box): its text starts on its own line.
      if (cell) {
        if (cell.text) cell.text += " ";
      } else if (depth > 0 && (current.text || current.pictures.length)) endLine();
      depth++;
    } else if (token.startsWith("<w:tbl")) {
      if (!cell && (current.text || current.pictures.length)) endLine();
      tables.push({ rows: [], row: null, cell: null, pictures: [] });
    } else if (token === "</w:tbl>") {
      const table = tables.pop();
      if (!table) continue;
      const rows = table.rows.filter((cells) => cells.some((c) => c.length > 0));
      const parent = openCell();
      if (parent) {
        // A table inside a table cell: its text goes into that cell, in reading order.
        parent.text += " " + rows.map((cells) => cells.join(" ")).join(" ");
        if (tables.length) tables[tables.length - 1].pictures.push(...table.pictures);
        continue;
      }
      // Each row becomes one line; the table's pictures stay with its first row.
      rows.forEach((cells, rowIndex) => {
        rawLines.push({ text: tableRowLine(cells), style: "", pictures: rowIndex === 0 ? table.pictures : [] });
      });
      if (rows.length === 0 && table.pictures.length) rawLines.push({ text: "", style: "", pictures: table.pictures });
      current = { text: "", style: "", pictures: [] };
    } else if (token.startsWith("<w:tr")) {
      const t = tables[tables.length - 1];
      if (t) t.row = [];
    } else if (token === "</w:tr>") {
      const t = tables[tables.length - 1];
      if (t && t.row) {
        t.rows.push(t.row);
        t.row = null;
      }
    } else if (token.startsWith("<w:tc")) {
      const t = tables[tables.length - 1];
      if (t) {
        if (!t.row) t.row = [];
        t.cell = { text: "" };
      }
    } else if (token === "</w:tc>") {
      const t = tables[tables.length - 1];
      if (t && t.cell) {
        if (!t.row) t.row = [];
        t.row.push(t.cell.text.replace(/\s+/g, " ").trim());
        t.cell = null;
      }
    } else if (token === "<w:tab/>") {
      if (cell) cell.text += " ";
      else current.text += " ";
    } else if (token === "<w:noBreakHyphen/>") {
      if (cell) cell.text += "-";
      else current.text += "-";
    } else if (cell) {
      cell.text += " "; // <w:br/> or <w:cr/> inside a cell
    } else {
      endLine(); // <w:br/> or <w:cr/>
    }
  }
  if (current.text || current.pictures.length) endLine();

  const lines: string[] = [];
  const pictures: DocxPicture[] = [];
  let pending: { path: string; mimeType: string }[] = [];
  let blankPending = false;
  let section: { number: number; title: string } | null = null;
  for (const raw of rawLines) {
    let text = raw.text.replace(/[\u00a0\t]/g, " ").replace(/ {2,}/g, " ").trim();
    if (!text) {
      pending.push(...raw.pictures);
      blankPending = true;
      continue;
    }
    const slide = text.match(SLIDE_LINE);
    if (!slide && !text.startsWith("#")) text = headingPrefix(raw.style) + text;
    if (blankPending && lines.length > 0) lines.push("");
    blankPending = false;
    const index = lines.length;
    // A picture standing alone above this line belongs to the section before a new "Slide N" heading.
    for (const p of pending) pictures.push({ ...p, line: index, position: "before", sectionNumber: section?.number ?? null, sectionTitle: section?.title ?? "" });
    pending = [];
    if (slide) section = { number: Number(slide[1]), title: (slide[2] || "").trim() };
    for (const p of raw.pictures) pictures.push({ ...p, line: index, position: "in", sectionNumber: section?.number ?? null, sectionTitle: section?.title ?? "" });
    lines.push(text);
  }
  for (const p of pending) pictures.push({ ...p, line: lines.length, position: "before", sectionNumber: section?.number ?? null, sectionTitle: section?.title ?? "" });

  return { text: lines.join("\n"), pictures };
}
