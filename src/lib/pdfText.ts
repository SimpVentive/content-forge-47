// Reads a PDF in the browser: its text, and the pictures on each page.
// Large PDFs (many pages, images) cannot reliably be sent to the extraction service, so they are read locally.

export interface PdfTextItem {
  str?: string;
  hasEOL?: boolean;
  transform?: number[];
  width?: number;
}

export interface PdfPicture {
  name: string;
  mimeType: string;
  dataUrl: string;
  sectionNumber: number | null;
  sectionTitle: string;
  /** Index of the text line the picture comes before. Same numbering as the returned text. */
  line: number;
  position: "before";
}

export interface PositionedLine {
  text: string;
  /** Baseline height on the page (PDF units), or null when the reader gave no position. */
  y: number | null;
  /** Horizontal extent of the line on the page, when known. */
  left?: number;
  right?: number;
}

const MIN_PICTURE_SIDE = 60; // px: smaller pictures are bullets, logos and rules
const MIN_PICTURE_PIXELS = 4000;
const MAX_PICTURE_SIDE = 1200;
const MAX_PICTURES = 30;
const MAX_PICTURE_CHARS = 16 * 1024 * 1024; // total data URL size, similar to the Word limit

/**
 * Rebuilds lines from positioned text fragments. A new line starts when the baseline moves;
 * a space is added only where there is a real gap, so words split across fragments stay whole.
 * pdf.js sets hasEOL only on some PDFs, so the position is the main signal.
 */
export function positionedLinesFromItems(items: PdfTextItem[]): PositionedLine[] {
  const lines: PositionedLine[] = [];
  let line = "";
  let lineY: number | null = null;
  let lastY: number | null = null;
  let lastEnd: number | null = null;
  let lineLeft: number | undefined;
  const endLine = () => {
    if (line.trim()) lines.push({ text: line, y: lineY, left: lineLeft, right: lastEnd ?? undefined });
    line = "";
    lineY = null;
    lineLeft = undefined;
    lastY = null;
    lastEnd = null;
  };

  for (const item of items) {
    const str = item.str ?? "";
    const x = item.transform?.[4];
    const y = item.transform?.[5];
    const hasPosition = typeof x === "number" && typeof y === "number";

    if (str) {
      if (hasPosition && lastY !== null && Math.abs(y - lastY) > 2) {
        endLine();
      }
      if (hasPosition && line && lastEnd !== null && x - lastEnd > 1.5 && !line.endsWith(" ") && !str.startsWith(" ")) {
        line += " ";
      } else if (!hasPosition && line && !line.endsWith(" ") && !str.startsWith(" ")) {
        line += " ";
      }
      if (!line) {
        lineY = hasPosition ? y : null;
        lineLeft = hasPosition ? x : undefined;
      }
      line += str;
      if (hasPosition) {
        lastY = y;
        lastEnd = x + (item.width ?? 0);
      }
    }
    if (item.hasEOL) endLine();
  }
  endLine();
  return lines
    .map((l) => ({ ...l, text: l.text.replace(/\s+/g, " ").trim() }))
    .filter((l) => l.text);
}

// Author markers that must stay on their own line: a forced break and a pause.
const STANDALONE_MARKER = /^\s*(<break>|\[\s*pause\s+\d+[^\]]*\])\s*$/i;

/**
 * Joins the visual lines of a page into paragraphs. A PDF wraps every paragraph at the page
 * width, so a line that is nearly full width continues into the next line. A line that stops
 * short, or a larger vertical gap, ends the paragraph (headings, list items, the last line of a paragraph).
 */
export function joinIntoParagraphs(lines: PositionedLine[]): PositionedLine[] {
  if (lines.length < 2) return lines;
  const gaps = lines.slice(1).map((l, i) => (lines[i].y !== null && l.y !== null ? lines[i].y! - l.y! : NaN)).filter((g) => g > 0);
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const typicalGap = sortedGaps.length ? sortedGaps[Math.floor(sortedGaps.length / 2)] : 0;
  const rights = lines.map((l) => l.right).filter((v): v is number => typeof v === "number");
  const lefts = lines.map((l) => l.left).filter((v): v is number => typeof v === "number");
  const pageWidth = rights.length && lefts.length ? Math.max(...rights) - Math.min(...lefts) : 0;

  const paragraphs: PositionedLine[] = [];
  let current: PositionedLine = { ...lines[0] };
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const next = lines[i];
    const gap = prev.y !== null && next.y !== null ? prev.y - next.y : NaN;
    const prevWidth = typeof prev.right === "number" && typeof prev.left === "number" ? prev.right - prev.left : NaN;
    const prevIsFull = pageWidth > 0 && Number.isFinite(prevWidth) ? prevWidth >= 0.8 * pageWidth : false;
    const bigGap = typicalGap > 0 && Number.isFinite(gap) && gap > typicalGap * 1.5;
    const standalone = STANDALONE_MARKER.test(prev.text) || STANDALONE_MARKER.test(next.text);
    if (prevIsFull && !bigGap && !standalone) {
      current.text = `${current.text} ${next.text}`;
      current.right = next.right;
    } else {
      paragraphs.push(current);
      current = { ...next };
    }
  }
  paragraphs.push(current);
  return paragraphs;
}

