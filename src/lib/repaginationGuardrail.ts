// Repagination guardrail for "Use uploaded document without change".
// It checks that the screens follow the document's own pagination:
//   - every "Slide N" section of the document gets at least one screen
//   - each screen's text comes from one section of the document
//   - screens appear in the same order as the sections
//   - no section is cut into more screens than allowed
// It only reads text, so it can run on every generation without changing anything.

export interface DocSection {
  number: number;
  title: string;
  /** Normalised text of the section (lowercase words, single spaces). */
  words: string;
}

export interface RepaginationReport {
  ok: boolean;
  problems: string[];
  /** Screens found for each document section, in document order. */
  screensPerSection: number[];
  sectionCount: number;
  screenCount: number;
}

const SLIDE_LINE = /^\s*slide\s+(\d+)\b\s*[·.:–—-]?\s*(.*)$/i;

function normalise(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

/** Split the uploaded document at its "Slide N" lines. No such lines: the whole text is one section. */
export function splitDocumentSections(source: string): DocSection[] {
  const sections: { number: number; title: string; lines: string[] }[] = [];
  for (const line of source.replace(/\r\n?/g, "\n").split("\n")) {
    const match = line.match(SLIDE_LINE);
    if (match) {
      sections.push({ number: Number(match[1]), title: match[2].trim(), lines: [] });
    } else if (sections.length > 0) {
      sections[sections.length - 1].lines.push(line);
    }
  }
  if (sections.length === 0) {
    return [{ number: 1, title: "", words: normalise(source) }];
  }
  return sections.map((s) => ({ number: s.number, title: s.title, words: normalise(s.lines.join(" ")) }));
}

const FINGERPRINT_WORDS = 6;

export function checkRepagination(
  source: string,
  screenTexts: string[],
  maxScreensPerSection = 3,
): RepaginationReport {
  const sections = splitDocumentSections(source);
  const problems: string[] = [];
  const counts = sections.map(() => 0);
  let lastSection = -1;

  screenTexts.forEach((text, index) => {
    const fingerprint = normalise(text).split(" ").slice(0, FINGERPRINT_WORDS).join(" ");
    if (!fingerprint) return;
    const found = sections.findIndex((s) => s.words.includes(fingerprint));
    if (found < 0) {
      problems.push(`Screen ${index + 1} is not in the document: "${text.slice(0, 60)}…"`);
      return;
    }
    counts[found]++;
    if (found < lastSection) {
      problems.push(`Screen ${index + 1} is out of order: it comes from Slide ${sections[found].number}, after Slide ${sections[lastSection].number}.`);
    }
    lastSection = Math.max(lastSection, found);
  });

  sections.forEach((section, i) => {
    const label = section.title ? `Slide ${section.number} (${section.title})` : `Slide ${section.number}`;
    if (counts[i] === 0) problems.push(`${label} has no screen.`);
    if (counts[i] > maxScreensPerSection) problems.push(`${label} is split into ${counts[i]} screens (limit ${maxScreensPerSection}).`);
  });

  return {
    ok: problems.length === 0,
    problems,
    screensPerSection: counts,
    sectionCount: sections.length,
    screenCount: screenTexts.length,
  };
}
