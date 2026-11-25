/**
 * Shared rules for learner-facing infographics: how they are generated,
 * how weak ones are detected, and how they are explained. Used by the
 * generation pipeline and the learner preview so quality is one rule.
 */

export const EXPLAINER_INFOGRAPHIC_SYSTEM_PROMPT = [
  "You are a senior visual designer creating bold, executive-quality TEACHING infographics for workplace eLearning. The learner must grasp the concept from the graphic alone.",
  "Output one self-contained SVG with viewBox=\"0 0 1200 800\". Include a <style> tag setting text, tspan { font-family: 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif; } and set font-family='Inter, system-ui, sans-serif' on the root <svg>. No external fonts or images.",
  "Colours only: #0f172a, #123d78, #355fa8, #4f46e5, #7c3aed, #10b981, #f59e0b, #e8eef9, #f8fafc, #ffffff.",
  "Visual craft rules (critical):",
  "- Bold, crisp typography — NEVER thin, tiny, or serif text. Title: font-size 38-44, font-weight 800. Card/section headings: font-size 24-28, font-weight 700. Body/bullets: font-size 20-22, font-weight 500 or 600. NEVER use font-size below 18 anywhere.",
  "- Rich, structured visual depth: define subtle linear gradients and a soft <filter id='cardShadow'><feDropShadow dx='0' dy='6' stdDeviation='10' flood-color='#0f172a' flood-opacity='0.08'/></filter> in <defs>. Give cards crisp filled accent headers or 8px accent bars, generous padding, and clear hierarchy.",
  "- Clean modern iconography: use bold numbered circular badges ('01', '02', '03') or simple, confident vector icons with stroke-width='3' stroke-linecap='round' stroke-linejoin='round' inside tinted accent circles. NEVER draw crude clip-art or spindly 1px stick shapes.",
  "- Strong connectors: use bold directional arrows or flow bars (stroke-width='3' to '4') showing relationships between parts.",
  "Required structure:",
  "1) Top: a bold headline stating the key takeaway in plain words (font-size 38-42, font-weight 800) with a concise subtitle line (font-size 20, font-weight 500).",
  "2) Middle: 3-4 well-spaced cards or connected stages filling the width (margins 36px). Each has a bold badge/icon, a bold heading (font-size >= 24), and 2-3 short scannable lines (font-size >= 20, max 6-8 words per line, generous line spacing dy='28'). No cramped paragraphs, no empty dead space.",
  "3) If the topic contains a formula, calculation or rule: show each term as its own labelled block, explain what each term means, and include a WORKED EXAMPLE with real numbers and the result.",
  "4) Bottom: a high-contrast dark-navy or emerald takeaway banner (height ~76px, bold white text font-size 22-24) linking the concept to a concrete workplace outcome.",
  "Content must fill 85-92% of the 1200x800 canvas cleanly with no text clipping or overlapping. Never draw a small widget, form, fake button ('Calculate', 'Submit'), or UI mock-up.",
  "Return ONLY the SVG markup.",
].join(" ");

