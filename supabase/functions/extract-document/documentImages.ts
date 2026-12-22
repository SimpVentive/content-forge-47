// Finds the pictures in a Word or PowerPoint file in the order they appear.
// Pure string logic (no Deno APIs) so it can be unit-tested from the app's test runner.

export interface DocumentImageRef {
  /** Path inside the zip, e.g. "word/media/image1.png". */
  path: string;
  mimeType: string;
}

export const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

/** Resolve a relationship target ("../media/image1.png") against the folder of the XML file that uses it. */
export function resolveZipPath(baseDir: string, target: string): string {
  const parts = (baseDir ? baseDir.split("/") : []).filter(Boolean);
  for (const segment of target.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") parts.pop();
    else parts.push(segment);
  }
  return parts.join("/");
}

/** Map relationship Id -> Target for image relationships only. */
export function imageRelationships(relsXml: string): Map<string, string> {
  const map = new Map<string, string>();
  const tags = relsXml.match(/<Relationship\b[^>]*>/g) || [];
  for (const tag of tags) {
    if (!/\/image"/.test(tag) && !/\/image\b/.test(tag)) continue;
    const id = tag.match(/\bId="([^"]+)"/)?.[1];
    const target = tag.match(/\bTarget="([^"]+)"/)?.[1];
    if (id && target) map.set(id, target);
  }
  return map;
}

/**
 * Pictures used by one XML part (document.xml or a slide), in the order they appear.
 * `xmlPath` is the part's own path in the zip, so relative targets resolve correctly.
 */
export function imagesInPartOrder(xmlPath: string, xml: string, relsXml: string): DocumentImageRef[] {
  const baseDir = xmlPath.includes("/") ? xmlPath.slice(0, xmlPath.lastIndexOf("/")) : "";
  const rels = imageRelationships(relsXml);
  const out: DocumentImageRef[] = [];
  const seen = new Set<string>();
  const embedRe = /\br:embed="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = embedRe.exec(xml)) !== null) {
    const target = rels.get(m[1]);
    if (!target) continue;
    const path = resolveZipPath(baseDir, target);
    if (seen.has(path)) continue; // a picture used twice is kept once, at its first position
    seen.add(path);
    const ext = path.split(".").pop()?.toLowerCase() || "";
    const mimeType = IMAGE_MIME[ext];
    if (mimeType) out.push({ path, mimeType });
  }
  return out;
}

/** Relationship file for an XML part: "word/document.xml" -> "word/_rels/document.xml.rels". */
export function relsPathFor(xmlPath: string): string {
  const idx = xmlPath.lastIndexOf("/");
  const dir = idx >= 0 ? xmlPath.slice(0, idx) : "";
  const file = idx >= 0 ? xmlPath.slice(idx + 1) : xmlPath;
  return dir ? `${dir}/_rels/${file}.rels` : `_rels/${file}.rels`;
}

/** Icons and bullet glyphs are tiny; they are not pictures the learner should see. */
export const MIN_PICTURE_BYTES = 4 * 1024;

export interface DocumentPictureWithSection extends DocumentImageRef {
  /** "Slide N" number of the section the picture sits under, or null before the first section. */
  sectionNumber: number | null;
  sectionTitle: string;
}

const SECTION_HEADING = /^\s*slide\s+(\d+)\b\s*[·.:–—-]?\s*(.*)$/i;

/**
 * Pictures of a Word part in document order, each with the "Slide N" section it sits under.
 * A paragraph whose text is "Slide N · title" starts a new section; pictures after it belong to it.
 */
export function imagesWithSections(xmlPath: string, xml: string, relsXml: string): DocumentPictureWithSection[] {
  const baseDir = xmlPath.includes("/") ? xmlPath.slice(0, xmlPath.lastIndexOf("/")) : "";
  const rels = imageRelationships(relsXml);
  const out: DocumentPictureWithSection[] = [];
  const seen = new Set<string>();
  let current: { number: number; title: string } | null = null;
  // Split into paragraphs (Word) so each picture is read against the heading above it.
  const paragraphs = xml.split(/(?=<w:p[\s>])/);
  for (const paragraph of paragraphs) {
    const text = paragraph
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/\s+/g, " ")
      .trim();
    const heading = text.match(SECTION_HEADING);
    if (heading) current = { number: Number(heading[1]), title: heading[2].trim() };
    const embedRe = /\br:embed="([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = embedRe.exec(paragraph)) !== null) {
      const target = rels.get(m[1]);
      if (!target) continue;
      const path = resolveZipPath(baseDir, target);
      if (seen.has(path)) continue;
      seen.add(path);
      const ext = path.split(".").pop()?.toLowerCase() || "";
      const mimeType = IMAGE_MIME[ext];
      if (!mimeType) continue;
      out.push({ path, mimeType, sectionNumber: current?.number ?? null, sectionTitle: current?.title ?? "" });
    }
  }
  return out;
}