export function textLinesFromItems(items: PdfTextItem[]): string[] {
  return positionedLinesFromItems(items).map((l) => l.text);
}

/**
 * The text line a picture comes before: the first line whose baseline is below the picture's top.
 * Returns the number of lines when the picture sits below all of them (the end of the page).
 */
export function lineBeforePicture(lines: PositionedLine[], pictureTop: number): number {
  const index = lines.findIndex((l) => l.y !== null && l.y < pictureTop);
  return index === -1 ? lines.length : index;
}

type Matrix = [number, number, number, number, number, number];

function multiply(a: Matrix, b: number[]): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function imageToPngDataUrl(img: any): string | null {
  const w = Number(img?.width) || 0;
  const h = Number(img?.height) || 0;
  if (!w || !h || w * h < MIN_PICTURE_PIXELS || Math.min(w, h) < MIN_PICTURE_SIDE) return null;
  const scale = Math.min(1, MAX_PICTURE_SIDE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  if (img.bitmap) {
    ctx.drawImage(img.bitmap, 0, 0, canvas.width, canvas.height);
  } else if (img.data && (img.kind === 2 || img.kind === 3)) {
    // kind 2 = RGB, kind 3 = RGBA (pdf.js ImageKind). Other packings are not handled here.
    const source = img.data as Uint8ClampedArray;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const step = img.kind === 2 ? 3 : 4;
    for (let p = 0, s = 0; p < w * h; p++, s += step) {
      rgba[p * 4] = source[s];
      rgba[p * 4 + 1] = source[s + 1];
      rgba[p * 4 + 2] = source[s + 2];
      rgba[p * 4 + 3] = img.kind === 2 ? 255 : source[s + 3];
    }
    const full = document.createElement("canvas");
    full.width = w;
    full.height = h;
    full.getContext("2d")?.putImageData(new ImageData(rgba, w, h), 0, 0);
    ctx.drawImage(full, 0, 0, canvas.width, canvas.height);
  } else {
    return null;
  }
  return canvas.toDataURL("image/png");
}

function fetchImageObject(page: any, name: string): Promise<any> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 5000);
    try {
      page.objs.get(name, (img: unknown) => { clearTimeout(timer); resolve(img); });
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

/** Pictures drawn on a page, with the height of their top edge in page units. */
async function picturesOnPage(pdfjs: any, page: any): Promise<Array<{ name: string; top: number; img: any }>> {
  const ops = await page.getOperatorList();
  const OPS = pdfjs.OPS;
  const stack: Matrix[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  const found: Array<{ name: string; top: number; img: any }> = [];
  for (let k = 0; k < ops.fnArray.length; k++) {
    const fn = ops.fnArray[k];
    const args = ops.argsArray[k];
    if (fn === OPS.save) stack.push(ctm);
    else if (fn === OPS.restore) ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    else if (fn === OPS.transform) ctm = multiply(ctm, args);
    else if (fn === OPS.paintImageXObject && typeof args?.[0] === "string") {
      // The image's unit square, mapped onto the page: its highest corner is the picture's top edge.
      const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => ctm[1] * x + ctm[3] * y + ctm[5]);
      const img = await fetchImageObject(page, args[0]);
      if (img) found.push({ name: args[0], top: Math.max(...corners), img });
    }
  }
  return found;
}

export async function extractPdfTextInBrowser(file: File | ArrayBuffer): Promise<{ text: string; pages: number; images: PdfPicture[] }> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const data = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;

  // Lines are numbered exactly as the returned text is split on "\n": a blank line separates pages.
  const allLines: string[] = [];
  const images: PdfPicture[] = [];
  const seenPictures = new Set<string>();
  let totalChars = 0;

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const lines = joinIntoParagraphs(positionedLinesFromItems(content.items as PdfTextItem[]));
    const pageStart = allLines.length;
    allLines.push(...lines.map((l) => l.text));

    if (images.length < MAX_PICTURES) {
      for (const picture of await picturesOnPage(pdfjs, page)) {
        if (images.length >= MAX_PICTURES) break;
        const dataUrl = imageToPngDataUrl(picture.img);
        if (!dataUrl) continue;
        // The same logo or rule repeated on every page is kept once.
        const key = `${picture.img.width}x${picture.img.height}:${dataUrl.length}`;
        if (seenPictures.has(key)) continue;
        if (totalChars + dataUrl.length > MAX_PICTURE_CHARS) break;
        seenPictures.add(key);
        totalChars += dataUrl.length;
        const index = lineBeforePicture(lines, picture.top);
        images.push({
          name: `pdf-page-${i}-picture-${images.length + 1}.png`,
          mimeType: "image/png",
          dataUrl,
          sectionNumber: null,
          sectionTitle: "",
          line: pageStart + index,
          position: "before",
        });
      }
    }
    if (i < pdf.numPages) allLines.push("");
    page.cleanup();
  }
  await pdf.destroy();
  // No trimming here: the picture line numbers depend on the exact line positions.
  return { text: allLines.join("\n"), pages: pdf.numPages, images };
}
