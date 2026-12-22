// Reads the course data from a ContentForge SCORM package.
// The package stores the course as JSON in  window.__CONTENTFORGE_COURSE__=<json>;
// The JSON is read as text and parsed. Nothing in the package is run.
import JSZip from "jszip";

const MARKER = "window.__CONTENTFORGE_COURSE__=";
export const MAX_PACKAGE_BYTES = 150 * 1024 * 1024;

/** The JSON value that starts right after the marker, found by matching brackets (strings respected). */
export function extractEmbeddedCourseJson(html: string): string | null {
  const at = html.indexOf(MARKER);
  if (at < 0) return null;
  let i = at + MARKER.length;
  while (i < html.length && /\s/.test(html[i])) i++;
  if (html[i] !== "{") return null;
  let depth = 0;
  let inString = false;
  for (let j = i; j < html.length; j++) {
    const ch = html[j];
    if (inString) {
      if (ch === "\\") j++;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") inString = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) return html.slice(i, j + 1);
    }
  }
  return null;
}

export interface ImportedCourse {
  courseTitle: string;
  /** The course data as the package stores it (the same shape as the export props). */
  props: Record<string, any>;
}

export async function readContentForgePackage(file: File): Promise<ImportedCourse> {
  if (file.size > MAX_PACKAGE_BYTES) throw new Error("This package is too large to edit (over 150 MB).");
  if (!/\.zip$/i.test(file.name)) throw new Error("Choose a SCORM package saved as a .zip file.");
  const zip = await JSZip.loadAsync(file);
  const htmlFiles = Object.keys(zip.files).filter((name) => /\.html?$/i.test(name) && !zip.files[name].dir);
  for (const name of htmlFiles) {
    const html = await zip.files[name].async("string");
    const json = extractEmbeddedCourseJson(html);
    if (!json) continue;
    const props = JSON.parse(json);
    if (!props || typeof props !== "object" || !props.rawOutputs) throw new Error("The course data in this package is incomplete.");
    return { courseTitle: String(props.courseTitle || file.name.replace(/\.zip$/i, "")), props };
  }
  throw new Error("This is not a ContentForge package, so it cannot be edited here. Other SCORM files can only be replaced.");
}
