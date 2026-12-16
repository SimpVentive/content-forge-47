// "Don't change content": the uploaded script is used word for word.
// Only production labels are removed, so the learner never hears or sees them:
//   - a "Narrator:" (or "Narrator -") label at the start of a line
//   - a line that is only a bracketed stage note, e.g. [IMAGE PLACEHOLDER ...] or [Pause]
//   - a line that is only an "On screen, not spoken" note
// Everything else is kept exactly as the user wrote it.

const NARRATOR_LABEL = /^\s*narrator\s*[:\-–—]\s*/i;
const BRACKETED_ONLY = /^\s*\[[^\]]*\]\s*$/;
const ON_SCREEN_NOTE = /^\s*\(?\s*on[- ]screen\b[^\n]*not spoken[^\n]*$/i;
const IMAGE_PLACEHOLDER = /^\s*\[?\s*IMAGE PLACEHOLDER\b/i;

export function prepareVerbatimScript(source: string): string {
  const kept: string[] = [];
  for (const rawLine of source.replace(/\r\n?/g, "\n").split("\n")) {
    if (BRACKETED_ONLY.test(rawLine)) continue;
    if (ON_SCREEN_NOTE.test(rawLine)) continue;
    if (IMAGE_PLACEHOLDER.test(rawLine)) continue;
    const line = rawLine.replace(NARRATOR_LABEL, "");
    // A line that was only "Narrator:" becomes empty; drop it rather than leave a blank line.
    if (rawLine.trim() !== "" && line.trim() === "") continue;
    kept.push(line.replace(/\s+$/, ""));
  }
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** True when the text still contains the production word "narrator" in any case. */
export function containsNarratorWord(text: string): boolean {
  return /\bnarrator\b/i.test(text);
}