export function extractSvgLabels(svg: string): string[] {
  return Array.from((svg || "").matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi))
    .map((m) => m[1].replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const SVG_FONT_STYLE = `<style>text,tspan{font-family:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif !important;text-rendering:geometricPrecision;}</style>`;

function parseCanvasWidth(svg: string): number {
  const vb = svg.match(/\bviewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i);
  if (vb) return Number(vb[1]) || 0;
  const w = svg.match(/<svg\b[^>]*\bwidth\s*=\s*["']([\d.]+)(?:px)?["']/i);
  return w ? Number(w[1]) || 0 : 0;
}

/**
 * Normalizes any generated SVG infographic for responsive, crisp rendering:
 * ensures viewBox is preserved, enforces modern sans-serif typography (never
 * browser-default Times New Roman), and lifts ultra-tiny font sizes and thin
 * weights on large canvases so existing and new diagrams stay legible.
 */
export function normalizeInfographicSvg(svg: string): string {
  const stripped = (svg || "").replace(/<script[\s\S]*?<\/script\s*>/gi, "").trim();
  if (!stripped) return "";

  const rawW = stripped.match(/<svg\b[^>]*\bwidth\s*=\s*["']([\d.]+)(?:px)?["']/i)?.[1];
  const rawH = stripped.match(/<svg\b[^>]*\bheight\s*=\s*["']([\d.]+)(?:px)?["']/i)?.[1];
  const hasViewBox = /\bviewBox\s*=/i.test(stripped);

  let result = stripped.replace(/<svg\b([^>]*)>/i, (_match, attrs) => {
    const hasPreserveAspectRatio = /\bpreserveAspectRatio\s*=/i.test(attrs);
    const cleanedAttrs = attrs
      .replace(/\swidth\s*=\s*["'][^"']*["']/gi, "")
      .replace(/\sheight\s*=\s*["'][^"']*["']/gi, "")
      .replace(/\sstyle\s*=\s*["'][^"']*["']/gi, "");
    const viewBoxAttr = hasViewBox ? "" : ` viewBox="0 0 ${rawW || "1200"} ${rawH || "800"}"`;
    const parAttr = hasPreserveAspectRatio ? "" : ' preserveAspectRatio="xMidYMid meet"';
    return `<svg${cleanedAttrs}${viewBoxAttr} width="100%" height="100%" style="display:block;width:100%;height:100%;"${parAttr}>${SVG_FONT_STYLE}`;
  });

  const canvasWidth = parseCanvasWidth(result);
  if (canvasWidth >= 800) {
    // Lift tiny illegible text on 1200x800-class canvases to a readable floor.
    result = result
      .replace(/\bfont-size\s*=\s*(["'])(\d+(?:\.\d+)?)(px)?\1/gi, (_m, q, num, unit) => {
        const n = Number(num);
        const next = Number.isFinite(n) && n > 0 && n < 18 ? 18 : n;
        return `font-size=${q}${next}${unit || ""}${q}`;
      })
      .replace(/\bfont-size\s*:\s*(\d+(?:\.\d+)?)px/gi, (_m, num) => {
        const n = Number(num);
        const next = Number.isFinite(n) && n > 0 && n < 18 ? 18 : n;
        return `font-size:${next}px`;
      });
  }

  // Prevent spindly ultra-light font weights on SVG text.
  result = result
    .replace(/\bfont-weight\s*=\s*(["'])(?:100|200|300|lighter)\1/gi, 'font-weight="500"')
    .replace(/\bfont-weight\s*:\s*(?:100|200|300|lighter)\b/gi, "font-weight:500");

  return result;
}

/** Detects sparse / widget-like SVGs that do not teach anything. */
export function assessInfographicSvg(svg: string): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const source = svg || "";
  if (!/<svg[\s\S]*<\/svg>/i.test(source)) return { ok: false, reasons: ["no svg"] };
  const labels = extractSvgLabels(source);
  if (labels.length < 6) reasons.push("too few labels");
  const shapes = (source.match(/<(rect|circle|ellipse|path|polygon|line|polyline)\b/gi) || []).length;
  if (shapes < 6) reasons.push("too few shapes");
  const words = labels.join(" ").split(/\s+/).filter(Boolean).length;
  if (words < 15) reasons.push("too little explanatory text");
  if (/\b(calculate|submit|click here)\b/i.test(labels.join(" "))) reasons.push("fake UI control");
  const canvasWidth = parseCanvasWidth(source);
  if (canvasWidth >= 800) {
    const sizes = Array.from(source.matchAll(/\bfont-size\s*(?:=\s*["']|:\s*)(\d+(?:\.\d+)?)/gi))
      .map((m) => Number(m[1]))
      .filter((n) => Number.isFinite(n) && n > 0);
    const tinyCount = sizes.filter((n) => n < 16).length;
    if (tinyCount >= 3) reasons.push("text too small");
  }
  return { ok: reasons.length === 0, reasons };
}

export function buildInfographicUserPrompt(input: { moduleTitle: string; topicTitle?: string; points?: string[]; content?: string }): string {
  const content = (input.content || "").replace(/\s+/g, " ").trim().slice(0, 1500);
  return [
    `Module: ${input.moduleTitle}.`,
    input.topicTitle ? `Topic: ${input.topicTitle}.` : "",
    input.points?.length ? `Key points: ${input.points.join("; ")}.` : "",
    content ? `Lesson text to explain visually: ${content}` : "",
    "Build the teaching diagram for this exact content.",
  ].filter(Boolean).join("\n");
}

export const INFOGRAPHIC_EXPLAIN_SYSTEM_PROMPT = [
  "You are a trainer walking a learner through a diagram on screen.",
  "Refer to the diagram's actual labels by name. Explain what each part means in plain words and how the parts connect.",
  "If there is a formula or calculation, explain every term and work through one example with real numbers, step by step, ending with the result.",
  "Finish with one line on how to use this at work.",
  "Plain text, 4-7 short lines, each starting with '• '. Max 20 words per line. No markdown headings, no generic phrases like 'follow the visual flow'.",
].join(" ");

export function buildInfographicExplainPrompt(input: { moduleTitle: string; topicTitle?: string; labels: string[]; content?: string }): string {
  return [
    `Module: ${input.moduleTitle}`,
    input.topicTitle ? `Topic: ${input.topicTitle}` : "",
    `Diagram labels (in order): ${input.labels.join(" | ") || "none"}`,
    input.content ? `Lesson text: ${input.content.replace(/\s+/g, " ").slice(0, 1500)}` : "",
  ].filter(Boolean).join("\n");
}
