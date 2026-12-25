// The text the upload step puts in the source box when a document could not be read.
// Generation must not run on this text alone: nothing from the document would reach the agents.
const PLACEHOLDER_LINE = /^\s*(\[Document\]|Warning:|Could not extract)/i;

/** True when the source text holds only an upload placeholder (or an upload still in progress). */
export function isDocumentPlaceholderOnly(text: string): boolean {
  const trimmed = (text || "").trim();
  if (!trimmed.startsWith("[Document]")) return false;
  const userLines = trimmed.split(/\r?\n/).filter((line) => line.trim() && !PLACEHOLDER_LINE.test(line));
  return userLines.length === 0;
}
