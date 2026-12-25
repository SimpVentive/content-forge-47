import { resolveLessonContent, sequenceLessonSlides } from "@/lib/lessonContent";
﻿import { createPortal } from "react-dom";
import React, { useState, useEffect, useCallback, useRef, useMemo, useLayoutEffect } from "react";
import { narratorSideForSlide, type NarratorEvery, type NarratorSide } from "@/lib/narratorLayout";
import { stepMouth, mouthFrameAt, type MouthFrame } from "@/lib/trainerMouth";
import { fitSvgToContent } from "@/lib/svgFit";
import { mouthTrackForAudioUrl } from "@/lib/mouthTrackStore";
import { getCustomTrainer, isCustomTrainerId, signedPhotoUrl } from "@/lib/customTrainers";
import { lookupTalkingClips, type TalkingClip } from "@/lib/customTrainerVideo";
import { TalkingVideoPanel } from "@/components/contentforge/TalkingVideoPanel";
import { X, ChevronLeft, ChevronRight, Play, Pause, Volume2, VolumeX, Check, Clock, Film, Loader2, RefreshCw, ZoomIn, ZoomOut, Home, BarChart3, NotebookPen, FolderOpen, MessageSquareText, BookOpenText, Settings2, HelpCircle, AlertTriangle, Maximize2, Minimize2 } from "lucide-react";
import { HelpModal } from "@/components/HelpModal";
import { RawAgentOutputs } from "@/types/agents";
import { InsertedVideo } from "./VideosTab";
import { VideoTimelinePlacer } from "./VideoTimelinePlacer";
import { FLIP_STYLES, HIGHLIGHT_PALETTES, PreviewActionBar, type FlipStyle, type HighlightPalette } from "./PreviewActionBar";
import { AvatarNarrator } from "./AvatarNarrator";
import { attachDocumentPictures } from "@/lib/documentPictureSlides";
import { DOCUMENT_QUIZ_PLACEMENT, hasPictureMarkers, parseDocumentScreens, spokenTableRow, verbatimBlocks, verbatimParagraphs, type DocumentQuizPlacement } from "@/lib/documentScreens";
import { NarrativeFlipbook } from "./NarrativeFlipbook";
import { VideoWithVisuals, type VisualOverlay } from "./VideoWithVisuals";
import type { TopicNarrative } from "@/lib/visualNarrativeService";
import { AVATAR_TRAINERS, getTrainerMedia, getTrainerVoiceId, type VisemeKey, getAvatarEnv } from "@/lib/avatarTrainers";
import { stripAiPlaceholders, stripNarratorMarkdown, isPlaceholderToken, safeLearnerText, stripOptionPrefix, buildAssessmentNarration } from "@/lib/textCleaningUtility";
import { generateNarrationAudio } from "@/lib/narrationAudioService";
import { toast } from "sonner";
import { logApiUsage } from "@/lib/edgeFunctions";
import { learnerExportMedia, type LearnerExportMedia } from "@/lib/learnerExportData";
import { generateIntroImage, resolveIntroImage } from "@/lib/learnerIntroImage";
import { getCompletionBlockers, getFurthestReachableSlide } from "@/lib/learnerProgression";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { assessmentKindOf, collectAssessmentItems, fillBlankAnswers, normalizeAssessmentAnswer, normalizeBlankAnswer, resolveAssessmentAnswer, resolveMatchPairings } from "@/lib/assessmentAnswer";
import { normalizeForMatch, resolveCourseQuestionBudget, splitSentences, splitTopicContentIntoSlides } from "@/lib/slideBuilder";
import { assessInfographicSvg, buildInfographicUserPrompt, EXPLAINER_INFOGRAPHIC_SYSTEM_PROMPT, extractSvgLabels, INFOGRAPHIC_EXPLAIN_SYSTEM_PROMPT, buildInfographicExplainPrompt, normalizeInfographicSvg } from "@/lib/infographicQuality";
import { carryDiagramsForward, extractDiagramSpecs, findDiagramRevealIndex, isDiagramRevealed, renderDiagramSvg, type DiagramSpec } from "@/lib/diagramSpec";

/* helpers */
function tryParseJSON(raw: unknown): any | null {
  // Some agent outputs arrive already parsed. Use them as they are; anything that isn't text or an object is ignored.
  if (raw && typeof raw === "object") return raw;
  if (typeof raw !== "string" || !raw) return null;
  try { return JSON.parse(raw); } catch {
    const m = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m) { try { return JSON.parse(m[1].trim()); } catch { return null; } }
    return null;
  }
}

/* types */
interface Module {
  title: string;
  topics: string[];
}

function normalizeModuleKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/gi, " ").trim();
}

function buildFallbackInfographicText(module: Module): string {
  const topics = module.topics.filter(Boolean).slice(0, 3);
  if (topics.length === 0) {
    return `A visual summary for ${module.title} showing the core learning flow and main learner decisions.`;
  }
  return `A structured visual for ${module.title} connecting ${topics.join(", ")} into one learner-friendly concept map.`;
}

function getInfographicDescription(visualModule: any, module: Module): string {
  const candidate = [
    visualModule?.infographic_description,
    visualModule?.infographic,
    visualModule?.visual_aid,
    visualModule?.diagram_description,
    visualModule?.slide_layout,
  ].find((value): value is string => typeof value === "string" && value.trim().length > 0);

  return candidate?.trim() || buildFallbackInfographicText(module);
}


function getNarratorExcerpt(text: string, sentenceCount = 3): string {
  const normalized = stripNarratorMarkdown(text);
  if (!normalized) return "";

  const sentences = normalized.match(/[^.!?]+[.!?]+[\])"'`]*|[^.!?]+$/g)?.map((sentence) => sentence.trim()).filter(Boolean) || [normalized];
  return sentences.slice(0, sentenceCount).join(" ");
}

type ElevenLabsAlignment = {
  characters?: string[];
  chars?: string[];
  character_start_times_seconds?: number[];
  character_end_times_seconds?: number[];
  char_start_times_ms?: number[];
  char_durations_ms?: number[];
};

type VisemeCue = {
  startMs: number;
  endMs: number;
  viseme: VisemeKey;
};

type ParsedTtsPayload = {
  audioUrl: string;
  visemeTimeline: VisemeCue[];
};

function decodeBase64Audio(base64Audio: string): Blob {
  const binary = atob(base64Audio);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: "audio/mpeg" });
}

function toMilliseconds(value: number, fromSeconds: boolean): number {
  return fromSeconds ? value * 1000 : value;
}

function mapTokenToViseme(token: string): VisemeKey {
  const normalized = token.toLowerCase();
  if (!normalized || /\s/.test(normalized) || /[.,!?;:'"()\[\]{}\-]/.test(normalized)) return "rest";
  if (["th"].includes(normalized)) return "th";
  if (["ch", "sh", "zh"].includes(normalized)) return "ch";
  if (["ph", "f", "v"].includes(normalized)) return "fv";
  if (["b", "m", "p"].includes(normalized)) return "mbp";
  if (normalized === "l") return "l";
  if (normalized === "r") return "r";
  if (["w", "q", "wh", "qu"].includes(normalized)) return "wq";
  if (["a", "aa"].includes(normalized)) return "aa";
  if (["e", "ee"].includes(normalized)) return "ee";
  if (["i", "y", "ih"].includes(normalized)) return "ih";
  if (["o", "oh"].includes(normalized)) return "oh";
  if (["u", "ou", "oo"].includes(normalized)) return "ou";
  if (/[ae]/.test(normalized)) return "aa";
  if (/[iy]/.test(normalized)) return "ih";
  if (/[ou]/.test(normalized)) return "oh";
  if (/[fv]/.test(normalized)) return "fv";
  if (/[bmp]/.test(normalized)) return "mbp";
  if (/[rl]/.test(normalized)) return normalized.includes("l") ? "l" : "r";
  if (/[wq]/.test(normalized)) return "wq";
  return "rest";
}

function buildVisemeTimeline(alignment: ElevenLabsAlignment | null | undefined): VisemeCue[] {
  if (!alignment) return [];

  const chars = alignment.characters || alignment.chars || [];
  if (!Array.isArray(chars) || chars.length === 0) return [];

  const startsSeconds = alignment.character_start_times_seconds;
  const startsMs = alignment.char_start_times_ms;
  const hasSecondTimings = Array.isArray(startsSeconds) && startsSeconds.length === chars.length;
  const starts = hasSecondTimings
    ? startsSeconds
    : Array.isArray(startsMs) && startsMs.length === chars.length
      ? startsMs
      : [];

  if (starts.length !== chars.length) return [];

  const durations = Array.isArray(alignment.char_durations_ms) && alignment.char_durations_ms.length === chars.length
    ? alignment.char_durations_ms
    : [];
  const endsSeconds = Array.isArray(alignment.character_end_times_seconds) && alignment.character_end_times_seconds.length === chars.length
    ? alignment.character_end_times_seconds
    : [];

  const digraphs = new Set(["th", "sh", "ch", "zh", "ph", "wh", "qu", "oo", "ee", "aa"]);
  const timeline: VisemeCue[] = [];
  let index = 0;

  while (index < chars.length) {
    const current = String(chars[index] || "");
    const next = String(chars[index + 1] || "");
    const pair = `${current}${next}`.toLowerCase();
    const useDigraph = digraphs.has(pair);

    const startMs = toMilliseconds(starts[index], hasSecondTimings);
    let endMs = startMs + 70;

    if (durations.length > 0) {
      const durationMs = useDigraph
        ? (durations[index] || 0) + (durations[index + 1] || 0)
        : (durations[index] || 0);
      endMs = startMs + Math.max(35, durationMs);
    } else if (endsSeconds.length > 0) {
      const end = useDigraph ? endsSeconds[index + 1] : endsSeconds[index];
      endMs = Math.max(startMs + 30, toMilliseconds(end, true));
    } else {
      const nextStart = starts[Math.min(starts.length - 1, index + (useDigraph ? 2 : 1))];
      if (Number.isFinite(nextStart)) {
        endMs = Math.max(startMs + 30, toMilliseconds(nextStart, hasSecondTimings));
      }
    }

    timeline.push({
      startMs,
      endMs,
      viseme: mapTokenToViseme(useDigraph ? pair : current),
    });

    index += useDigraph ? 2 : 1;
  }

  return timeline;
}

async function parseTtsResponse(response: Response): Promise<ParsedTtsPayload> {
  const contentType = response.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    const payload = await response.json();
    const audioBase64: string | undefined = payload?.audioBase64 || payload?.audio_base64;
    if (!audioBase64) {
      throw new Error("TTS response did not include audio payload");
    }

    const blob = decodeBase64Audio(audioBase64);
    return {
      audioUrl: URL.createObjectURL(blob),
      visemeTimeline: buildVisemeTimeline(payload?.alignment || payload?.normalizedAlignment || payload?.normalized_alignment),
    };
  }

  const blob = await response.blob();
  return {
    audioUrl: URL.createObjectURL(blob),
    visemeTimeline: [],
  };
}

function buildFlipChartLines(
  parts: { hook: string; body: string[]; takeaway: string; challenge: string },
  _maxLines: number
) {
  const lines: Array<{ text: string; tone: "lead" | "body" | "takeaway" | "challenge" }> = [];

  // The takeaway and challenge are also shown in their own panel, so the same sentence must not appear as a body bullet too.
  const reserved = new Set([parts.takeaway, parts.challenge].map((value) => normalizeForMatch(value || "")).filter(Boolean));

  const pushSentences = (text: string, tone: "lead" | "body" | "takeaway" | "challenge") => {
    if (!text) return;
    const normalized = stripNarratorMarkdown(text);
    const sentences = splitSentences(normalized);

    for (const sentence of sentences) {
      if (tone !== "takeaway" && tone !== "challenge" && reserved.has(normalizeForMatch(sentence))) continue;
      lines.push({
        text: sentence.replace(/^Key takeaway:\s*/i, "").replace(/^Challenge:\s*/i, "").trim(),
        tone,
      });
    }
  };

  pushSentences(parts.hook, "lead");
  parts.body.forEach((paragraph) => pushSentences(paragraph, "body"));

  if (parts.takeaway) {
    pushSentences(`Key takeaway: ${parts.takeaway}`, "takeaway");
  }

  if (parts.challenge) {
    pushSentences(`Challenge: ${parts.challenge}`, "challenge");
  }

  return lines;
}

type SlideType = "title" | "content" | "assessment" | "summary" | "video" | "narrative-flipbook";

interface Slide {
  /** Heading taken from the script ("# ..." line). Shown instead of the topic title when present. */
  slideHeading?: string;
  /** "Use uploaded document without change": the screen shows and speaks its paragraphs exactly as written. */
  verbatim?: boolean;
  /** The document chapter this screen sits under (verbatim screens only). */
  chapter?: string;
  /** "[PAUSE 10s]" in the document: Next stays locked this many seconds after the screen's narration (verbatim screens only). */
  pauseSeconds?: number;
  type: SlideType;
  moduleIndex: number;
  moduleTitle: string;
  topicIndex?: number;
  topicTitle?: string;
  topicPartIndex?: number;
  topicPartCount?: number;
  /** Size of the slide's picture: small, medium or full. Set when a user inserts or resizes it. */
  visualImageSize?: "small" | "medium" | "full";
  /** True when the picture was uploaded by a user (shown in full, not cropped). */
  visualImageFromUpload?: boolean;
  content?: string;
  infographicSvg?: string;
  visualImageDataUrl?: string;
  visualSvg?: string;
  diagram?: DiagramSpec;
  diagramImmediate?: boolean;
  visualPlacement?: "hero" | "side-panel" | "inline-card";
  visualAltText?: string;
  visualPrompt?: string;
  visualApproved?: boolean;
  wasTrimmedForLayout?: boolean;
  contentTemplate?: ContentTemplate;
  question?: { question: string; options: string[]; correct_answer: string; rationale?: string };
  takeaways?: string[];
  video?: InsertedVideo;
  heygenVideo?: {
    videoUrl: string;
    duration: number;
    visualOverlays: VisualOverlay[];
    title: string;
  };
}

function getDurationMinutes(duration?: string): number {
  const parsed = Number.parseInt(duration || "15", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 15;
}

function getTopicVisual(moduleVisual: any, topicTitle: string) {
  if (!moduleVisual) return undefined;

  // Try multiple possible keys for topic visuals array
  let topicVisuals = Array.isArray(moduleVisual?.topic_visuals) ? moduleVisual.topic_visuals : [];
  if (topicVisuals.length === 0) {
    topicVisuals = Array.isArray(moduleVisual?.topics) ? moduleVisual.topics : [];
  }
  if (topicVisuals.length === 0) {
    topicVisuals = Array.isArray(moduleVisual?.visuals) ? moduleVisual.visuals : [];
  }

  const normalizedTopic = normalizeModuleKey(topicTitle);
  const visual = topicVisuals.find((visual: any) => {
    const candidateTitle = visual?.topic_title || visual?.title || visual?.name || "";
    return candidateTitle && normalizeModuleKey(candidateTitle) === normalizedTopic;
  });

  if (!visual) {
    if (topicVisuals.length > 0) {
      console.warn(`[Visual Matching] Could not find visual for topic "${topicTitle}". Available topics in module:`,
        topicVisuals.map((v: any) => ({
          title: v?.topic_title || v?.title || v?.name,
          hasImage: !!v?.generated_image_data_url || !!v?.imageDataUrl,
          hasSvg: !!v?.generated_scene_svg || !!v?.sceneSvg,
        }))
      );
    } else {
      console.warn(`[Visual Matching] No topic_visuals array found for topic "${topicTitle}". Module visual keys:`, Object.keys(moduleVisual || {}));
    }

    // Try a fallback: if there's only one visual and we haven't found it, use that
    if (topicVisuals.length === 1 && !topicVisuals[0]?.topic_title && !topicVisuals[0]?.title) {
      console.debug(`[Visual Matching] Fallback: using first visual for "${topicTitle}"`);
      return topicVisuals[0];
    }
  }

  return visual;
}

/* Parse writer content into structured parts */
function parseContentParts(text: string) {
  const lines = text
    .split("\n")
    .filter((line) => !line.match(/^#{1,3}\s/))
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !isPlaceholderToken(line))
    // Drop generation metadata lines that leak into content (e.g. "Word Count: 398")
    .filter((line) => !/^(word\s*count|wordcount|token\s*count|char(acter)?\s*count)\s*[:=]/i.test(line));
  const joined = lines.join("\n").trim();
  const paragraphs = joined
    .split(/\n\n+/)
    .map((paragraph) => safeLearnerText(paragraph))
    .filter(Boolean);

  let hook = "";
  let body: string[] = [];
  let takeaway = "";
  let challenge = "";

  paragraphs.forEach((p, i) => {
    if (i === 0) {
      hook = safeLearnerText(p);
    } else if (p.match(/^(Key Takeaway|Takeaway|Remember|Tip)/i)) {
      takeaway = safeLearnerText(p.replace(/^(Key Takeaway:|Takeaway:|Remember:|Tip:\s*)/i, "").trim());
    } else if (p.match(/^(Challenge:|Next time|Try this:)/i) || (i === paragraphs.length - 1 && p.length < 120)) {
      challenge = safeLearnerText(p.replace(/^(Challenge:\s*)/i, "").trim());
    } else {
      const cleaned = safeLearnerText(p);
      if (cleaned) body.push(cleaned);
    }
  });

  // If no takeaway found, check last body paragraph
  if (!takeaway && body.length > 1) {
    const last = body[body.length - 1];
    if (last.length < 100) {
      takeaway = safeLearnerText(last);
      body = body.slice(0, -1);
    }
  }

  // Final fallback: derive a one-sentence takeaway from any available prose so the
  // Key Takeaway panel doesn't render the "Content not available" filler.
  if (!takeaway) {
    const source = [...body, hook].find((value) => value && !isPlaceholderToken(value));
    const lastSentence = source ? splitSentences(source).slice(-1)[0] : "";
    if (lastSentence && !isPlaceholderToken(lastSentence)) takeaway = safeLearnerText(lastSentence);
  }

  return { hook, body, takeaway, challenge };
}

type ContentTemplate = "dashboard" | "guided-notes" | "scenario" | "media-quiz" | "summary-panel";
type AssessmentIntensity = "light" | "standard" | "deep";

export const ANSWER_REVEAL_DELAY_MS = 1500;

function AnswerFeedbackBanner({ correct, revealed, letter }: { correct: boolean; revealed: boolean; letter?: string }) {
  return (
    <div role="status" aria-live="polite" className={`mb-4 flex flex-wrap items-center gap-3 rounded-lg border-2 px-4 py-3 text-[16px] font-bold ${correct ? "border-emerald-500 bg-emerald-50 text-emerald-700" : "border-red-400 bg-red-50 text-red-700"}`}>
      <span className={`flex h-7 w-7 items-center justify-center rounded-full text-white ${correct ? "bg-emerald-500" : "bg-red-500"}`}>
        {correct ? <Check className="h-4 w-4 stroke-[3]" /> : <X className="h-4 w-4 stroke-[3]" />}
      </span>
      {correct ? "Correct answer" : "Incorrect"}
      {!correct && revealed && letter && <span className="font-semibold text-emerald-700">— The correct answer is option {letter}.</span>}
    </div>
  );
}

export function inferContentTemplate(slide: Pick<Slide, "contentTemplate" | "topicIndex" | "topicPartIndex" | "topicPartCount" | "verbatim">, hasVisual: boolean): ContentTemplate {
  // An unchanged document is shown as written: no scenario or consolidation panels built from its text.
  if (slide.verbatim) return "guided-notes";
  // Legacy media-quiz and dashboard screens repeated the same paragraph across
  // Objective/Canvas/Explanation/Coaching panels and showed an empty "Did you know".
  // Both resolve to guided notes: the narrated lines shown once, with the trainer.
  if (slide.contentTemplate === "media-quiz" || slide.contentTemplate === "dashboard") return "guided-notes";
  if (
    slide.contentTemplate === "guided-notes" ||
    slide.contentTemplate === "scenario" ||
    slide.contentTemplate === "summary-panel"
  ) {
    return slide.contentTemplate;
  }
  if ((slide.topicPartCount || 1) > 1 && (slide.topicPartIndex || 0) === (slide.topicPartCount || 1) - 1) return "summary-panel";
  void hasVisual;
  return "guided-notes";
}

function getTopicLearningObjectives(moduleTopics: string[], topicTitle?: string): string[] {
  const seeded = topicTitle ? [topicTitle, ...moduleTopics.filter((topic) => topic !== topicTitle)] : moduleTopics;
  return Array.from(new Set(seeded.filter(Boolean))).slice(0, 3);
}

function getQuickFact(parts: { hook: string; body: string[]; takeaway: string; challenge: string }): string {
  if (parts.takeaway && !isPlaceholderToken(parts.takeaway)) return parts.takeaway;
  const source = [parts.challenge, parts.hook, ...parts.body].find((value) => value && !isPlaceholderToken(value));
  if (!source) return "";
  const sentence = stripNarratorMarkdown(source).match(/[^.!?]+[.!?]+|[^.!?]+$/)?.[0]?.trim();
  return sentence && !isPlaceholderToken(sentence) ? sentence : "";
}

function getTargetCourseQuestionCount(durationMinutes: number, intensity: AssessmentIntensity): number {
  const base = durationMinutes <= 5
    ? 3
    : durationMinutes <= 10
      ? 5
      : durationMinutes <= 15
        ? 7
        : durationMinutes <= 20
          ? 9
          : durationMinutes <= 30
            ? 12
            : durationMinutes <= 45
              ? 16
              : 20;

  const multiplier: Record<AssessmentIntensity, number> = {
    light: 0.75,
    standard: 1,
    deep: 1.25,
  };

  return Math.max(2, Math.round(base * multiplier[intensity]));
}

function allocateQuestionsPerModule(modules: Module[], totalQuestions: number): number[] {
  if (modules.length === 0 || totalQuestions <= 0) return [];

  const weights = modules.map((module) => Math.max(1, module.topics.length || 1));
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0) || modules.length;
  const counts = new Array(modules.length).fill(0);

  let remaining = totalQuestions;
  if (totalQuestions >= modules.length) {
    for (let i = 0; i < modules.length; i++) counts[i] = 1;
    remaining -= modules.length;
  }

  const fractional: Array<{ index: number; fraction: number }> = [];
  for (let i = 0; i < modules.length; i++) {
    if (remaining <= 0) {
      fractional.push({ index: i, fraction: 0 });
      continue;
    }
    const raw = (weights[i] / totalWeight) * remaining;
    const whole = Math.floor(raw);
    counts[i] += whole;
    fractional.push({ index: i, fraction: raw - whole });
  }

  let assigned = counts.reduce((sum, value) => sum + value, 0);
  let leftovers = totalQuestions - assigned;
  fractional.sort((a, b) => b.fraction - a.fraction);

  let pointer = 0;
  while (leftovers > 0 && fractional.length > 0) {
    counts[fractional[pointer % fractional.length].index] += 1;
    leftovers -= 1;
    pointer += 1;
  }

  return counts;
}

/* Seeded Fisher-Yates shuffle — deterministic per question so preview, export and narration all share one option order */
function shuffleQuestionOptions(options: string[], seedKey: string): string[] {
  const arr = [...options];
  let h = 2166136261;
  for (const ch of seedKey) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rand = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 100000) / 100000; };
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}

/* The blanks an authored passage asks the learner to fill, in reading order. */
const PASSAGE_BLANK_PATTERN = /_{2,}|\.{3,}|\[[\s_]{1,}\]|\{\s*\}/g;

function splitPassageAtBlanks(passage: string): string[] {
  return String(passage || "").split(PASSAGE_BLANK_PATTERN);
}

function findModuleMatchedQuestionIndexes(mcqs: any[], module: Module): number[] {
  const normalizedTitle = normalizeModuleKey(module.title);
  const normalizedTopics = new Set(module.topics.map((topic) => normalizeModuleKey(topic)));

  return mcqs
    .map((question, index) => ({ question, index }))
    .filter(({ question }) => {
      const questionModuleTitle = question?.module_title || question?.module || question?.moduleTitle || "";
      const questionTopicTitle = question?.topic_title || question?.topic || question?.topicTitle || "";
      const moduleMatch = questionModuleTitle && normalizeModuleKey(questionModuleTitle) === normalizedTitle;
      const topicMatch = questionTopicTitle && normalizedTopics.has(normalizeModuleKey(questionTopicTitle));
      return Boolean(moduleMatch || topicMatch);
    })
    .map(({ index }) => index);
}

/* build slides from agent outputs */
/** Single source of truth for what is spoken on a screen: exactly the lines the learner sees.
 *  Used by the in-app preview AND the downloaded course so audio and text can never drift. */
export function getOnScreenLines(content: string, maxLines = 10) {
  const parts = parseContentParts(content || "");
  const takeawayKey = normalizeForMatch(String(parts.takeaway || ""));
  return buildFlipChartLines(parts, maxLines).filter((line: any) => {
    if (!takeawayKey || line.tone === "takeaway") return true;
    const k = normalizeForMatch(String(line.text || "").replace(/^key takeaway:?\s*/i, ""));
    return !(k && (k === takeawayKey || takeawayKey.includes(k) || k.includes(takeawayKey)));
  });
}

export function buildSlideNarration(slide: { type: string; content?: string; question?: any; verbatim?: boolean } | undefined, maxLines = 10): string {
  if (!slide) return "";
  if (slide.type === "assessment") return slide.question ? buildAssessmentNarration(slide.question) : "";
  if (slide.type !== "content") return "";
  // An unchanged document is read out in full, word for word; a full stop is added only where a paragraph has no ending.
  if (slide.verbatim) {
    return verbatimBlocks(slide.content || "")
      .flatMap((block) => (block.table ? block.table.map(spokenTableRow) : [block.text]))
      .map((p) => (/[.!?]["'”’)\]]*$/.test(p) ? p : `${p}.`))
      .join(" ");
  }
  return getOnScreenLines(slide.content || "", maxLines)
    .map((l: any) => String(l.text || "").trim().replace(/[.!?]*$/, "."))
    .filter((t: string) => t.length > 1)
    .join(" ")
    .slice(0, 2500);
}

// Screens edited by hand (SCORM editor) replace the built screens; the modules stay as built.
export function buildSlides(rawOutputs: RawAgentOutputs, insertedVideos: InsertedVideo[] = [], courseDuration?: string, maxLines = 10, assessmentIntensity: AssessmentIntensity = "standard" as AssessmentIntensity) {
  const built = buildSlidesFromOutputs(rawOutputs, insertedVideos, courseDuration, maxLines, assessmentIntensity);
  const override = rawOutputs?.slidesOverride;
  return Array.isArray(override) ? { ...built, slides: override as Slide[] } : built;
}

function buildSlidesFromOutputs(rawOutputs: RawAgentOutputs, insertedVideos: InsertedVideo[] = [], courseDuration?: string, maxLines = 10, assessmentIntensity: AssessmentIntensity = "standard"): { modules: Module[]; slides: Slide[] } {
  const archData = tryParseJSON(rawOutputs.architect);
  const writerText = typeof rawOutputs.writer === "string" ? rawOutputs.writer : rawOutputs.writer ? JSON.stringify(rawOutputs.writer) : "";
  const assessData = tryParseJSON(rawOutputs.assessment);
  const visualData = tryParseJSON(rawOutputs.visual);
  const narrativeScenesData = tryParseJSON(rawOutputs.narrativeScenes);
  // Visuals drawn for diagrams, images or charts the script refers to, keyed by topic title.
  const drawnDiagrams: Record<string, DiagramSpec> = tryParseJSON(rawOutputs.diagrams) || {};
  const heygenVideosData = tryParseJSON(rawOutputs.heygenVideos);
  const durationMinutes = getDurationMinutes(courseDuration);

  // Extract modules
  let modules: Module[] = [];
  if (archData) {
    const mods = archData.modules || archData.course_structure?.modules || archData.course_modules || [];
    modules = (Array.isArray(mods) ? mods : []).map((m: any, mi: number) => ({
      title: m.module_title || m.title || m.name || `Module ${mi + 1}`,
      topics: (m.topics || m.sections || m.lessons || []).map((t: any, ti: number) =>
        typeof t === "string" ? t : t.topic_name || t.topic_title || t.title || t.name || `Module ${mi + 1} - Part ${ti + 1}`
      ),
    }));
  }

  if (modules.length === 0) {
    modules = [{ title: "Module 1", topics: ["Introduction"] }];
  }

  modules = modules.map(module => ({ ...module, topics: module.topics.length ? module.topics : [module.title] }));

  // Extract MCQs
  const mcqs = collectAssessmentItems(assessData);
  const maxQuestionCount = resolveCourseQuestionBudget(mcqs.length, modules, durationMinutes, assessmentIntensity);
  const questionsPerModule = allocateQuestionsPerModule(modules, maxQuestionCount);
  const usedQuestionIndexes = new Set<number>();

  // Extract infographic descriptions from visual agent
  const visualModules = visualData?.modules || visualData?.course_visual_plan?.modules || visualData?.module_visuals || [];

  // Debug: Log visual data structure to help diagnose missing visuals
  if (visualData && Object.keys(visualData).length > 0) {
    console.log("Visual agent data available. Structure:", {
      hasModules: !!visualData.modules,
      hasVisualPlan: !!visualData.course_visual_plan,
      hasModuleVisuals: !!visualData.module_visuals,
      visualModulesCount: visualModules.length,
      visualModuleSample: visualModules[0],
    });
  } else {
    console.warn("No visual agent data found in rawOutputs.visual");
  }

  // Build slides
  const slides: Slide[] = [];

  const lessonBodies = resolveLessonContent(writerText, modules);

  // Document mode ("use uploaded document without change"): screens follow the document's own "Slide N" sections.
  // The screens are the document sections; DOCUMENT_QUIZ_PLACEMENT decides whether quiz screens are added. No summary screen.
  if ((visualData as any)?.verbatimScript === true && writerText.trim()) {
    // A document with "Slide N" sections sets its own pages. Any other document is split into screen-sized pieces.
    const pagination: string = (visualData as any)?.documentPagination || (/^\s*\[NEW SLIDE\]\s*$/im.test(writerText) ? "slides" : "none");
    const screens = parseDocumentScreens(writerText, pagination === "slides" ? {} : {
      paginate: (text) => splitTopicContentIntoSlides(text, durationMinutes, maxLines).map((chunk) => chunk.text),
    });
    const documentPictures: any[] = Array.isArray((visualData as any)?.documentPictures) ? (visualData as any).documentPictures : [];
    const firstModule = modules[0];
    const moduleIndex = 0;
    const moduleTitle = firstModule?.title || "";
    if (modules.length > 0) slides.push({ type: "title", moduleIndex, moduleTitle });
    // The document's slides are the course: no summary screen is added, and quiz screens only where the product rule asks.
    const quizPlacement: DocumentQuizPlacement = DOCUMENT_QUIZ_PLACEMENT;
    const sectionCount = Math.max(1, new Set(screens.map((screen) => screen.sectionIndex)).size);
    const totalQuestions = quizPlacement === "none" ? 0 : Math.min(mcqs.length, questionsPerModule.reduce((sum: number, n: number) => sum + n, 0));
    let nextQuestion = 0;
    const pushQuestions = (count: number) => {
      for (let k = 0; k < count && nextQuestion < totalQuestions; k++, nextQuestion++) {
        const authoredQuestion = mcqs[nextQuestion];
        if (!authoredQuestion) continue;
        const mcq = assessmentKindOf(authoredQuestion) === "mcq" ? normalizeAssessmentAnswer(authoredQuestion) : authoredQuestion;
        const shuffled = Array.isArray(mcq.options) && mcq.options.length > 1
          ? { ...mcq, options: shuffleQuestionOptions(mcq.options, `${nextQuestion}|${mcq.question || ""}`) }
          : mcq;
        const isScenario = shuffled.situation || shuffled.scenario || shuffled.context;
        slides.push({ type: "assessment", moduleIndex, moduleTitle, question: shuffled, contentTemplate: isScenario ? "scenario" : undefined });
      }
    };
    screens.forEach((screen, si) => {
      const picture = screen.pictureIndex !== null ? documentPictures[screen.pictureIndex] : undefined;
      slides.push({
        type: "content",
        moduleIndex,
        moduleTitle,
        topicIndex: screen.sectionIndex,
        topicTitle: screen.heading,
        topicPartIndex: screen.partIndex,
        topicPartCount: screen.partCount,
        content: screen.paragraphs.join("\n\n"),
        slideHeading: screen.heading || undefined,
        verbatim: true,
        chapter: screen.chapter || undefined,
        pauseSeconds: screen.pauseSeconds ?? undefined,
        ...(picture?.dataUrl ? { visualImageDataUrl: picture.dataUrl, visualApproved: true, visualImageFromUpload: true } : {}),
      } as Slide);
      if (quizPlacement !== "each" || screens[si + 1]?.sectionIndex === screen.sectionIndex) return;
      // After the section's last screen: its share of the questions, an even split with the first sections taking any remainder.
      const gi = screen.sectionIndex;
      pushQuestions(Math.floor(totalQuestions / sectionCount) + (gi < totalQuestions % sectionCount ? 1 : 0));
    });
    if (quizPlacement === "end") pushQuestions(totalQuestions);
    const ordered = carryDiagramsForward(sequenceLessonSlides(slides));
    // Courses made before pictures were anchored in the text: place them by section title, as they were.
    return { modules, slides: hasPictureMarkers(writerText) ? ordered : attachDocumentPictures(ordered, documentPictures) };
  }

  let topicCounter = 0;

  modules.forEach((mod, mi) => {
    const matchedVisualModule = visualModules.find((vm: any) => {
      const moduleTitle = vm?.module_title || vm?.title || vm?.name || "";
      return moduleTitle && normalizeModuleKey(moduleTitle) === normalizeModuleKey(mod.title);
    }) || visualModules[mi];
    const infographicDescription = getInfographicDescription(matchedVisualModule, mod);

    // 1. Title slide - only for the first module (course opening)
    if (mi === 0) {
      slides.push({ type: "title", moduleIndex: mi, moduleTitle: mod.title });
    }

    // 2. Content slides - one per topic
    mod.topics.forEach((topic, ti) => {
      const sectionText = lessonBodies[mi]?.[ti] || "";

      // For image-based learning, use narrative scenes; otherwise use visual design plan
      let narrativeForTopic = null;
      if (narrativeScenesData) {
        const narratives = Array.isArray(narrativeScenesData) ? narrativeScenesData : [narrativeScenesData];
        const normalizedTopic = normalizeModuleKey(topic);

        // First try exact match on normalized titles
        narrativeForTopic = narratives.find((n: any) =>
          normalizeModuleKey(n.topicTitle || "") === normalizedTopic
        );

        // If no exact match, fall back to the global topic order. Using the
        // per-module topic index here reused narrative[0] for the first topic
        // of every module, which made the same generated image/story repeat.
        if (!narrativeForTopic && topicCounter < narratives.length) {
          const fallback = narratives[topicCounter];
          if (fallback && Array.isArray(fallback.scenes) && fallback.scenes.length > 0) {
            narrativeForTopic = fallback;
          }
        }
      }

      // If narrative scenes exist, create a flipbook slide (image-based learning flow)
      if (narrativeForTopic && Array.isArray(narrativeForTopic.scenes) && narrativeForTopic.scenes.length > 0) {
        slides.push({
          type: "narrative-flipbook",
          moduleIndex: mi,
          moduleTitle: mod.title,
          topicIndex: ti,
          topicTitle: topic,
          narrative: narrativeForTopic,
          infographicSvg: ti === 0 ? infographicDescription : undefined,
        } as any);
      } else {
        // Fallback to content chunks for non-image-based or when no narrative scenes
        const { text: screenText, diagrams } = extractDiagramSpecs(sectionText);
        const contentChunks = splitTopicContentIntoSlides(screenText, durationMinutes, maxLines);
        // One diagram per topic. It goes on the screen whose narration first mentions it, or the first screen if none does.
        const diagram: DiagramSpec | undefined = diagrams[0] ?? drawnDiagrams[topic];
        const diagramChunkIndex = diagram
          ? Math.max(0, contentChunks.findIndex((chunk) => findDiagramRevealIndex(splitSentences(chunk.text), diagram) >= 0))
          : -1;
        const topicVisual = getTopicVisual(matchedVisualModule, topic);

        // Extract visual data with multiple fallback field names
        let generatedImageDataUrl: string | undefined;
        let generatedSceneSvg: string | undefined;

        if (topicVisual) {
          const imageUrl = topicVisual.generated_image_data_url
            || topicVisual.imageDataUrl
            || topicVisual.image_url
            || topicVisual.dataUrl;
          if (typeof imageUrl === "string" && imageUrl.trim().length > 0) {
            generatedImageDataUrl = imageUrl;
          }

          const svgContent = topicVisual.generated_scene_svg
            || topicVisual.sceneSvg
            || topicVisual.svg;
          if (typeof svgContent === "string" && svgContent.trim().length > 0) {
            generatedSceneSvg = normalizeInfographicSvg(svgContent);
          }
        }

        const screenTemplate = topicVisual?.screen_template === "dashboard" || topicVisual?.screen_template === "guided-notes" || topicVisual?.screen_template === "scenario" || topicVisual?.screen_template === "media-quiz" || topicVisual?.screen_template === "summary-panel"
          ? topicVisual.screen_template
          : undefined;

        // Detailed logging for debugging - only on first topic to reduce noise
        if (topic === (modules[0]?.topics?.[0] || "")) {
          console.log(`[Visual Extraction] Topic: "${topic}"`, {
            hasTopicVisual: !!topicVisual,
            hasImage: !!generatedImageDataUrl,
            hasSvg: !!generatedSceneSvg,
            visualFields: topicVisual ? Object.keys(topicVisual) : [],
          });
        }

        contentChunks.forEach((chunk, chunkIndex) => {
          slides.push({
            type: "content",
            moduleIndex: mi,
            moduleTitle: mod.title,
            topicIndex: ti,
            topicTitle: topic,
            topicPartIndex: chunkIndex,
            topicPartCount: contentChunks.length,
            content: chunk.text,
            slideHeading: chunk.heading,
            wasTrimmedForLayout: chunk.wasTrimmed,
            infographicSvg: ti === 0 && chunkIndex === 0 ? infographicDescription : undefined,
            diagram: chunkIndex === diagramChunkIndex ? diagram : undefined,
            visualImageDataUrl: chunkIndex === 0 ? generatedImageDataUrl : undefined,
            visualSvg: chunkIndex === 0 ? generatedSceneSvg : undefined,
            visualPlacement: chunkIndex === 0 ? topicVisual?.placement : undefined,
            visualAltText: chunkIndex === 0 ? topicVisual?.alt_text : undefined,
            visualPrompt: chunkIndex === 0 ? topicVisual?.image_prompt : undefined,
            visualApproved: chunkIndex === 0 ? Boolean(topicVisual?.image_approved) : undefined,
            visualImageSize: chunkIndex === 0 ? imageSizeOf(topicVisual?.image_size) : undefined,
            visualImageFromUpload: chunkIndex === 0 ? topicVisual?.image_source === "upload" : undefined,
            contentTemplate: chunkIndex === 0 ? screenTemplate : "guided-notes",
          });
        });
      }
      topicCounter++;
    });

    // 3. Assessment slides (proportional to module size and duration)
    const desiredQuestionCount = questionsPerModule[mi] || 0;
    if (desiredQuestionCount > 0) {
      const moduleMatchedIndexes = findModuleMatchedQuestionIndexes(mcqs, mod).filter((questionIndex) => !usedQuestionIndexes.has(questionIndex));
      const selectedIndexes: number[] = [];

      for (const questionIndex of moduleMatchedIndexes) {
        if (selectedIndexes.length >= desiredQuestionCount) break;
        selectedIndexes.push(questionIndex);
        usedQuestionIndexes.add(questionIndex);
      }

      if (selectedIndexes.length < desiredQuestionCount) {
        for (let questionIndex = 0; questionIndex < mcqs.length; questionIndex++) {
          if (selectedIndexes.length >= desiredQuestionCount) break;
          if (usedQuestionIndexes.has(questionIndex)) continue;
          selectedIndexes.push(questionIndex);
          usedQuestionIndexes.add(questionIndex);
        }
      }

      selectedIndexes.forEach((questionIndex) => {
        const authoredQuestion = mcqs[questionIndex];
        if (!authoredQuestion) return;
        // Only choice questions carry an option-text key; match and fill items
        // keep their own authored key (pairings / per-blank answers) untouched.
        const mcq = assessmentKindOf(authoredQuestion) === "mcq"
          ? normalizeAssessmentAnswer(authoredQuestion)
          : authoredQuestion;
        // Shuffle answer options once at build time so the correct answer is
        // randomly placed (not always option B) across preview, export and narration.
        const shuffledMcq = Array.isArray(mcq.options) && mcq.options.length > 1
          ? { ...mcq, options: shuffleQuestionOptions(mcq.options, `${questionIndex}|${mcq.question || ""}`) }
          : mcq;
        // Determine template: scenario-based questions get "scenario", others get default
        const isScenario = shuffledMcq.situation || shuffledMcq.scenario || shuffledMcq.context;
        slides.push({
          type: "assessment",
          moduleIndex: mi,
          moduleTitle: mod.title,
          question: shuffledMcq,
          contentTemplate: isScenario ? "scenario" : undefined,
        });
      });
    }

    // 3b. Insert HeyGen video slides for this module
    if (Array.isArray(heygenVideosData)) {
      const modHeygenVideos = heygenVideosData.filter((vid: any) => {
        const assignedModule = (vid.videoTitle || "").toLowerCase();
        const currentModule = mod.title.toLowerCase();
        // Match based on title similarity or exact match
        return assignedModule.includes(currentModule) || currentModule.includes(assignedModule.split(" ")[0]);
      });

      modHeygenVideos.forEach((vid: any) => {
        if (vid.videoUrl && vid.duration) {
          slides.push({
            type: "video",
            moduleIndex: mi,
            moduleTitle: mod.title,
            topicTitle: vid.title || vid.videoTitle,
            heygenVideo: {
              videoUrl: vid.videoUrl,
              duration: vid.duration,
              visualOverlays: vid.visualOverlays || [],
              title: vid.title || vid.videoTitle,
            },
          });
        }
      });
    }

    // 3c. Insert user-inserted video slides for this module (exact match module titles).
    // Videos with no assigned module are NOT automatically placed - they appear in a separate "unassigned" list.
    const modVideos = insertedVideos.filter(v => {
      const assigned = (v.moduleTitle || "").trim();
      if (!assigned) return false; // Don't auto-assign unassigned videos
      // Exact match on normalized titles
      return normalizeModuleKey(assigned) === normalizeModuleKey(mod.title);
    });
    modVideos.forEach(vid => {
      slides.push({
        type: "video",
        moduleIndex: mi,
        moduleTitle: mod.title,
        topicTitle: vid.title,
        video: vid,
      });
    });

    // 4. Summary slide
    slides.push({
      type: "summary",
      moduleIndex: mi,
      moduleTitle: mod.title,
      takeaways: mod.topics.slice(0, 3),
    });
  });

  // Pictures from the uploaded document go on the first screen of the section they sit under.
  const sectionPictures = (visualData as any)?.documentPictures;
  return { modules, slides: attachDocumentPictures(carryDiagramsForward(sequenceLessonSlides(slides)), sectionPictures) };
}

/* A user's picture: size choices and the width each one takes. */
const IMAGE_SIZE_WIDTH: Record<"small" | "medium" | "full", string> = { small: "50%", medium: "75%", full: "100%" };
function imageSizeOf(value: unknown): "small" | "medium" | "full" | undefined {
  return value === "small" || value === "medium" || value === "full" ? value : undefined;
}

/** Shown on a text slide that has no picture: upload a file, choose its size, and place it on this slide. */
const InsertImagePanel: React.FC<{
  onSave: (dataUrl: string, mime: string, size: "small" | "medium" | "full") => void;
  onGenerate: () => void;
  generating: boolean;
}> = ({ onSave, onGenerate, generating }) => {
  const [size, setSize] = useState<"small" | "medium" | "full">("medium");
  const [pending, setPending] = useState<{ dataUrl: string; mime: string; name: string } | null>(null);
  const pickFile = (file: File) => {
    if (!file.type.startsWith("image/")) { toast.error("Choose an image file (PNG, JPG or WebP)."); return; }
    if (file.size > 8 * 1024 * 1024) { toast.error("That image is over 8 MB. Choose a smaller one."); return; }
    const reader = new FileReader();
    reader.onload = () => setPending({ dataUrl: String(reader.result), mime: file.type, name: file.name });
    reader.onerror = () => toast.error("The image could not be read. Try another file.");
    reader.readAsDataURL(file);
  };
  return (
    <div className="mb-5 rounded-[18px] border border-dashed border-[#9db4d3] bg-[#f5f8fd] p-4">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onGenerate} disabled={generating}
          className="rounded-full border border-[#d8deea] bg-white px-3 py-1.5 text-[12px] font-[800] text-[#1e3a5f] disabled:opacity-60">
          {generating ? "Generating…" : "Generate image"}
        </button>
        <label className="cursor-pointer rounded-full border border-[#d8deea] bg-white px-3 py-1.5 text-[12px] font-[800] text-[#1e3a5f]">
          Insert image
          <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) pickFile(f); e.target.value = ""; }} />
        </label>
        {pending ? <span className="text-[12px] text-[#4b6592]">{pending.name}</span> : null}
      </div>
      {pending ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <label className="text-[12px] font-[800] text-[#1e3a5f]">
            Size{" "}
            <select value={size} onChange={(e) => setSize(e.target.value as "small" | "medium" | "full")}
              className="ml-1 rounded-md border border-[#d8deea] bg-white px-2 py-1 text-[12px]">
              <option value="small">Small (half width)</option>
              <option value="medium">Medium (three quarters)</option>
              <option value="full">Full width</option>
            </select>
          </label>
          <button type="button" onClick={() => { onSave(pending.dataUrl, pending.mime, size); setPending(null); }}
            className="rounded-full bg-[#1e3a5f] px-3 py-1.5 text-[12px] font-[800] text-white">
            Place on this slide
          </button>
          <button type="button" onClick={() => setPending(null)} className="text-[12px] underline text-[#4b6592]">Cancel</button>
        </div>
      ) : null}
    </div>
  );
};

/* Confetti animation */
const Confetti: React.FC = () => {
  const colors = ["#10b981", "#3b82f6", "#f59e0b", "#ec4899", "#8b5cf6", "#06b6d4"];
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none z-10">
      {Array.from({ length: 40 }).map((_, i) => (
        <div
          key={i}
          className="absolute w-2 h-2 rounded-full animate-confetti"
          style={{
            backgroundColor: colors[i % colors.length],
            left: `${Math.random() * 100}%`,
            animationDelay: `${Math.random() * 2}s`,
            animationDuration: `${2 + Math.random() * 2}s`,
          }}
        />
      ))}
    </div>
  );
};

/* Infographic Visual Aid (on-demand SVG generation) */
function extractSVG(text: string): string {
  const svgMatch = text.match(/<svg[\s\S]*?<\/svg>/i);
  if (svgMatch) return svgMatch[0];
  const codeMatch = text.match(/```(?:svg|xml)?\s*([\s\S]*?)```/);
  if (codeMatch) {
    const inner = codeMatch[1].trim();
    const innerSvg = inner.match(/<svg[\s\S]*?<\/svg>/i);
    if (innerSvg) return innerSvg[0];
  }
  return "";
}

/**
 * The infographic agent sometimes stores finished SVG markup in the
 * "description" field. Split it: markup is rendered as the image, and a
 * plain-text summary (from the SVG's own labels) is used for explanations.
 * Raw code must never reach learner-facing text.
 */
export function splitInfographicDescription(raw: string): { svg: string; text: string } {
  const source = raw || "";
  const match = source.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) {
    const text = source.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return { svg: "", text };
  }
  const svgMarkup = match[0];
  const labels = Array.from(svgMarkup.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi))
    .map((m) => m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const outside = source.replace(svgMarkup, " ").replace(/<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const text = [outside, labels.join(" · ")].filter(Boolean).join(" — ");
  return { svg: svgMarkup.replace(/<script[\s\S]*?<\/script>/gi, ""), text };
}

// Same bound the pipeline uses for its own diagram calls, so a stalled request ends in an error, not a spinner.
const INFOGRAPHIC_TIMEOUT_MS = 90_000;
const INFOGRAPHIC_TIMEOUT_MESSAGE = "The diagram service did not respond in time. Try again.";

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const InfographicVisualAid: React.FC<{ description: string; moduleTitle: string; topicTitle?: string; content?: string; standalone?: boolean }> = ({ description: rawDescription, moduleTitle, topicTitle, content, standalone = false }) => {
  const parsed = useMemo(() => splitInfographicDescription(rawDescription), [rawDescription]);
  const description = parsed.text || moduleTitle;
  // Stored SVGs that fail the shared quality rule are regenerated as teaching diagrams.
  const storedOk = useMemo(() => (parsed.svg ? assessInfographicSvg(parsed.svg).ok : false), [parsed.svg]);
  const [expanded, setExpanded] = useState(false);
  const [svg, setSvg] = useState(() => (parsed.svg && storedOk ? normalizeInfographicSvg(parsed.svg) : ""));
  useEffect(() => {
    setSvg(parsed.svg && storedOk ? normalizeInfographicSvg(parsed.svg) : "");
  }, [parsed.svg, storedOk]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [errorDetail, setErrorDetail] = useState("");
  const [showZoomed, setShowZoomed] = useState(false);
  const [explanation, setExplanation] = useState("");
  const [explaining, setExplaining] = useState(false);
  const [zoomLevel, setZoomLevel] = useState(1.45);
  const inlineSvgRef = useRef<HTMLDivElement>(null);
  const focusSvgRef = useRef<HTMLDivElement>(null);

  // Make sure generated text isn't clipped by the SVG's own viewBox
  useLayoutEffect(() => { fitSvgToContent(inlineSvgRef.current); }, [svg, expanded]);
  useLayoutEffect(() => { fitSvgToContent(focusSvgRef.current); }, [svg, showZoomed]);

  const generateSvg = useCallback(async (force = false) => {
    if ((!force && svg) || loading) return;
    setLoading(true);
    setError(false);
    setErrorDetail("");
    let reason = "";
    try {
      const { supabase } = await import("@/integrations/supabase/client");
      const userMessage = buildInfographicUserPrompt({ moduleTitle, topicTitle, content: content || description });
      let best = "";
      for (let attempt = 0; attempt < 2; attempt++) {
        const { data, error: fnErr } = await withTimeout(supabase.functions.invoke("claude", {
          body: { systemPrompt: EXPLAINER_INFOGRAPHIC_SYSTEM_PROMPT, userMessage: attempt ? `${userMessage}\nYour previous diagram was too sparse or had tiny text. Use bold sans-serif text (body >= 20px, headings >= 26px), rich visual cards, and fill 85% of the canvas.` : userMessage },
        }), INFOGRAPHIC_TIMEOUT_MS, INFOGRAPHIC_TIMEOUT_MESSAGE);
        if (fnErr || data?.error) {
          reason = fnErr?.message || data?.error || "The AI service returned no response.";
          continue;
        }
        const result = extractSVG(data.text || "");
        if (!result) {
          reason = "The AI reply did not contain a complete SVG diagram.";
          continue;
        }
        best = result;
        if (assessInfographicSvg(result).ok) break;
      }
      if (best) setSvg(normalizeInfographicSvg(best));
      else if (parsed.svg) setSvg(normalizeInfographicSvg(parsed.svg));
      else {
        setErrorDetail(reason);
        setError(true);
      }
    } catch (err) {
      if (parsed.svg) setSvg(normalizeInfographicSvg(parsed.svg));
      else {
        setErrorDetail(err instanceof Error ? err.message : "Unexpected error.");
        setError(true);
      }
    } finally {
      setLoading(false);
    }
  }, [svg, loading, description, moduleTitle, topicTitle, content, parsed.svg]);

  const handleToggle = () => {
    if (!expanded && !svg && !loading) generateSvg();
    setExpanded(!expanded);
  };

  const explainImage = useCallback(async () => {
    if (explaining) return;
    if (explanation) {
      setExplanation("");
      return;
    }

    const labels = extractSvgLabels(svg || parsed.svg);
    const fallback = labels.length
      ? `• This diagram covers: ${labels.slice(0, 6).join(", ")}.\n• Read the headline first, then each labelled part in order.`
      : `• This diagram summarises ${topicTitle || moduleTitle}.`;
    setExplaining(true);
    try {
      const { supabase } = await import("@/integrations/supabase/client");
      const { data, error: fnErr } = await withTimeout(supabase.functions.invoke("claude", {
        body: {
          systemPrompt: INFOGRAPHIC_EXPLAIN_SYSTEM_PROMPT,
          userMessage: buildInfographicExplainPrompt({ moduleTitle, topicTitle, labels, content: content || description }),
        },
      }), INFOGRAPHIC_TIMEOUT_MS, INFOGRAPHIC_TIMEOUT_MESSAGE);
      const text = !fnErr && !data?.error ? splitInfographicDescription(data?.text || "").text : "";
      // splitInfographicDescription collapses newlines; keep bullets on separate lines.
      setExplanation(text ? text.replace(/\s*•\s*/g, "\n• ").trim() : fallback);
    } catch {
      setExplanation(fallback);
    } finally {
      setExplaining(false);
    }
  }, [description, explanation, explaining, moduleTitle, topicTitle, content, svg, parsed.svg]);

  const updateZoomLevel = (nextZoom: number) => {
    setZoomLevel(Math.max(1, Math.min(2.4, Number(nextZoom.toFixed(2)))));
  };

  return (
    <div className="mb-6 overflow-hidden rounded-[26px] border border-white/10 bg-slate-900 text-white shadow-[0_24px_54px_rgba(15,23,42,0.26)] anim-scale-in" style={{ animationDelay: "0.16s" }}>
      <button
        onClick={handleToggle}
        className="flex w-full items-start gap-4 px-5 py-4 text-left transition-colors hover:bg-white/5"
        type="button"
      >
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-[18px] text-white shadow-inner shadow-white/10">
          AI
        </div>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="rounded-full bg-[#f59e0b]/18 px-2.5 py-1 text-[10px] font-[900] uppercase tracking-[0.18em] text-[#ffd27a]">
              Visual Aid
            </span>
            <span className="text-[10px] font-[800] uppercase tracking-[0.16em] text-slate-300/80">
              Premium infographic view
            </span>
          </div>
          <p className="text-[15px] font-[900] tracking-tight text-white">Module Infographic</p>
          <p className="mt-1 text-[12px] font-medium text-slate-300">
            {expanded ? "Collapse this visual panel" : "Open the module-level infographic and inspect it properly"}
          </p>
        </div>
        <div className="mt-1 shrink-0 rounded-full border border-white/10 bg-white/5 p-2 text-slate-200">
          {expanded ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
        </div>
      </button>
      {expanded && (
        <div className="border-t border-white/10 px-5 pb-5 pt-4" style={{ minHeight: 240, animation: "infographicExpandIn 280ms cubic-bezier(0.22, 1, 0.36, 1) both" }}>
          <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-[12px] font-[900] uppercase tracking-[0.18em] text-slate-300/75">Generated visual summary</p>
              <p className="mt-1 text-[13px] text-slate-300">Built from the module structure and meant to give the learner a fast mental model before the deeper content.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!standalone && (
                <button
                  onClick={() => generateSvg(true)}
                  disabled={loading}
                  className="inline-flex h-10 items-center gap-2 rounded-full border border-white/15 bg-white/10 px-4 text-[12px] font-[800] text-slate-100 transition-all hover:bg-white/15 disabled:opacity-60"
                  type="button"
                >
                  {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  Regenerate
                </button>
              )}
              <button
                onClick={explainImage}
                disabled={explaining}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-[#355fa8]/60 bg-[#123d78]/30 px-4 text-[12px] font-[800] text-[#cfe0ff] transition-all hover:bg-[#123d78]/45 disabled:opacity-60"
                type="button"
              >
                {explaining ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {explanation ? "Hide explanation" : "Explain the image"}
              </button>
              <button
                onClick={() => {
                  updateZoomLevel(1.45);
                  if (!svg && !loading) generateSvg();
                  setShowZoomed(true);
                }}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-white/15 bg-white px-4 text-[12px] font-[900] text-[#123d78] transition-all hover:bg-slate-100"
                type="button"
              >
                <ZoomIn className="h-3.5 w-3.5" /> Open focus view
              </button>
            </div>
          </div>

          {explanation && (
            <div className="mb-4 whitespace-pre-line rounded-[20px] border border-[#355fa8]/45 bg-[#123d78]/26 p-4 text-[12px] leading-relaxed text-slate-100"
              style={{ animation: "infographicExpandIn 260ms ease both" }}>
              {explanation}
            </div>
          )}

          {loading ? (
            <div className="flex h-[300px] items-center justify-center rounded-[24px] border border-white/10 bg-white/5">
              <Loader2 className="h-6 w-6 animate-spin text-[#8db8ff]" />
              <span className="ml-2 text-[13px] text-slate-300">Generating infographic...</span>
            </div>
          ) : svg ? (
            <div className="rounded-[26px] border border-white/10 bg-slate-50 p-4 text-slate-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.78)]">
              <div className="mb-3 flex items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-[900] uppercase tracking-[0.18em] text-[#4b6592]">{moduleTitle}</p>
                  <p className="text-[13px] font-semibold text-[#27446f]">Designed to be read as a compact visual brief</p>
                </div>
                <div className="rounded-full bg-white px-3 py-1 text-[11px] font-[800] text-[#355fa8] shadow-sm">
                  Click focus view for zoom controls
                </div>
              </div>
              <div className="overflow-hidden rounded-[18px] border border-[#d8deea] bg-white p-3 shadow-[0_18px_44px_rgba(15,23,42,0.08)]">
                <div
                  ref={inlineSvgRef}
                  className="mx-auto aspect-[3/2] w-full max-w-[860px] [&_svg]:block [&_svg]:h-full [&_svg]:w-full [&_svg]:max-h-full [&_svg]:max-w-full"
                  dangerouslySetInnerHTML={{ __html: svg }}
                />
              </div>
            </div>
          ) : error ? (
            <div className="flex h-[240px] flex-col items-center justify-center gap-2 rounded-[24px] border border-red-400/30 bg-red-500/10">
              <p className="text-[13px] text-red-200">Failed to generate infographic</p>
              {errorDetail && <p className="max-w-[80%] text-center text-[11px] text-red-200/80">{errorDetail}</p>}
              <button onClick={() => generateSvg(true)} className="text-[12px] font-semibold text-[#cfe0ff] hover:underline" type="button">
                Retry
              </button>
            </div>
          ) : (
            <p className="text-[13px] leading-relaxed text-slate-300">{description}</p>
          )}
        </div>
      )}

      {showZoomed && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[10002] flex items-center justify-center" onClick={() => setShowZoomed(false)}>
          <div className="absolute inset-0 bg-[#020617]/84 backdrop-blur-md" />
          <div className="relative flex h-[min(92vh,980px)] w-[min(1380px,96vw)] flex-col overflow-hidden rounded-[32px] border border-white/10 bg-[#e5edf7] p-5 shadow-[0_36px_120px_rgba(2,6,23,0.58)]"
            style={{ animation: "infographicZoomIn 240ms cubic-bezier(0.22, 1, 0.36, 1) both" }}
            onClick={(event) => event.stopPropagation()}>
            <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-[11px] font-[900] uppercase tracking-[0.18em] text-[#4b6592]">Focus View</p>
                <p className="text-[20px] font-[900] tracking-tight text-[#123d78]">{moduleTitle} infographic</p>
                <p className="text-[13px] text-[#4b6592]">This is the actual enlarge state. It now supports real zoom instead of just reopening the same cramped frame.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => updateZoomLevel(zoomLevel - 0.2)}
                  className="inline-flex h-10 items-center rounded-full border border-[#c5d3e6] bg-white px-4 text-[12px] font-[900] text-[#123d78] transition-all hover:bg-slate-50"
                  type="button"
                >
                  Zoom out
                </button>
                <button
                  onClick={() => updateZoomLevel(1.45)}
                  className="inline-flex h-10 items-center rounded-full border border-[#c5d3e6] bg-white px-4 text-[12px] font-[900] text-[#123d78] transition-all hover:bg-slate-50"
                  type="button"
                >
                  Reset
                </button>
                <button
                  onClick={() => updateZoomLevel(zoomLevel + 0.2)}
                  className="inline-flex h-10 items-center rounded-full border border-[#355fa8] bg-[#123d78] px-4 text-[12px] font-[900] text-white transition-all hover:bg-[#0f3567]"
                  type="button"
                >
                  Zoom in
                </button>
                <div className="rounded-full bg-white/85 px-4 py-2 text-[12px] font-[900] text-[#355fa8] shadow-sm">
                  {Math.round(zoomLevel * 100)}%
                </div>
                <button
                  onClick={() => setShowZoomed(false)}
                  className="inline-flex h-10 items-center rounded-full border border-[#c5d3e6] bg-white px-4 text-[12px] font-[900] text-[#123d78] transition-all hover:bg-slate-50"
                  type="button"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto rounded-[28px] border border-[#c6d2e3] bg-[#f3f7fb] p-5">
              {svg ? (
                <div className="mx-auto min-w-fit">
                  <div className="rounded-[26px] border border-[#d8deea] bg-white p-4 shadow-[0_30px_80px_rgba(15,23,42,0.12)]">
                    <div
                      ref={focusSvgRef}
                      className="aspect-[3/2] [&_svg]:block [&_svg]:h-full [&_svg]:w-full [&_svg]:max-h-full [&_svg]:max-w-none"
                      style={{ width: `${Math.round(900 * zoomLevel)}px` }}
                      dangerouslySetInnerHTML={{ __html: svg }}
                    />
                  </div>
                </div>
              ) : (
                <div className="flex min-h-[320px] items-center justify-center text-[13px] text-muted-foreground">
                  {loading ? "Generating infographic..." : "Infographic not available yet."}
                </div>
              )}
            </div>
          </div>
        </div>
      , document.body)}
    </div>
  );
};


export interface LearnerPreviewProps {
  standalone?: boolean;
  exportMedia?: LearnerExportMedia;
  onLearnerProgress?: (progress: { slide: number; total: number; score: number; answered: number; completed: boolean }) => void;
  courseTitle: string;
  companyLogo?: string | null;
  rawOutputs: RawAgentOutputs;
  onClose: () => void;
  insertedVideos?: InsertedVideo[];
  courseDuration?: string;
  learnerNotesEnabled?: boolean;
  /** Which side the narrator sits on: right, left, or switching every 3 or 4 slides. */
  narratorSide?: NarratorSide;
  narratorEvery?: NarratorEvery;
  resourcesPanelEnabled?: boolean;
  glossaryEnabled?: boolean;
  discussionEnabled?: boolean;
  assessmentIntensity?: AssessmentIntensity;
  avatarTrainerId?: string;
  flipStylePreference?: FlipStyle;
  slideLayout?: {
    maxLines: number;
    minFontSize: number;
    lineSpacing: number;
  };
  /** On-screen / body text language selected in the course parameters dialog. */
  textLanguage?: string;
  /** Narration/voice language selected in the course parameters dialog. */
  narratorLanguage?: string;
  infographicsEnabled?: boolean;
  onUpdateVisualTopic?: (moduleTitle: string, topicTitle: string, updates: Record<string, unknown>) => void;
  captionsEnabled?: boolean;
}

const PREVIEW_FLIP_STYLE_STORAGE_KEY = "contentforge.preview.flipStyle.default";
const PREVIEW_NOTES_STORAGE_KEY_PREFIX = "contentforge.preview.notes";

type SidebarPanel = "home" | "progress" | "objectives" | "notes" | "resources";
type UtilityPanel = "discussion" | "glossary" | "settings" | null;
type LearningToolPanel = "quiz" | "fact" | "takeaway" | "objectives" | null;

function isFlipStyle(value: string | null): value is FlipStyle {
  return value === "dramatic" || value === "subtle" || value === "bound";
}

function getCourseFlipStyleStorageKey(courseTitle: string): string {
  const normalizedTitle = courseTitle.toLowerCase().replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
  return `contentforge.preview.flipStyle.${normalizedTitle || "default"}`;
}

function getCourseNotesStorageKey(courseTitle: string): string {
  const normalizedTitle = courseTitle.toLowerCase().replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "");
  return `${PREVIEW_NOTES_STORAGE_KEY_PREFIX}.${normalizedTitle || "default"}`;
}

// Stable empty default: a fresh [] each render made the video-sync effect loop forever.
const NO_VIDEOS: InsertedVideo[] = [];

// Only one voice may play. Every open preview hears this event and silences itself, so a second
// mounted preview (or a re-open) can never narrate the same screen over the first.
const NARRATION_START_EVENT = "contentforge:narration-start";

export const LearnerPreview: React.FC<LearnerPreviewProps> = ({ courseTitle, companyLogo, rawOutputs, onClose, insertedVideos = NO_VIDEOS, courseDuration, learnerNotesEnabled = true, narratorSide = "right", narratorEvery = 4, resourcesPanelEnabled = true, glossaryEnabled = true, discussionEnabled = true, assessmentIntensity = "standard", avatarTrainerId, flipStylePreference, slideLayout, textLanguage, narratorLanguage, onUpdateVisualTopic, captionsEnabled = true, infographicsEnabled = true, standalone = false, exportMedia, onLearnerProgress }) => {
  // Prefer the explicit narrator language; fall back to text language; final fallback English.
  const effectiveNarratorLanguage = narratorLanguage || textLanguage || "English";
  const selectedTrainer = AVATAR_TRAINERS.find((trainer) => trainer.id === avatarTrainerId) || AVATAR_TRAINERS[0];
  const avatarEnv = getAvatarEnv();
  const trainerMedia = exportMedia?.trainerMedia || getTrainerMedia(selectedTrainer.id, avatarEnv);
  // A custom trainer (the signed-in user's own photo and voice). Loaded from the account in the app preview.
  const [customTrainerInfo, setCustomTrainerInfo] = useState<{ name: string; voiceId: string | null; photoUrl: string | null; voiceStatus: string; voiceError: string | null; animationMode: string; photoSprites: { slight: string; open: string; blink: string } | null } | null>(null);
  useEffect(() => {
    // In the package the custom trainer comes with the course data: no account, no network.
    if (standalone) {
      const packaged = exportMedia?.customTrainer;
      setCustomTrainerInfo(packaged ? { name: packaged.name, voiceId: packaged.voiceId, photoUrl: packaged.photoUrl, voiceStatus: packaged.voiceStatus, voiceError: packaged.voiceError, animationMode: packaged.photoSprites ? "photos" : "video", photoSprites: packaged.photoSprites ?? null } : null);
      return;
    }
    if (!isCustomTrainerId(avatarTrainerId)) { setCustomTrainerInfo(null); return; }
    let alive = true;
    getCustomTrainer(avatarTrainerId as string)
      .then(async (row) => {
        if (!alive) return;
        if (!row) { setCustomTrainerInfo(null); return; }
        const photoUrl = await signedPhotoUrl(row.photo_path);
        let photoSprites: { slight: string; open: string; blink: string } | null = null;
        if (row.animation_mode === "photos" && row.photo_set) {
          const [slight, open, blink] = await Promise.all([row.photo_set.eh, row.photo_set.ah, row.photo_set.blink].map((path) => signedPhotoUrl(path ?? null)));
          if (slight && open && blink) photoSprites = { slight, open, blink };
        }
        if (alive) setCustomTrainerInfo({ name: row.name, voiceId: row.voice_status === "ready" ? row.voice_id : null, photoUrl, voiceStatus: row.voice_status, voiceError: row.voice_error, animationMode: row.animation_mode ?? "video", photoSprites });
      })
      .catch(() => { if (alive) setCustomTrainerInfo(null); });
    return () => { alive = false; };
  }, [avatarTrainerId, standalone, exportMedia?.customTrainer]);
  const isCustomTrainer = Boolean(customTrainerInfo);
  // The custom trainer's own voice; the built-in trainers keep their voices.
  const trainerVoiceId = customTrainerInfo ? (customTrainerInfo.voiceId || "") : getTrainerVoiceId(selectedTrainer.id);
  const avatarVideoUrl = trainerMedia.videoUrl;
  const avatarPosterUrl = trainerMedia.posterUrl;
  const avatarImageUrl = customTrainerInfo?.photoUrl || trainerMedia.imageUrl;
  const trainerName = customTrainerInfo?.name || selectedTrainer.name;
  const trainerBadgeInitial = trainerName.charAt(0).toUpperCase();
  const hasAvatarVideoNarration = Boolean(avatarVideoUrl);
  const [localVideos, setLocalVideos] = useState<InsertedVideo[]>(insertedVideos);
  const [showPlacer, setShowPlacer] = useState(false);
  const [highlightEnabled, setHighlightEnabled] = useState(true);
  const [highlightPalette, setHighlightPalette] = useState<HighlightPalette>("yellow");
  const [flipStyle, setFlipStyle] = useState<FlipStyle>("dramatic");
  const [activeLearningTool, setActiveLearningTool] = useState<LearningToolPanel>(null);
  const [visualActionState, setVisualActionState] = useState<Record<string, { regenerating?: boolean; error?: string }>>({});
  const [activeSidebarPanel, setActiveSidebarPanel] = useState<SidebarPanel>("progress");
  // Shown in the middle of the screen when the learner tries to skip ahead.
  const [lockNotice, setLockNotice] = useState<string | null>(null);
  const [activeUtilityPanel, setActiveUtilityPanel] = useState<UtilityPanel>(null);
  const [learnerNotes, setLearnerNotes] = useState("");

  // Sync if parent changes
  useEffect(() => { setLocalVideos(insertedVideos); }, [insertedVideos]);

  const unassignedCount = localVideos.filter(v => !v.moduleTitle).length;
  const activeHighlightPalette = HIGHLIGHT_PALETTES[highlightPalette];
  const flipStyleStorageKey = useMemo(() => getCourseFlipStyleStorageKey(courseTitle), [courseTitle]);
  const notesStorageKey = useMemo(() => getCourseNotesStorageKey(courseTitle), [courseTitle]);
  const slideRules = {
    maxLines: slideLayout?.maxLines ?? 10,
    minFontSize: slideLayout?.minFontSize ?? 12.5,
    lineSpacing: slideLayout?.lineSpacing ?? 2,
  };

  useEffect(() => {
    if (flipStylePreference && isFlipStyle(flipStylePreference)) {
      setFlipStyle(flipStylePreference);
      return;
    }

    try {
      const savedCourseStyle = window.localStorage.getItem(flipStyleStorageKey);
      const savedDefaultStyle = window.localStorage.getItem(PREVIEW_FLIP_STYLE_STORAGE_KEY);
      if (isFlipStyle(savedCourseStyle)) {
        setFlipStyle(savedCourseStyle);
        return;
      }
      if (isFlipStyle(savedDefaultStyle)) {
        setFlipStyle(savedDefaultStyle);
      }
    } catch {
      // Ignore storage issues and keep the default flip style.
    }
  }, [flipStylePreference, flipStyleStorageKey]);

  useEffect(() => {
    try {
      window.localStorage.setItem(flipStyleStorageKey, flipStyle);
      window.localStorage.setItem(PREVIEW_FLIP_STYLE_STORAGE_KEY, flipStyle);
    } catch {
      // Ignore storage issues; preview selection can remain session-only.
    }
  }, [flipStyle, flipStyleStorageKey]);

  useEffect(() => {
    if (!learnerNotesEnabled) {
      setLearnerNotes("");
      return;
    }

    try {
      const savedNotes = window.localStorage.getItem(notesStorageKey);
      if (typeof savedNotes === "string") {
        setLearnerNotes(savedNotes);
      }
    } catch {
      // Ignore localStorage issues and keep notes in memory only.
    }
  }, [learnerNotesEnabled, notesStorageKey]);

  useEffect(() => {
    if (!learnerNotesEnabled) return;

    try {
      window.localStorage.setItem(notesStorageKey, learnerNotes);
    } catch {
      // Ignore localStorage issues and keep notes in memory only.
    }
  }, [learnerNotes, learnerNotesEnabled, notesStorageKey]);

  useEffect(() => {
    if (!learnerNotesEnabled && activeSidebarPanel === "notes") {
      setActiveSidebarPanel("progress");
    }
  }, [activeSidebarPanel, learnerNotesEnabled]);

  const { modules, slides } = React.useMemo(
    () => buildSlides(rawOutputs, localVideos, courseDuration, slideRules.maxLines, assessmentIntensity),
    [rawOutputs, localVideos, courseDuration, slideRules.maxLines, assessmentIntensity]
  );
  const [currentSlide, setCurrentSlide] = useState(0);
  // "[PAUSE 10s]" in the document: Next stays locked from the end of the screen's narration for that many seconds.
  const [pauseSlide, setPauseSlide] = useState(-1);
  const [pauseEndsAt, setPauseEndsAt] = useState(0);
  const [pauseNow, setPauseNow] = useState(() => Date.now());
  const slidesRef = useRef(slides);
  slidesRef.current = slides;
  const pauseFallbackRef = useRef<number | undefined>(undefined);
  const markNarrationDone = useCallback((index: number) => {
    if (pauseFallbackRef.current !== undefined) { window.clearTimeout(pauseFallbackRef.current); pauseFallbackRef.current = undefined; }
    const seconds = slidesRef.current[index]?.pauseSeconds ?? 0;
    if (!seconds) return;
    const now = Date.now();
    setPauseSlide(index);
    setPauseNow(now);
    setPauseEndsAt(now + seconds * 1000);
  }, []);
  const [visited, setVisited] = useState<Set<number>>(new Set());
  const [assessmentAnswers, setAssessmentAnswers] = useState<Record<number, { selected?: number; pairs?: Record<number, number>; texts?: string[]; submitted: boolean; revealed?: boolean }>>({});
  const [score, setScore] = useState({ correct: 0, total: 0 });
  const [startTime] = useState(Date.now());
  const [showCompletion, setShowCompletion] = useState(false);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [muted, setMuted] = useState(false);
  const [previewNarrationLanguage, setPreviewNarrationLanguage] = useState<string>("English");
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioLoading, setAudioLoading] = useState(false);
  // BUG FIX #4: Audio Playback Management
  const [audioPlayingSlideId, setAudioPlayingSlideId] = useState<number | null>(null);
  const audioRefMap = useRef<Record<number, HTMLAudioElement | null>>({});
  const [voiceActivityLevel, setVoiceActivityLevel] = useState(0);
  const [activeViseme, setActiveViseme] = useState<VisemeKey>("rest");
  // Mouth from the narration track (computed once per clip); null means the viseme (ElevenLabs timing) is used.
  const [activeMouth, setActiveMouth] = useState<MouthFrame | null>(null);
  // Keyed by the exact audio URL so personalizing or switching voices never reuses an older voice's mouth track.
  const mouthTracksByUrlRef = useRef<Record<string, string>>({});
  const mouthTrackPendingRef = useRef<Record<string, Promise<string | null>>>({});
  const [slideMotion, setSlideMotion] = useState<"forward" | "backward" | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const narrationOwnerRef = useRef(`narration-${Math.random().toString(36).slice(2)}`);

  useEffect(() => {
    const silenceIfOtherOwner = (event: Event) => {
      if ((event as CustomEvent<string>).detail === narrationOwnerRef.current) return;
      audioRef.current?.pause();
      if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
      setIsPlaying(false);
    };
    window.addEventListener(NARRATION_START_EVENT, silenceIfOtherOwner);
    return () => window.removeEventListener(NARRATION_START_EVENT, silenceIfOtherOwner);
  }, []);
  const audioUrlsRef = useRef<Record<number, string>>({});
  const audioTextRef = useRef<Record<number, string>>({});
  // The voice each generated clip was made with. A clip made with another trainer's voice is not reused.
  const audioVoiceRef = useRef<Record<number, string>>({});
  // Drop cached audio whose spoken text differs from the current narration (e.g. old question-only quiz audio).
  const getCachedAudio = (idx: number, text: string): string | undefined => {
    const url = audioUrlsRef.current[idx];
    if (!url) return undefined;
    const spoken = audioTextRef.current[idx];
    if (spoken !== text) { delete audioUrlsRef.current[idx]; return undefined; }
    const voice = audioVoiceRef.current[idx];
    if (voice !== undefined && voice !== trainerVoiceId) return undefined;
    return url;
  };
  // The mouth follows the clip's measured track; measure it once per clip, whichever path plays it.
  const ensureMouthTrack = useCallback((idx: number, url: string): Promise<string | null> => {
    if (!url) return Promise.resolve(null);
    const existing = mouthTracksByUrlRef.current[url];
    if (existing) return Promise.resolve(existing);
    const inflight = mouthTrackPendingRef.current[url];
    if (inflight) return inflight;
    const task = mouthTrackForAudioUrl(url)
      .then((track) => {
        if (track) {
          mouthTracksByUrlRef.current[url] = track;
          if (audioUrlsRef.current[idx] === url) {
            const prev = learnerExportMedia.get(courseTitle);
            learnerExportMedia.set(courseTitle, {
              ...prev,
              mouthTracksBySlide: { ...prev?.mouthTracksBySlide, [idx]: track },
            });
          }
        }
        return track;
      })
      .catch(() => null)
      .finally(() => {
        delete mouthTrackPendingRef.current[url];
      });
    mouthTrackPendingRef.current[url] = task;
    return task;
  }, [courseTitle]);
  const translatedNarrationRef = useRef<Record<string, string>>({});
  const [moduleIntroImages, setModuleIntroImages] = useState<Record<number, string>>(exportMedia?.introImages || learnerExportMedia.get(courseTitle)?.introImages || {});
  const moduleIntroPending = useRef<Set<number>>(new Set());
  const [moduleIntroErrors, setModuleIntroErrors] = useState<Record<number, string>>({});
  const [introRetry, setIntroRetry] = useState(0);
  const visemeTimelinesRef = useRef<Record<number, VisemeCue[]>>({});
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  // An audio element can only ever get one source node, so reuse it across pause/replay.
  const mediaSourceByAudioRef = useRef(new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>());
  const lipSyncFrameRef = useRef<number>(0);
  const analyserDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const visemeIndexRef = useRef(0);
  const previewRootRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const slide = slides[currentSlide];
  const narratorOnLeft = narratorSideForSlide(currentSlide, slides.length, narratorSide, narratorEvery) === "left";
  const introImage = slide ? moduleIntroImages[slide.moduleIndex] || resolveIntroImage(slides, slide.moduleIndex) : undefined;
  useEffect(() => {
    if (standalone || !slide || slide.type !== "title" || introImage) return;
    const mi = slide.moduleIndex;
    if (moduleIntroPending.current.has(mi)) return;
    moduleIntroPending.current.add(mi);
    setModuleIntroErrors(prev => { const next = { ...prev }; delete next[mi]; return next; });
    generateIntroImage(slide.moduleTitle, courseTitle).then(image => {
      setModuleIntroImages(prev => ({ ...prev, [mi]: image }));
      const cached = learnerExportMedia.get(courseTitle);
      learnerExportMedia.set(courseTitle, { ...cached, introImages: { ...cached?.introImages, [mi]: image } });
    }).catch((error: unknown) => {
      setModuleIntroErrors(prev => ({ ...prev, [mi]: error instanceof Error ? error.message : "Image generation failed." }));
    }).finally(() => { moduleIntroPending.current.delete(mi); });
  }, [standalone, slide, introImage, courseTitle, introRetry]);
  const totalSlides = slides.length;
  // courseDuration may arrive as "3min", "15min", "3 min", or "3" — normalize once.
  const courseDurationMinutes = (() => {
    const raw = String(courseDuration ?? "15");
    const match: RegExpMatchArray | null = raw.match(/\d+/);
    return match ? `${match[0]} mins` : `${raw} mins`;
  })();
  const progress = ((currentSlide + 1) / totalSlides) * 100;
  const slideAnimationName = slideMotion
    ? flipStyle === "subtle"
      ? slideMotion === "forward"
        ? "sheetFlipSubtleForward"
        : "sheetFlipSubtleBackward"
      : flipStyle === "bound"
        ? slideMotion === "forward"
          ? "sheetFlipBoundForward"
          : "sheetFlipBoundBackward"
        : slideMotion === "forward"
          ? "sheetFlipForward"
          : "sheetFlipBackward"
    : undefined;
  const showBinding = flipStyle === "bound";
  const showStageGlow = Boolean(slideMotion) && flipStyle !== "subtle";
  const slideAnimationDuration = flipStyle === "dramatic" ? 950 : flipStyle === "bound" ? 620 : 450;

  // Get narration sections
  const voiceParsed = tryParseJSON(rawOutputs.voice);
  const narrationSections = voiceParsed?.sections || [];

  // Word highlight state
  const [highlightWordIdx, setHighlightWordIdx] = useState(-1);
  const animFrameRef = useRef<number>(0);

  const stopLipSync = useCallback(() => {
    if (lipSyncFrameRef.current) {
      cancelAnimationFrame(lipSyncFrameRef.current);
      lipSyncFrameRef.current = 0;
    }

    // Only remove the analyser tap: disconnecting the source entirely would silence the audio element.
    if (mediaSourceRef.current && analyserRef.current) {
      try {
        mediaSourceRef.current.disconnect(analyserRef.current);
      } catch {
        // Ignore disconnect teardown errors.
      }
    }
    mediaSourceRef.current = null;

    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {
        // Ignore disconnect teardown errors.
      }
      analyserRef.current = null;
    }

    analyserDataRef.current = null;
    setVoiceActivityLevel(0);
    setActiveViseme("rest");
    visemeIndexRef.current = 0;
  }, []);

  useEffect(() => {
    Object.values(audioUrlsRef.current).forEach((url) => URL.revokeObjectURL(url));
    audioUrlsRef.current = { ...exportMedia?.audioBySlide };
    audioTextRef.current = { ...exportMedia?.audioTextBySlide };
    audioVoiceRef.current = { ...exportMedia?.audioVoiceBySlide };
    mouthTracksByUrlRef.current = {};
    mouthTrackPendingRef.current = {};
    if (exportMedia?.audioBySlide && exportMedia?.mouthTracksBySlide) {
      for (const [slideKey, track] of Object.entries(exportMedia.mouthTracksBySlide)) {
        const url = exportMedia.audioBySlide[Number(slideKey)];
        if (url && track) mouthTracksByUrlRef.current[url] = track;
      }
    }
    visemeTimelinesRef.current = {};

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }

    setIsPlaying(false);
    stopLipSync();
  }, [trainerVoiceId, rawOutputs.writer, rawOutputs.voice, stopLipSync]);

  // Drives the mouth from audio.currentTime and the narration's viseme timing in its own
  // frame loop. Used whenever audio analysis is unavailable (blocked AudioContext, LMS sandbox),
  // so the mouth keeps moving and closes at pauses instead of freezing open.
  const runTimelineLipSync = useCallback((audio: HTMLAudioElement, visemeTimeline: VisemeCue[]) => {
    const fallbackCycle: VisemeKey[] = ["aa", "oh", "ee", "rest", "ih", "aa", "mbp", "oh"];
    const tick = () => {
      if (audio.paused || audio.ended) {
        setVoiceActivityLevel(0);
        setActiveViseme("rest");
        lipSyncFrameRef.current = 0;
        return;
      }
      const nowMs = audio.currentTime * 1000;
      setVoiceActivityLevel(0.35);
      if (visemeTimeline.length > 0) {
        const cue = visemeTimeline.find((c) => nowMs >= c.startMs && nowMs < c.endMs);
        setActiveViseme(cue ? cue.viseme : "rest");
      } else {
        setActiveViseme(fallbackCycle[Math.floor(nowMs / 160) % fallbackCycle.length]);
      }
      lipSyncFrameRef.current = requestAnimationFrame(tick);
    };
    lipSyncFrameRef.current = requestAnimationFrame(tick);
  }, []);

  const startLipSync = useCallback(async (audio: HTMLAudioElement, visemeTimeline: VisemeCue[] = []) => {
    stopLipSync();
    visemeIndexRef.current = 0;

    try {
      const AudioContextCtor = window.AudioContext
        || (window as Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

      if (!AudioContextCtor) {
        runTimelineLipSync(audio, visemeTimeline);
        return;
      }

      const audioContext = audioContextRef.current || new AudioContextCtor();
      audioContextRef.current = audioContext;

      if (audioContext.state === "suspended") {
        await audioContext.resume();
      }

      // The element's source always feeds the speakers; the analyser just taps it for mouth movement.
      let mediaSource = mediaSourceByAudioRef.current.get(audio);
      if (!mediaSource) {
        mediaSource = audioContext.createMediaElementSource(audio);
        mediaSource.connect(audioContext.destination);
        mediaSourceByAudioRef.current.set(audio, mediaSource);
      }

      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.82;
      mediaSource.connect(analyser);

      analyserRef.current = analyser;
      mediaSourceRef.current = mediaSource;
      analyserDataRef.current = new Uint8Array(analyser.frequencyBinCount);

      let smoothedLevel = 0;

      const tick = () => {
        if (audio.paused || audio.ended || !analyserRef.current || !analyserDataRef.current) {
          setVoiceActivityLevel(0);
          setActiveViseme("rest");
          lipSyncFrameRef.current = 0;
          return;
        }

        analyserRef.current.getByteTimeDomainData(analyserDataRef.current);

        let squareSum = 0;
        for (let index = 0; index < analyserDataRef.current.length; index += 1) {
          const centered = (analyserDataRef.current[index] - 128) / 128;
          squareSum += centered * centered;
        }

        const rms = Math.sqrt(squareSum / Math.max(1, analyserDataRef.current.length));
        const normalized = Math.max(0, Math.min(1, (rms - 0.012) / 0.11));
        smoothedLevel = smoothedLevel * 0.62 + normalized * 0.38;
        setVoiceActivityLevel(smoothedLevel);

        if (visemeTimeline.length > 0) {
          const nowMs = audio.currentTime * 1000;
          let timelineIndex = visemeIndexRef.current;

          while (timelineIndex < visemeTimeline.length - 1 && nowMs >= visemeTimeline[timelineIndex].endMs) {
            timelineIndex += 1;
          }

          while (timelineIndex > 0 && nowMs < visemeTimeline[timelineIndex].startMs) {
            timelineIndex -= 1;
          }

          visemeIndexRef.current = timelineIndex;
          const cue = visemeTimeline[timelineIndex];
          setActiveViseme(nowMs >= cue.startMs && nowMs <= cue.endMs ? cue.viseme : "rest");
        } else {
          setActiveViseme(smoothedLevel > 0.18 ? "aa" : "rest");
        }

        lipSyncFrameRef.current = requestAnimationFrame(tick);
      };

      lipSyncFrameRef.current = requestAnimationFrame(tick);
    } catch {
      runTimelineLipSync(audio, visemeTimeline);
    }
  }, [stopLipSync, runTimelineLipSync]);

  // Narration text for current slide - with fallback to slide content
  // Narration = exactly the on-screen lines (shared with the downloaded course).
  const getNarrationForSlide = useCallback((slideIdx: number) => buildSlideNarration(slides[slideIdx], slideRules.maxLines), [slides, slideRules.maxLines]);
  // Talking-photo clips for a custom trainer. The saved clips are looked up once per course; nothing is generated here.
  const [talkingClips, setTalkingClips] = useState<Record<string, TalkingClip>>(() => (exportMedia?.talkingClips ?? {}) as unknown as Record<string, TalkingClip>);
  const narrationsForCourse = useMemo(() => slides.map((_, i) => getNarrationForSlide(i)), [slides, getNarrationForSlide]);
  const narrationKey = narrationsForCourse.join("\u0001");
  useEffect(() => {
    if (!isCustomTrainer || !avatarTrainerId || standalone) return;
    const texts = narrationsForCourse.filter((text) => text.trim());
    if (texts.length === 0) return;
    let alive = true;
    lookupTalkingClips(avatarTrainerId, texts)
      .then((clips) => { if (alive) setTalkingClips((prev) => ({ ...prev, ...clips })); })
      .catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCustomTrainer, avatarTrainerId, standalone, narrationKey]);
  const currentClip = isCustomTrainer ? talkingClips[getNarrationForSlide(currentSlide)] : undefined;
  // The saved video for this screen when one is ready; otherwise the still photo (see AvatarNarrator stillPhoto).
  const currentTalkingUrl = currentClip?.status === "ready" && currentClip.video_url ? currentClip.video_url : undefined;

  // Split narration into sentences for highlighting
  const narrationSentences = useMemo(() => {
    const text = getNarrationForSlide(currentSlide);
    if (!text) return [];
    // Split by sentence-ending punctuation, keeping the punctuation
    return text.match(/[^.!?]+[.!?]+/g)?.map(s => s.trim()).filter(Boolean) || [text];
  }, [currentSlide, getNarrationForSlide]);

  // Also keep words for progress calculation
  const narrationWords = useMemo(() => {
    const text = getNarrationForSlide(currentSlide);
    return text ? text.split(/\s+/).filter(Boolean) : [];
  }, [currentSlide, getNarrationForSlide]);

  // Track current sentence index (not word)
  const [highlightSentenceIdx, setHighlightSentenceIdx] = useState(-1);

  // Teaching diagrams appear when the trainer reaches the sentence that mentions them, and stay on for that screen.
  const [revealedDiagramSlides, setRevealedDiagramSlides] = useState<Record<number, true>>({});
  // A carried-forward diagram is already known to the learner, so it shows from the start of the screen.
  const diagramRevealIndex = slide?.diagram && !slide.diagramImmediate ? findDiagramRevealIndex(narrationSentences, slide.diagram) : -1;
  const diagramRevealed = Boolean(slide?.diagram) && (
    Boolean(revealedDiagramSlides[currentSlide]) ||
    isDiagramRevealed({ revealIndex: diagramRevealIndex, highlightIndex: highlightSentenceIdx, narrationOff: muted || narrationSentences.length === 0 })
  );
  useEffect(() => {
    if (diagramRevealed && !revealedDiagramSlides[currentSlide]) {
      setRevealedDiagramSlides((prev) => ({ ...prev, [currentSlide]: true }));
    }
  }, [diagramRevealed, currentSlide, revealedDiagramSlides]);

  const submittedAssessments = useMemo(
    () => new Set(Object.entries(assessmentAnswers).filter(([, a]) => a?.submitted).map(([k]) => Number(k))),
    [assessmentAnswers],
  );
  // One progression rule for every control: no skipping ahead past unseen screens
  // or unanswered knowledge checks.
  const furthestReachable = useMemo(
    () => getFurthestReachableSlide(slides, visited, currentSlide, submittedAssessments),
    [slides, visited, currentSlide, submittedAssessments],
  );
  const completionBlockers = useMemo(
    () => getCompletionBlockers(slides, visited, currentSlide, submittedAssessments),
    [slides, visited, currentSlide, submittedAssessments],
  );
  const canCompleteCourse = completionBlockers.unseen.length === 0 && completionBlockers.unanswered.length === 0;

  const navigateToSlide = useCallback((targetSlide: number) => {
    if (targetSlide === currentSlide || targetSlide < 0 || targetSlide >= totalSlides) return;
    if (targetSlide > furthestReachable) {
      setLockNotice(slides[furthestReachable]?.type === "assessment" && !submittedAssessments.has(furthestReachable)
        ? "Answer the knowledge check before moving ahead."
        : "Please go through the screens in order to unlock this one.");
      return;
    }
    setSlideMotion(targetSlide > currentSlide ? "forward" : "backward");
    setCurrentSlide(targetSlide);
  }, [currentSlide, totalSlides, furthestReachable, slides, submittedAssessments]);

  // The slide the learner is on right now. Voice requests that finish after the learner
  // has moved on must never play over a different screen.
  const activeSlideRef = useRef(currentSlide);

  // Stop audio on slide change (BUG FIX #4: Stop ALL audio)
  useEffect(() => {
    activeSlideRef.current = currentSlide;
    setAudioLoading(false);
    // Stop primary audio
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
      setIsPlaying(false);
    }
    // Stop all audio in map
    Object.values(audioRefMap.current).forEach(audioElement => {
      if (audioElement) {
        audioElement.pause();
        audioElement.currentTime = 0;
      }
    });
    setAudioPlayingSlideId(null);
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    setHighlightWordIdx(-1);
    setHighlightSentenceIdx(-1);
    if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    stopLipSync();
  }, [currentSlide, stopLipSync]);

  useEffect(() => {
    if (!slideMotion) return;
    // Keep the motion flag for the full animation, otherwise longer flips are cut off mid-turn.
    const timeoutId = window.setTimeout(() => setSlideMotion(null), slideAnimationDuration + 60);
    return () => window.clearTimeout(timeoutId);
  }, [currentSlide, slideMotion, slideAnimationDuration]);

  // Animate sentence highlight while playing
  const startWordHighlight = useCallback((audio: HTMLAudioElement) => {
    const totalSentences = narrationSentences.length;
    const totalWords = narrationWords.length;
    if (!totalSentences || !totalWords) return;

    // Weight sentences by character length (spoken time tracks characters better than
    // word count) and trail the audio slightly so the highlight never races ahead.
    const sentenceCharCounts = narrationSentences.map(s => Math.max(1, s.length));
    const totalChars = sentenceCharCounts.reduce((a, b) => a + b, 0);
    const cumulativeChars: number[] = [];
    sentenceCharCounts.reduce((acc, count, i) => {
      cumulativeChars[i] = acc + count;
      return acc + count;
    }, 0);
    const LAG_SECONDS = 0.35;

    const tick = () => {
      if (audio.paused || audio.ended) return;
      const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
      if (!duration) { animFrameRef.current = requestAnimationFrame(tick); return; }
      const adjustedTime = Math.max(0, audio.currentTime - LAG_SECONDS);
      const progress = Math.min(1, adjustedTime / duration);
      const charPos = progress * totalChars;
      let sentIdx = 0;
      for (let i = 0; i < cumulativeChars.length; i++) {
        if (charPos < cumulativeChars[i]) { sentIdx = i; break; }
        sentIdx = i;
      }
      const wordIdx = Math.floor(progress * totalWords);
      setHighlightWordIdx(wordIdx);
      setHighlightSentenceIdx(sentIdx);
      animFrameRef.current = requestAnimationFrame(tick);
    };
    animFrameRef.current = requestAnimationFrame(tick);
  }, [narrationSentences, narrationWords]);

  // Helper to wire up audio events
  // The packaged player reports progress to the LMS: the screen reached, and completion on the last screen.
  useEffect(() => {
    if (!standalone) return;
    const total = slides.length;
    window.dispatchEvent(new CustomEvent("contentforge:progress", {
      detail: { slide: currentSlide, total, score: 0, answered: 0, completed: total > 0 && currentSlide >= total - 1 },
    }));
  }, [standalone, currentSlide, slides.length]);

  // While narration plays, read the track at the audio's current time. No AudioContext is needed.
  useEffect(() => {
    if (!isPlaying) { setActiveMouth(null); return; }
    let frameId = 0;
    let smoothed: MouthFrame = { open: 0, spread: 0.5, flag: 2 };
    const tick = () => {
      const a = audioRef.current;
      const activeUrl = audioUrlsRef.current[currentSlide];
      const track = activeUrl ? mouthTracksByUrlRef.current[activeUrl] : undefined;
      if (a && track && !a.paused) {
        // the team's timing: look 0.06 s ahead, then smooth once per frame
        smoothed = stepMouth(smoothed, mouthFrameAt(track, a.currentTime + 0.06));
        setActiveMouth(smoothed);
      } else {
        smoothed = { open: 0, spread: 0.5, flag: 2 };
        setActiveMouth(null);
      }
      frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [isPlaying, currentSlide]);

  const wireAudio = useCallback((audio: HTMLAudioElement) => {
    audio.muted = muted;
    // Only one voice at a time: tell every open preview to stop, then silence anything still playing here.
    window.dispatchEvent(new CustomEvent(NARRATION_START_EVENT, { detail: narrationOwnerRef.current }));
    if (audioRef.current && audioRef.current !== audio) audioRef.current.pause();
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    audioRef.current = audio;
    audio.onplay = () => {
      setIsPlaying(true);
      visemeIndexRef.current = 0;
      startWordHighlight(audio);
      const activeUrl = audioUrlsRef.current[currentSlide];
      // When the measured mouth track is ready for this exact clip, drive the mouth from it alone.
      if (!activeUrl || !mouthTracksByUrlRef.current[activeUrl]) {
        void startLipSync(audio, visemeTimelinesRef.current[currentSlide] || []);
      }
    };
    audio.onended = () => {
      setIsPlaying(false);
      setHighlightWordIdx(-1);
      setHighlightSentenceIdx(-1);
      stopLipSync();
      markNarrationDone(activeSlideRef.current);
    };
    audio.onpause = () => {
      setIsPlaying(false);
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      stopLipSync();
    };
  }, [currentSlide, muted, startLipSync, startWordHighlight, stopLipSync, markNarrationDone]);

  // Browser speech fallback: keeps narration + sentence highlight working when the TTS service fails
  const speechUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const playSpeechFallback = useCallback((text: string, language: string = "English") => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return false;
    // Browsers silently cut off a single long utterance after ~15 seconds, so speak
    // one sentence per utterance; the whole screen's narration is always read to the end.
    const chunks = text.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g)?.map(s => s.trim()).filter(Boolean) || [text];
    const langCodes: Record<string, string> = { Hindi: "hi-IN", Telugu: "te-IN", Tamil: "ta-IN", Kannada: "kn-IN", Malayalam: "ml-IN", Bengali: "bn-IN", Marathi: "mr-IN", Gujarati: "gu-IN", Punjabi: "pa-IN", Urdu: "ur-PK", Spanish: "es-ES", French: "fr-FR", German: "de-DE", Italian: "it-IT", Portuguese: "pt-PT", Arabic: "ar-SA", Chinese: "zh-CN", Japanese: "ja-JP", Korean: "ko-KR", Russian: "ru-RU" };
    window.speechSynthesis.cancel();
    // One voice per screen: a recorded clip must not keep talking under the browser voice.
    audioRef.current?.pause();
    window.dispatchEvent(new CustomEvent(NARRATION_START_EVENT, { detail: narrationOwnerRef.current }));
    const startSlide = activeSlideRef.current;
    chunks.forEach((chunk, i) => {
      const utterance = new SpeechSynthesisUtterance(chunk);
      if (langCodes[language]) utterance.lang = langCodes[language];
      utterance.onstart = () => {
        if (activeSlideRef.current !== startSlide) { window.speechSynthesis.cancel(); return; }
        setIsPlaying(true);
        setHighlightSentenceIdx(Math.min(i, Math.max(0, narrationSentences.length - 1)));
      };
      utterance.onend = () => { if (i === chunks.length - 1) { setIsPlaying(false); setHighlightSentenceIdx(-1); setHighlightWordIdx(-1); markNarrationDone(startSlide); } };
      utterance.onerror = () => { setIsPlaying(false); setHighlightSentenceIdx(-1); };
      speechUtteranceRef.current = utterance;
      window.speechSynthesis.speak(utterance);
    });
    return true;
  }, [narrationSentences, markNarrationDone]);

  // Fetch and play TTS on demand (user gesture)
  const narrationRequestSlideRef = useRef<number | null>(null);
  const playNarration = useCallback(async () => {
    const narrationText = getNarrationForSlide(currentSlide);
    if (!narrationText) return;
    if (isCustomTrainer && !trainerVoiceId) {
      const reason = customTrainerInfo?.voiceError ? ` Reason: ${customTrainerInfo.voiceError}` : "";
      toast.error(`${customTrainerInfo?.name || "This trainer"}'s voice was not created (${customTrainerInfo?.voiceStatus || "not ready"}).${reason} Open Course Setup and choose Retry voice.`);
      return;
    }
    // A voice request for this screen is already on its way (auto-play, unmute, Explain, or a
    // double-mounted effect); a second request would read the same screen twice.
    if (narrationRequestSlideRef.current === currentSlide) return;

    // If we already have audio for this slide, just play it
    const cachedUrl = getCachedAudio(currentSlide, narrationText);
    if (cachedUrl) {
      const slideAtStart = currentSlide;
      await Promise.race([ensureMouthTrack(slideAtStart, cachedUrl), new Promise((r) => setTimeout(r, 1200))]);
      if (activeSlideRef.current !== slideAtStart) return;
      const audio = new Audio(cachedUrl);
      wireAudio(audio);
      await audio.play().catch(() => {});
      return;
    }

    if (standalone) {
      // Offline package: no voice service. Use the browser's built-in voice.
      if (!playSpeechFallback(narrationText, narratorLanguage || "English")) {
        toast.error("Narration is not available in this browser.");
      }
      return;
    }

    // Use generateNarrationAudio which routes based on language (Telugu → Google Cloud TTS, English → ElevenLabs, etc.)
    // The voice request is slow; remember which screen asked so a late reply never plays on another screen.
    const requestSlide = currentSlide;
    const isStale = () => activeSlideRef.current !== requestSlide;
    narrationRequestSlideRef.current = requestSlide;
    setAudioLoading(true);
    let textToNarrate = narrationText.slice(0, 2500);
    const targetLanguage = narratorLanguage || "English";
    try {
      // Translate the narration first when a non-English language is selected,
      // otherwise the TTS voice reads English text with an accent.
      if (targetLanguage !== "English") {
        const cacheKey = `${targetLanguage}:${narrationText}`;
        const cachedTranslation = translatedNarrationRef.current[cacheKey];
        if (cachedTranslation) {
          textToNarrate = cachedTranslation;
        } else {
          try {
            const { supabase } = await import("@/integrations/supabase/client");
            const { data: translationData, error: translationError } = await supabase.functions.invoke("translate-text", {
              body: { text: textToNarrate, targetLanguage },
            });
            if (!translationError && translationData?.translatedText) {
              textToNarrate = translationData.translatedText;
              translatedNarrationRef.current[cacheKey] = textToNarrate;
            } else {
              console.error("Translation failed:", translationError || translationData?.error);
            }
          } catch (translationErr) {
            console.error("Translation request failed, narrating original text:", translationErr);
          }
        }
      }
      if (isStale()) return;
      const result = await generateNarrationAudio(
        textToNarrate,
        trainerVoiceId,
        narratorLanguage
      );

      if (!result.success || !result.audioDataUrl) {
        const errorMsg = result.error || "Failed to generate audio";
        console.error("TTS error:", errorMsg);
        if (isStale()) return;
        if (playSpeechFallback(textToNarrate, targetLanguage)) return;
        toast.error("Failed to generate narration audio");
        return;
      }

      const url = result.audioDataUrl;
      audioUrlsRef.current[requestSlide] = url;
      audioTextRef.current[requestSlide] = narrationText;
      audioVoiceRef.current[requestSlide] = trainerVoiceId;
      visemeTimelinesRef.current[requestSlide] = buildVisemeTimeline(result.alignment);
      await Promise.race([ensureMouthTrack(requestSlide, url), new Promise((r) => setTimeout(r, 1200))]);
      const trackForSlide = mouthTracksByUrlRef.current[url];
      const prevExport = learnerExportMedia.get(courseTitle);
      learnerExportMedia.set(courseTitle, {
        ...prevExport,
        audioBySlide: { ...audioUrlsRef.current },
        audioTextBySlide: { ...audioTextRef.current },
        audioVoiceBySlide: { ...audioVoiceRef.current },
        mouthTracksBySlide: trackForSlide ? { ...prevExport?.mouthTracksBySlide, [requestSlide]: trackForSlide } : prevExport?.mouthTracksBySlide,
      });
      // Learner already moved on: keep the clip for when they come back, but don't play it here.
      if (isStale()) return;
      const audio = new Audio(url);
      wireAudio(audio);
      await audio.play().catch((err) => {
        console.error("Audio playback failed:", err);
      });

      // Log TTS usage
      try {
        const textLength = narrationText.slice(0, 2500).length;
        const providerName = ["Hindi", "Tamil", "Telugu", "Kannada", "Malayalam", "Bengali", "Marathi", "Gujarati", "Punjabi", "Urdu"].includes(narratorLanguage)
          ? "Google Cloud TTS"
          : "ElevenLabs";
        const costInr = (textLength * 0.0003) / 1000 * 10; // Rough estimate
        await logApiUsage(
          providerName,
          textLength,
          costInr,
          `Text-to-speech narration (${narratorLanguage})`,
          undefined
        ).catch(() => {});
      } catch (e) {
        // Silently fail
      }
    } catch (err) {
      console.error("TTS fetch failed:", err);
      if (isStale()) return;
      if (playSpeechFallback(textToNarrate, targetLanguage)) return;
      toast.error("Failed to generate narration audio");
    } finally {
      if (narrationRequestSlideRef.current === requestSlide) narrationRequestSlideRef.current = null;
      // A late reply from an earlier screen must not clear the current screen's loading state.
      if (!isStale()) setAudioLoading(false);
    }
  }, [currentSlide, getNarrationForSlide, trainerVoiceId, wireAudio, narratorLanguage, standalone, courseTitle, playSpeechFallback, ensureMouthTrack]);

  // Auto-play narration when slide changes
  useEffect(() => {
    if (hasAvatarVideoNarration || muted) return;
    const narration = getNarrationForSlide(currentSlide);
    if (!narration) return;
    // If audio already cached for this slide, play it
    // playNarration handles cached clips too (ensuring the mouth track is ready before play).
    void playNarration();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSlide]);

  // Mute/unmute live
  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.muted = muted;
    }
    if (muted && typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
  }, [muted]);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === previewRootRef.current);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => () => {
    stopLipSync();
    if (audioContextRef.current && audioContextRef.current.state !== "closed") {
      void audioContextRef.current.close();
    }
  }, [stopLipSync]);

  // Mark visited
  useEffect(() => {
    onLearnerProgress?.({ slide: currentSlide, total: totalSlides, score: score.correct, answered: score.total, completed: showCompletion });
    if (standalone) window.dispatchEvent(new CustomEvent("contentforge:progress", { detail: { slide: currentSlide, total: totalSlides, score: score.correct, answered: score.total, completed: showCompletion } }));
  }, [currentSlide, totalSlides, score.correct, score.total, showCompletion, standalone, onLearnerProgress]);

  useEffect(() => {
    setVisited(prev => new Set(prev).add(currentSlide));
    // Note: the completion screen is NOT auto-shown here. The final
    // "Module Complete" slide stays visible until the learner clicks
    // "Complete Course" — auto-opening it hid the slide within seconds.
  }, [currentSlide]);

  // Keyboard nav
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // BUG FIX #4: Stop audio on keyboard navigation
      const stopAllAudio = () => {
        Object.values(audioRefMap.current).forEach(audio => {
          if (audio) { audio.pause(); audio.currentTime = 0; }
        });
      };
      if (e.key === "ArrowRight" || e.key === " ") { stopAllAudio(); goNext(); }
      if (e.key === "ArrowLeft") { stopAllAudio(); goPrev(); }
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [currentSlide]);

  const isAssessmentLocked = useCallback((idx: number) => {
    const s = slides[idx];
    if (!s || s.type !== "assessment") return false;
    const ans = assessmentAnswers[idx];
    return !ans?.submitted;
  }, [slides, assessmentAnswers]);

  const pauseSeconds = slides[currentSlide]?.pauseSeconds ?? 0;
  const pauseLocked = pauseSeconds > 0 && !(pauseSlide === currentSlide && pauseNow >= pauseEndsAt);
  const pauseLockedRef = useRef(false);
  pauseLockedRef.current = pauseLocked;

  // While the pause runs, the countdown updates four times a second.
  useEffect(() => {
    if (!pauseLocked) return;
    const id = window.setInterval(() => setPauseNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [pauseLocked]);

  // If the narration never reports its end (no audio, or the voice fails), the pause still starts after the estimated reading time.
  useEffect(() => {
    const slide = slides[currentSlide];
    if (!slide?.pauseSeconds) return;
    const words = buildSlideNarration(slide).split(/\s+/).filter(Boolean).length;
    const waitMs = Math.ceil((words / 150) * 60000) + 15000;
    pauseFallbackRef.current = window.setTimeout(() => markNarrationDone(currentSlide), waitMs);
    return () => {
      if (pauseFallbackRef.current !== undefined) { window.clearTimeout(pauseFallbackRef.current); pauseFallbackRef.current = undefined; }
    };
  }, [currentSlide, slides, markNarrationDone]);

  const goNext = useCallback(() => {
    if (isAssessmentLocked(currentSlide)) return;
    if (pauseLockedRef.current) return;
    if (currentSlide < totalSlides - 1) {
      navigateToSlide(currentSlide + 1);
    }
  }, [currentSlide, totalSlides, navigateToSlide, isAssessmentLocked]);

  const goPrev = useCallback(() => {
    if (currentSlide > 0) {
      navigateToSlide(currentSlide - 1);
    }
  }, [currentSlide, navigateToSlide]);

  const currentModuleSlides = slides
    .map((s, i) => ({ ...s, idx: i }))
    .filter(s => s.moduleIndex === slide.moduleIndex);

  const toc = modules.map((mod, mi) => ({
    title: mod.title,
    moduleIndex: mi,
    slides: slides.map((s, i) => ({ ...s, idx: i })).filter(s => s.moduleIndex === mi),
  }));

  const currentModule = modules[slide.moduleIndex] || modules[0];
  const currentModuleTopics = Array.from(new Set(
    currentModuleSlides
      .filter((moduleSlide) => moduleSlide.type === "content" && moduleSlide.topicTitle)
      .map((moduleSlide) => moduleSlide.topicTitle as string)
  ));
  const currentModuleCompletion = currentModuleSlides.length > 0
    ? Math.round((currentModuleSlides.filter((moduleSlide) => visited.has(moduleSlide.idx)).length / currentModuleSlides.length) * 100)
    : 0;
  const currentModuleAssessmentSlide = currentModuleSlides.find((moduleSlide) => moduleSlide.type === "assessment" && moduleSlide.question);
  const currentModuleTitleSlide = currentModuleSlides.find((moduleSlide) => moduleSlide.type === "title");
  const currentModuleSummarySlide = currentModuleSlides.find((moduleSlide) => moduleSlide.type === "summary");
  const currentModuleVideoSlide = currentModuleSlides.find((moduleSlide) => moduleSlide.type === "video");
  const currentModuleAssessment = currentModuleAssessmentSlide?.question;
  const currentModuleVideoCount = currentModuleSlides.filter((moduleSlide) => moduleSlide.type === "video").length;
  const currentModuleVisualCount = currentModuleSlides.filter((moduleSlide) => moduleSlide.type === "content" && (moduleSlide.visualImageDataUrl || moduleSlide.visualSvg)).length;
  const currentModuleObjectiveCount = Math.min(3, currentModuleTopics.length || currentModule?.topics?.length || 0);
  const currentLessonObjectives = getTopicLearningObjectives(
    currentModuleTopics.length > 0 ? currentModuleTopics : currentModule?.topics || [],
    slide.type === "content" ? slide.topicTitle : undefined,
  );
  const courseCompletion = totalSlides > 0 ? Math.round((visited.size / totalSlides) * 100) : 0;
  const shellPageTitle = slide.type === "title"
    ? currentModule?.title || courseTitle
    : slide.type === "assessment"
      ? "Knowledge Check"
      : slide.type === "summary"
        ? "Module Summary"
        : slide.type === "video"
          ? slide.video?.title || "Video Resource"
          : slide.topicTitle || currentModule?.title || courseTitle;
  const shellPageSubtitle = slide.type === "title"
    ? `Module ${slide.moduleIndex + 1} overview and learner setup`
    : slide.type === "assessment"
      ? currentModuleAssessment?.question || "Check your understanding before moving on."
      : slide.type === "summary"
        ? `Key takeaways and completion for ${currentModule?.title || "this module"}`
        : slide.type === "video"
          ? `${slide.video?.channelTitle || "Curated resource"} for this lesson`
          : `Lesson ${(slide.topicIndex || 0) + 1}${slide.topicPartCount && slide.topicPartCount > 1 ? ` - Part ${(slide.topicPartIndex || 0) + 1} of ${slide.topicPartCount}` : ""}`;
  const layoutTrimNotice = slide.type === "content" && slide.wasTrimmedForLayout;
  const firstContentSlide = currentModuleSlides.find((moduleSlide) => moduleSlide.type === "content");
  const platformNavItems = [
    { id: "home" as const, label: "Home", icon: Home },
    { id: "progress" as const, label: "Progress", icon: BarChart3 },
    { id: "objectives" as const, label: "Objectives", icon: BookOpenText },
    ...(learnerNotesEnabled ? [{ id: "notes" as const, label: "Notes", icon: NotebookPen }] : []),
  ];
  const utilityActions = [
    ...(discussionEnabled ? [{ label: "Discussion", icon: MessageSquareText, panel: "discussion" as const }] : []),
    ...(glossaryEnabled ? [{ label: "Glossary", icon: BookOpenText, panel: "glossary" as const }] : []),
    { label: "Settings", icon: Settings2, panel: "settings" as const },
  ];

  const formatElapsed = () => {
    const secs = Math.floor((Date.now() - startTime) / 1000);
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const handleSelectAnswer = (slideIdx: number, optionIdx: number) => {
    if (assessmentAnswers[slideIdx]?.submitted) return;
    setAssessmentAnswers(prev => ({ ...prev, [slideIdx]: { selected: optionIdx, submitted: false } }));
  };

  /** One pairing on a match screen: this Column A item now sits beside this Column B item. */
  const handleSelectPair = (slideIdx: number, aIndex: number, bIndex: number) => {
    if (assessmentAnswers[slideIdx]?.submitted) return;
    setAssessmentAnswers(prev => ({
      ...prev,
      [slideIdx]: { ...prev[slideIdx], pairs: { ...(prev[slideIdx]?.pairs || {}), [aIndex]: bIndex }, submitted: false },
    }));
  };

  /** One blank on a fill-in-the-blank screen. */
  const handleFillText = (slideIdx: number, blankIndex: number, value: string) => {
    if (assessmentAnswers[slideIdx]?.submitted) return;
    setAssessmentAnswers(prev => {
      const texts = [...(prev[slideIdx]?.texts || [])];
      texts[blankIndex] = value;
      return { ...prev, [slideIdx]: { ...prev[slideIdx], texts, submitted: false } };
    });
  };

  /** Shared feedback voice: correct -> "Correct answer"; wrong -> "Incorrect", then the right answer. */
  const speakFeedback = (text: string, slideIdx: number) => {
    if (muted || typeof window === "undefined" || !("speechSynthesis" in window) || activeSlideRef.current !== slideIdx) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  };

  /** Wrong answer: hold for a beat, then reveal and speak the authored key. */
  const revealAnswerLater = (slideIdx: number, text: string) => {
    window.setTimeout(() => {
      if (activeSlideRef.current !== slideIdx) return;
      setAssessmentAnswers(prev => prev[slideIdx] ? ({ ...prev, [slideIdx]: { ...prev[slideIdx], revealed: true } }) : prev);
      speakFeedback(text, slideIdx);
    }, ANSWER_REVEAL_DELAY_MS);
  };

  const handleSubmitAnswer = (slideIdx: number) => {
    const ans = assessmentAnswers[slideIdx];
    if (!ans || ans.submitted) return;
    const q = slides[slideIdx].question as any;
    if (!q) return;
    audioRef.current?.pause();

    const kind = assessmentKindOf(q);

    if (kind === "match") {
      const authored = resolveMatchPairings(q);
      const chosen = ans.pairs || {};
      const authoredKeys = Object.keys(authored).map(Number);
      if (!authoredKeys.length) {
        toast.error("This match exercise has no answer key. Please ask the course author to correct it.");
        return;
      }
      const correctPairs = authoredKeys.filter((aIndex) => chosen[aIndex] === authored[aIndex]).length;
      const allCorrect = correctPairs === authoredKeys.length;
      setAssessmentAnswers(prev => ({ ...prev, [slideIdx]: { ...ans, submitted: true, revealed: allCorrect } }));
      speakFeedback(allCorrect ? "Correct answer." : "Incorrect.", slideIdx);
      if (!allCorrect) {
        const columnA = (q.column_a || []).map(String);
        const columnB = (q.column_b || []).map(String);
        const missed = authoredKeys
          .filter((aIndex) => chosen[aIndex] !== authored[aIndex])
          .slice(0, 3)
          .map((aIndex) => `${columnA[aIndex]} goes with ${columnB[authored[aIndex]]}`);
        revealAnswerLater(slideIdx, `The correct pairings are: ${missed.join("; ")}.`);
      }
      setScore(prev => ({ correct: prev.correct + correctPairs, total: prev.total + authoredKeys.length }));
      return;
    }

    if (kind === "fill") {
      const authored = fillBlankAnswers(q);
      const chosen = ans.texts || [];
      const correctBlanks = authored.filter((answer, index) =>
        normalizeBlankAnswer(chosen[index] || "") === normalizeBlankAnswer(answer),
      ).length;
      const allCorrect = authored.length > 0 && correctBlanks === authored.length;
      setAssessmentAnswers(prev => ({ ...prev, [slideIdx]: { ...ans, submitted: true, revealed: allCorrect } }));
      speakFeedback(allCorrect ? "Correct answer." : "Incorrect.", slideIdx);
      if (!allCorrect) revealAnswerLater(slideIdx, `The correct answers are ${authored.join(", ")}.`);
      setScore(prev => ({ correct: prev.correct + correctBlanks, total: prev.total + authored.length }));
      return;
    }

    const correctIndex = resolveAssessmentAnswer(q);
    if (correctIndex === undefined) {
      toast.error("This question has no valid answer key. Please ask the course author to correct it.");
      return;
    }
    const correct = ans.selected === correctIndex;
    // Shared feedback rule: correct → "Correct answer"; wrong → "Incorrect", pause, then reveal the right option.
    setAssessmentAnswers(prev => ({ ...prev, [slideIdx]: { ...ans, submitted: true, revealed: correct } }));
    const opts: string[] = (q.options || []).map((o: unknown) => stripOptionPrefix(String(o ?? "")));
    // Options are already in display order (shuffled once at build time).
    const letter = String.fromCharCode(65 + correctIndex);
    speakFeedback(correct ? "Correct answer." : "Incorrect.", slideIdx);
    if (!correct) {
      revealAnswerLater(slideIdx, `The correct answer is option ${letter}. ${opts[correctIndex] || ""}`);
    }
    setScore(prev => ({ correct: prev.correct + (correct ? 1 : 0), total: prev.total + 1 }));
  };

  const currentNarration = getNarrationForSlide(currentSlide);
  const currentVisualKey = slide.type === "content" && slide.topicTitle ? `${slide.moduleTitle}::${slide.topicTitle}` : "";

  const handleToggleVoiceover = useCallback(() => {
    const nextMuted = !muted;
    setMuted(nextMuted);

    if (nextMuted) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      setIsPlaying(false);
      stopLipSync();
      return;
    }

    if (currentNarration && !hasAvatarVideoNarration) {
      void playNarration();
    }
  }, [currentNarration, hasAvatarVideoNarration, muted, playNarration, stopLipSync]);

  const handleToggleFullscreen = useCallback(async () => {
    const target = previewRootRef.current;
    if (!target) return;

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (target.requestFullscreen) {
        await target.requestFullscreen();
      }
    } catch (error) {
      console.warn("Fullscreen toggle failed:", error);
    }
  }, []);

  const handleSidebarSelect = useCallback((panel: SidebarPanel) => {
    if (panel === "home") {
      // Home jumps straight to the course start; there is no separate home panel.
      navigateToSlide(0);
      return;
    }
    setActiveSidebarPanel(panel);
  }, [navigateToSlide]);

  const handleApproveVisual = useCallback(() => {
    if (!onUpdateVisualTopic || slide.type !== "content" || !slide.topicTitle) {
      toast.error("Cannot approve: visual editor isn't available in this preview.");
      return;
    }
    const willApprove = !slide.visualApproved;
    onUpdateVisualTopic(slide.moduleTitle, slide.topicTitle, {
      image_approved: willApprove,
    });
    toast.success(willApprove ? "Visual approved" : "Approval removed");
  }, [onUpdateVisualTopic, slide]);

  const handleRegenerateVisual = useCallback(async () => {
    if (!onUpdateVisualTopic || slide.type !== "content" || !slide.topicTitle || !currentVisualKey) return;

    setVisualActionState((prev) => ({
      ...prev,
      [currentVisualKey]: {
        regenerating: true,
        error: "",
      },
    }));

    try {
      const { supabase } = await import("@/integrations/supabase/client");
      const { data, error } = await supabase.functions.invoke("generate-slide-image", {
        body: {
          prompt: slide.visualPrompt || `A realistic workplace training scene for ${slide.topicTitle}.`,
          moduleTitle: slide.moduleTitle,
          topicTitle: slide.topicTitle,
          altText: slide.visualAltText || `AI-generated visual for ${slide.topicTitle}`,
        },
      });

      if (error || !data?.imageDataUrl) {
        throw new Error(data?.error || error?.message || "Image regeneration failed");
      }

      onUpdateVisualTopic(slide.moduleTitle, slide.topicTitle, {
        generated_image_data_url: data.imageDataUrl,
        generated_image_mime_type: data.mimeType || "image/png",
        image_approved: false,
      });

      setVisualActionState((prev) => ({
        ...prev,
        [currentVisualKey]: {
          regenerating: false,
          error: "",
        },
      }));
      toast.success("Visual regenerated");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Image regeneration failed";
      setVisualActionState((prev) => ({
        ...prev,
        [currentVisualKey]: {
          regenerating: false,
          error: message,
        },
      }));
      toast.error(`Regeneration failed: ${message}`);
    }
  }, [currentVisualKey, onUpdateVisualTopic, slide]);

  // Places an uploaded picture on a slide that has none. Stored where Regenerate stores its image.
  const handleInsertImage = useCallback((dataUrl: string, mime: string, size: "small" | "medium" | "full") => {
    if (!onUpdateVisualTopic || slide.type !== "content" || !slide.topicTitle) {
      toast.error("Cannot place the image: visual editor isn't available in this preview.");
      return;
    }
    onUpdateVisualTopic(slide.moduleTitle, slide.topicTitle as string, {
      generated_image_data_url: dataUrl,
      generated_image_mime_type: mime,
      image_source: "upload",
      image_size: size,
      image_approved: true,
    });
    toast.success("Image placed on this slide");
  }, [onUpdateVisualTopic, slide]);

  // Generates a new picture for a slide that has none, with the same generator Regenerate uses. Runs only on a click.
  const [generatingNewImage, setGeneratingNewImage] = useState(false);
  const handleGenerateNewImage = useCallback(async () => {
    if (!onUpdateVisualTopic || slide.type !== "content" || !slide.topicTitle) {
      toast.error("Cannot generate an image: visual editor isn't available in this preview.");
      return;
    }
    setGeneratingNewImage(true);
    try {
      const { supabase } = await import("@/integrations/supabase/client");
      const { data, error } = await supabase.functions.invoke("generate-slide-image", {
        body: {
          prompt: slide.visualPrompt || `A realistic workplace training scene for ${slide.topicTitle}.`,
          moduleTitle: slide.moduleTitle,
          topicTitle: slide.topicTitle,
          altText: slide.visualAltText || `AI-generated visual for ${slide.topicTitle}`,
        },
      });
      if (error || !data?.imageDataUrl) {
        throw new Error(data?.error || error?.message || "Image generation failed");
      }
      onUpdateVisualTopic(slide.moduleTitle, slide.topicTitle as string, {
        generated_image_data_url: data.imageDataUrl,
        generated_image_mime_type: data.mimeType || "image/png",
        image_source: "generated",
        image_approved: false,
      });
      toast.success("Image generated");
    } catch (error) {
      toast.error(`Image not generated: ${error instanceof Error ? error.message : "please try again"}`);
    } finally {
      setGeneratingNewImage(false);
    }
  }, [onUpdateVisualTopic, slide]);

  // Replace the slide's image with a file from the computer. It is stored where Regenerate stores its image,
  // so the preview, the flipbook and the SCORM export all show it.
  const replaceImageInputRef = useRef<HTMLInputElement>(null);
  const handleReplaceImage = useCallback((file: File) => {
    if (!onUpdateVisualTopic || slide.type !== "content" || !slide.topicTitle) {
      toast.error("Cannot replace the image: visual editor isn't available in this preview.");
      return;
    }
    if (!file.type.startsWith("image/")) {
      toast.error("Choose an image file (PNG, JPG or WebP).");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error("That image is over 8 MB. Choose a smaller one.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      onUpdateVisualTopic(slide.moduleTitle, slide.topicTitle as string, {
        generated_image_data_url: String(reader.result),
        generated_image_mime_type: file.type,
        image_source: "upload",
        image_approved: false,
      });
      toast.success("Image replaced");
    };
    reader.onerror = () => toast.error("The image could not be read. Try another file.");
    reader.readAsDataURL(file);
  }, [onUpdateVisualTopic, slide]);

  /* COMPLETION SCREEN */
  if (showCompletion) {
    return (
      <div className="fixed inset-0 z-[9999] flex items-center justify-center" style={{ background: "#0f172a" }}>
        <Confetti />
        <div className="text-center z-20 animate-fade-in">
          {companyLogo && <img src={companyLogo} alt="Client logo" className="mx-auto mb-6 h-12 w-32 object-contain" />}
          <div className="w-24 h-24 rounded-full bg-emerald-500 flex items-center justify-center mx-auto mb-6 animate-scale-in">
            <Check className="w-12 h-12 text-white" />
          </div>
          <h1 className="text-[36px] font-[800] text-white mb-2">Course Complete!</h1>
          <p className="text-white/60 text-[16px] mb-6">{courseTitle}</p>
          <div className="flex items-center justify-center gap-8 mb-8">
            {score.total > 0 && (
              <div className="text-center">
                <p className="text-[28px] font-[800] text-emerald-400">{score.correct}/{score.total}</p>
                <p className="text-[13px] text-white/50">Assessment Score</p>
              </div>
            )}
            <div className="text-center">
              <p className="text-[28px] font-[800] text-blue-400">{formatElapsed()}</p>
              <p className="text-[13px] text-white/50">Time Taken</p>
            </div>
          </div>
          <button onClick={() => { setShowCompletion(false); onClose(); }} className="h-12 px-8 rounded-xl bg-white text-[#0f172a] text-[15px] font-bold hover:bg-white/90 transition-all">
            Close Preview
          </button>
        </div>
      </div>
    );
  }

  /* SLIDE RENDERERS */
  const renderSlide = () => {
    switch (slide.type) {
      case "title":
        return (
          <div className="flex flex-col h-full bg-white" key={currentSlide}>
            {/* Header with Logo and Course Title */}
            <div className="border-b border-slate-200 px-8 py-6">
              <div className="max-w-[1200px] mx-auto">
                {/* Title Section */}
                <div>
                  <h1 className="text-[42px] font-[900] text-slate-900 leading-tight mb-2">
                    {slide.moduleTitle}
                  </h1>
                  <p className="text-[18px] text-slate-600 mb-4">{courseTitle}</p>

                  <div className="flex items-center gap-4">
                    <span className="inline-flex items-center gap-2 bg-blue-100 text-blue-700 text-[13px] font-semibold px-4 py-2 rounded-full">
                      <Clock className="w-4 h-4" />
                      {courseDurationMinutes}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Content Area - 50% Image, 50% Info */}
            <div className="flex-1 overflow-hidden">
              <div className="h-full max-w-[1200px] mx-auto px-8 py-8 flex gap-8">
                {/* Left: Course Description and Info */}
                <div className="flex-1 flex flex-col justify-center anim-fade-in-left">
                  <div className="space-y-6">
                    <div>
                      <p className="text-[13px] font-bold uppercase tracking-wider text-blue-600 mb-2">
                        Module {String(slide.moduleIndex + 1).padStart(2, "0")}
                      </p>
                      <p className="text-[16px] leading-relaxed text-slate-700">
                        Welcome to this learning module. This course is designed to help you master the key concepts and practical skills you need to succeed.
                      </p>
                    </div>

                    <div className="space-y-3">
                      <div className="flex items-start gap-3">
                        <div className="w-6 h-6 rounded-full bg-blue-100 flex items-center justify-center shrink-0 mt-0.5">
                          <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                          </svg>
                        </div>
                        <span className="text-[14px] text-slate-700">Interactive learning experience</span>
                      </div>
                      <div className="flex items-start gap-3">
                        <div className="w-6 h-6 rounded-full bg-blue-100 flex items-center justify-center shrink-0 mt-0.5">
                          <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                          </svg>
                        </div>
                        <span className="text-[14px] text-slate-700">Comprehensive assessments</span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right: Representative Image (50%) - use first generated image from this module */}
                {(() => {
                  const mi = slide.moduleIndex;
                  const repImage = introImage;

                  return (
                    <div className="flex-1 flex items-center justify-center anim-fade-in-right" style={{ animationDelay: "0.1s" }}>
                      <div className="w-full h-full rounded-2xl overflow-hidden shadow-lg bg-gradient-to-br from-blue-100 to-blue-50 flex items-center justify-center">
                        {repImage ? (
                          <img src={repImage} alt={slide.moduleTitle} className="w-full h-full object-cover" />
                        ) : standalone || moduleIntroErrors[mi] ? (
                          <div role="status" className="flex flex-col items-center gap-3 p-8 text-center text-muted-foreground">
                            {standalone ? (<><p className="text-[22px] font-bold text-blue-900">{slide.moduleTitle}</p><p className="text-[13px] text-blue-700">{courseTitle}</p></>) : <p>{moduleIntroErrors[mi]}</p>}
                            {!standalone && <Button variant="outline" onClick={() => setIntroRetry(prev => prev + 1)}><RefreshCw />Retry image</Button>}
                          </div>
                        ) : (
                          <div className="w-full h-full flex flex-col items-center justify-center p-8 gap-3">
                            <div className="w-10 h-10 rounded-full border-2 border-blue-400 border-t-transparent animate-spin" />
                            <p className="text-[13px] text-blue-600 font-semibold">Generating module visual…</p>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Footer - Navigation hint */}
            <div className="border-t border-slate-200 bg-slate-50 px-8 py-4">
              <div className="max-w-[1200px] mx-auto text-center">
                <p className="text-[13px] text-slate-600">
                  Click <span className="font-semibold">Next</span> to begin the learning module
                </p>
              </div>
            </div>
          </div>
        );

      case "narrative-flipbook": {
        const narrative = (slide as any).narrative as TopicNarrative;
        const sceneIndex = ((slide as any).sceneIndex || 0);
        const scenes = narrative?.scenes || [];

        return (
          <div className="mx-auto max-w-[1280px] space-y-6" key={currentSlide}>
            <div className="rounded-[30px] border border-[#d6e1ef] bg-white p-8 shadow-[0_22px_54px_rgba(15,23,42,0.1)] space-y-6">
              {/* Header */}
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-[11px] font-[900] uppercase tracking-[0.18em] text-[#5f7b9e]">Interactive Story</p>
                  <h2 className="mt-1 text-[32px] font-[900] leading-tight text-[#123d78]">{slide.slideHeading || slide.topicTitle}</h2>
                  <p className="mt-2 text-[14px] text-[#5f7898]">{narrative.topicObjective}</p>
                </div>
              </div>

              {/* Flipbook */}
              <NarrativeFlipbook
                narratives={[narrative]}
                displayStyle="smooth-slide"
                captionsEnabled={captionsEnabled}
                onSceneChange={(topicIdx, sceneIdx) => {
                  // Update scene index for voice sync
                }}
              />

              {/* Narration below flipbook */}
              {scenes.length > 0 && (
                <div className="rounded-[22px] bg-[#f3f8fd] border border-[#d8e2ef] p-6">
                  <p className="text-[11px] font-[900] uppercase tracking-[0.14em] text-[#4b6592] mb-3">Scene Narration</p>
                  <p className="text-[16px] leading-relaxed text-[#1a3a5c] font-[500]">
                    {scenes[0]?.narration || scenes[0]?.caption || "Listen to the scene narration as you view the image."}
                  </p>
                </div>
              )}
            </div>
          </div>
        );
      }

      case "content": {
        const parts = parseContentParts(slide.content || "");
        const moduleLabel = `MODULE ${slide.moduleIndex + 1} - ${slide.moduleTitle}`.toUpperCase();
        const narratorSource = [parts.hook, ...parts.body].filter(Boolean).join(" ");
        const narratorExcerpt = getNarratorExcerpt(narratorSource || slide.content || "");
        const chartLines: Array<{ text: string; tone: "lead" | "body" | "takeaway" | "challenge"; table?: string[][] }> = slide.verbatim
          ? verbatimBlocks(slide.content || "").map((block) => block.table
              ? { text: block.table.map((row) => row.filter(Boolean).join(", ")).join("; "), tone: "body" as const, table: block.table }
              : { text: block.text, tone: "body" as const })
          : getOnScreenLines(slide.content || "", slideRules.maxLines);
        const contentTextStyle = {
          fontSize: `${Math.max(16, slideRules.minFontSize)}px`,
          lineHeight: slideRules.lineSpacing,
        } as React.CSSProperties;

        const normalizedNarrationSentences = narrationSentences.map((sentence) => stripNarratorMarkdown(sentence));
        let narrationCursor = 0;
        const chartSentenceEntries: Array<{ text: string; tone: "lead" | "body" | "takeaway" | "challenge"; sentenceIndex: number; sentenceEnd?: number; table?: string[][] }> = chartLines.map((line, index) => {
          if (slide.verbatim) {
            // A paragraph is one line on screen; it stays highlighted for all of its sentences.
            // A table block is read one sentence per row.
            const count = line.table ? line.table.length : Math.max(1, (line.text.match(/[^.!?]+[.!?]+/g) || []).length);
            const start = narrationCursor;
            narrationCursor += count;
            return { ...line, sentenceIndex: start, sentenceEnd: start + count - 1 };
          }
          const normalizedLine = stripNarratorMarkdown(line.text);
          let sentenceIndex = -1;

          for (let i = narrationCursor; i < normalizedNarrationSentences.length; i++) {
            if (normalizedNarrationSentences[i] === normalizedLine) {
              sentenceIndex = i;
              narrationCursor = i + 1;
              break;
            }
          }

          return {
            ...line,
            sentenceIndex: sentenceIndex >= 0 ? sentenceIndex : index,
          };
        });
        const imageMarkup = slide.visualImageDataUrl ? (
          <img
            src={slide.visualImageDataUrl}
            alt={slide.visualAltText || `${slide.topicTitle} visual`}
            className={`h-full w-full ${slide.visualImageFromUpload ? "object-contain" : "object-cover"}`}
          />
        ) : slide.visualSvg ? (
          <div
            className="h-full w-full [&_svg]:block [&_svg]:h-full [&_svg]:w-full [&_svg]:max-h-full [&_svg]:max-w-full"
            dangerouslySetInnerHTML={{ __html: normalizeInfographicSvg(slide.visualSvg) }}
          />
        ) : null;
        const diagramMarkup = slide.diagram && diagramRevealed ? (
          <div
            className="h-full w-full [&_svg]:block [&_svg]:h-full [&_svg]:w-full"
            dangerouslySetInnerHTML={{ __html: renderDiagramSvg(slide.diagram) }}
          />
        ) : null;
        const visualMarkup = diagramMarkup ?? imageMarkup;
        const showHeroVisual = Boolean(visualMarkup) && slide.visualPlacement !== "side-panel";
        const showSideVisual = Boolean(visualMarkup) && slide.visualPlacement === "side-panel";
        const contentTemplate: ContentTemplate = inferContentTemplate(slide, Boolean(visualMarkup));
        const lessonObjectives = getTopicLearningObjectives(currentModuleTopics, slide.topicTitle);
        const rawQuickFact = getQuickFact(parts);
        const takeawayNorm = String(parts.takeaway || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        const quickFactNorm = String(rawQuickFact || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        // Hide "Did You Know" when it merely repeats the Key Takeaway.
        const quickFact = quickFactNorm && takeawayNorm && (quickFactNorm.includes(takeawayNorm) || takeawayNorm.includes(quickFactNorm))
          ? ""
          : rawQuickFact;
        const scenarioLead = parts.body[0] || parts.hook || narratorExcerpt;
        const scenarioSupport = parts.body[1] || parts.challenge || parts.takeaway || quickFact;
        const normForDedupe = (t: string) => String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        const usedScenarioText = normForDedupe(`${scenarioLead || ""} ${scenarioSupport || ""} ${parts.body.join(" ")} ${parts.hook || ""} ${parts.challenge || ""} ${parts.takeaway || ""}`);
        const summaryBullets = Array.from(new Set(chartSentenceEntries.map((entry) => entry.text)))
          .filter((text) => { const n = normForDedupe(text); return n.length > 0 && !usedScenarioText.includes(n); })
          .slice(0, 4);
        const fallbackChartText = safeLearnerText(parts.hook)
          || safeLearnerText(narratorExcerpt)
          || (slide.topicTitle ? `This section covers ${slide.topicTitle}.` : "");
        const safeChartEntries = chartSentenceEntries.length > 0 || slide.verbatim
          ? chartSentenceEntries
          : fallbackChartText
            ? [{ text: fallbackChartText, tone: "body" as const, sentenceIndex: -1 }]
            : [];
        const visualState = currentVisualKey ? visualActionState[currentVisualKey] : undefined;
        const visualControls = onUpdateVisualTopic && slide.topicTitle ? (
          <div className="flex items-center gap-2">
            <button
              onClick={handleApproveVisual}
              className={`rounded-full px-3 py-1 text-[11px] font-[800] ${slide.visualApproved ? "bg-emerald-100 text-emerald-700" : "border border-[#d8deea] bg-white text-[#1e3a5f]"}`}
              type="button"
            >
              {slide.visualApproved ? "Unapprove" : "Approve"}
            </button>
            <button
              onClick={handleRegenerateVisual}
              disabled={visualState?.regenerating}
              className="inline-flex items-center gap-1 rounded-full border border-[#d8deea] bg-white px-3 py-1 text-[11px] font-[800] text-[#1e3a5f] disabled:opacity-60"
              type="button"
            >
              {visualState?.regenerating ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
              Regenerate
            </button>
            <input
              ref={replaceImageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleReplaceImage(file);
                e.target.value = "";
              }}
            />
            <button
              onClick={() => replaceImageInputRef.current?.click()}
              className="rounded-full border border-[#d8deea] bg-white px-3 py-1 text-[11px] font-[800] text-[#1e3a5f]"
              type="button"
            >
              Replace image
            </button>
            {slide.visualImageDataUrl ? (
              <select
                aria-label="Picture size"
                value={slide.visualImageSize || "full"}
                onChange={(e) => onUpdateVisualTopic?.(slide.moduleTitle, slide.topicTitle as string, { image_size: e.target.value })}
                className="rounded-full border border-[#d8deea] bg-white px-2 py-1 text-[11px] font-[800] text-[#1e3a5f]"
              >
                <option value="small">Small</option>
                <option value="medium">Medium</option>
                <option value="full">Full width</option>
              </select>
            ) : null}
          </div>
        ) : null;

        if (contentTemplate === "scenario") {
          return (
            <div className="mx-auto max-w-[1280px]" key={currentSlide}>
              <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">

                {/* LEFT: scenario content */}
                <div className="rounded-[30px] border border-[#d6e1ef] bg-white p-8 shadow-[0_22px_54px_rgba(15,23,42,0.1)] space-y-6">
                  {/* Header */}
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-[11px] font-[900] uppercase tracking-[0.18em] text-[#5f7b9e]">Scenario</p>
                      <h2 className="mt-1 text-[32px] font-[900] leading-tight text-[#123d78]">{slide.slideHeading || slide.topicTitle}</h2>
                    </div>
                    {visualControls}
                  </div>

                  {/* Situation */}
                  <div className="rounded-[22px] bg-[#f3f8fd] border border-[#d8e2ef] p-6">
                    <p className="text-[11px] font-[900] uppercase tracking-[0.14em] text-[#4b6592] mb-3">Situation</p>
                    <p className="text-[18px] leading-relaxed text-[#1a3a5c] font-[500]">
                      {scenarioLead || `This scenario explores the challenges of ${slide.topicTitle || "this topic"}.`}
                    </p>
                  </div>

                  {/* What to Notice (Better Move removed: it only repeated the situation text) */}
                  {summaryBullets.length > 0 ? (
                    <div className="rounded-[20px] border border-[#d8e2ef] bg-white p-5 shadow-sm">
                      <p className="text-[11px] font-[900] uppercase tracking-[0.14em] text-[#4b6592] mb-3">What to Notice</p>
                      <div className="space-y-2.5">
                        {summaryBullets.slice(0, 4).map((bullet, index) => (
                          <div key={`${bullet}-${index}`} className="flex items-start gap-2.5 text-[14px] text-[#24486f]">
                            <div className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-[#2b5fa4]" />
                            <span>{bullet}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Scenario visual - only show if there's actual content */}
                  {visualMarkup ? (
                    <div className="overflow-hidden rounded-[22px] border border-[#d8e2ef] bg-[#eef3f8]">
                      <div className="aspect-video w-full">{visualMarkup}</div>
                    </div>
                  ) : null}
                </div>

                {/* RIGHT: avatar coach */}
                <div className="xl:sticky xl:top-6 xl:self-start">
                  <AvatarNarrator
                    topic={slide.topicTitle || slide.moduleTitle}
                    moduleContent={narratorExcerpt || `This scenario explains ${slide.topicTitle || slide.moduleTitle}.`}
                    systemHint="Coach the learner through the scenario and emphasize the stronger practical response."
                    trainerName={trainerName}
                    avatarImageUrl={avatarImageUrl}
                    stillPhoto={isCustomTrainer && !customTrainerInfo?.photoSprites}
photoSprites={customTrainerInfo?.photoSprites ?? undefined}
                    avatarVideoUrl={isCustomTrainer ? currentTalkingUrl : avatarVideoUrl}
                    avatarPosterUrl={isCustomTrainer ? avatarImageUrl : avatarPosterUrl}
                    trainerId={selectedTrainer.id}
                    isVoiceActive={isPlaying}
                    isVoiceLoading={audioLoading}
                    currentViseme={activeViseme} mouthFrame={activeMouth}
                    narratorLanguage={effectiveNarratorLanguage}
                  />
                </div>
              </div>
            </div>
          );
        }

        if (contentTemplate === "summary-panel") {
          return (
            <div className="mx-auto max-w-[1140px]" key={currentSlide}>
              <div className="rounded-[30px] border border-[#d6e1ef] bg-white p-6 shadow-[0_22px_54px_rgba(15,23,42,0.1)]">
                <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-[12px] font-[900] uppercase tracking-[0.18em] text-[#5f7b9e]">Consolidation Screen</p>
                    <h2 className="mt-2 text-[34px] font-[900] leading-tight text-[#123d78]">{slide.slideHeading || slide.topicTitle}</h2>
                    <p className="mt-1 text-[15px] text-[#5f7898]">{parts.hook || "Review the core ideas, lock in the takeaway, and carry the behavior forward."}</p>
                  </div>
                  {slide.topicPartCount && slide.topicPartCount > 1 ? (
                    <span className="inline-flex rounded-full bg-[#e8eef9] px-4 py-2 text-[11px] font-[900] uppercase tracking-[0.14em] text-[#4b6592]">
                      Consolidation View
                    </span>
                  ) : null}
                </div>

                <div className="grid gap-4 md:grid-cols-3">
                  <div className="rounded-[22px] border border-[#d8e2ef] bg-[#f4f8fc] p-4 shadow-sm">
                    <p className="text-[11px] font-[900] uppercase tracking-[0.16em] text-[#4b6592]">What Matters</p>
                    <p className="mt-3 text-[14px] leading-relaxed text-[#35506f]">{parts.takeaway || quickFact}</p>
                  </div>
                  <div className="rounded-[22px] border border-[#d8e2ef] bg-white p-4 shadow-sm">
                    <p className="text-[11px] font-[900] uppercase tracking-[0.16em] text-[#4b6592]">What to Watch</p>
                    <div className="mt-3 space-y-2.5">
                      {summaryBullets.slice(0, 3).map((bullet, index) => (
                        <div key={`${bullet}-${index}`} className="flex items-start gap-2 text-[14px] text-[#24486f]">
                          <div className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-[#2b5fa4]" />
                          <span>{bullet}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-[22px] border border-[#f2d089] bg-[#fff5d6] p-4 shadow-sm">
                    <p className="text-[11px] font-[900] uppercase tracking-[0.16em] text-[#9a6a1a]">What to Do Next</p>
                    <p className="mt-3 text-[14px] leading-relaxed text-[#6f5b35]">{parts.challenge || narratorExcerpt || "Translate the lesson into your next real-world decision."}</p>
                  </div>
                </div>

                {infographicsEnabled && slide.infographicSvg?.trim() && (
                  <div className="mt-5">
                    <InfographicVisualAid
                      description={slide.infographicSvg}
                      moduleTitle={slide.moduleTitle}
                      topicTitle={slide.topicTitle}
                      content={slide.content}
                      standalone={standalone}
                    />
                  </div>
                )}
              </div>
            </div>
          );
        }

        if (contentTemplate === "dashboard") {
          return (
            <div className="mx-auto max-w-[1320px]" key={currentSlide}>
              <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_440px]">
                <div className="rounded-[30px] border border-[#d6e1ef] bg-white p-6 shadow-[0_22px_54px_rgba(15,23,42,0.1)] md:p-7">
                  <div className="mb-8">
                    <h2 className="text-[44px] font-[900] leading-tight text-[#123d78] mb-10">Course Overview</h2>

                    {/* Course Objective Section */}
                    {(parts.hook || narratorExcerpt) && (
                      <div className="mb-16">
                        <p className="text-[18px] font-bold italic text-[#123d78] mb-8">
                          Course Objective: <span className="font-normal not-italic text-[#35506f]">{parts.hook || narratorExcerpt}</span>
                        </p>
                      </div>
                    )}

                    {/* Course Content Section */}
                    {parts.body && parts.body.length > 0 && (
                      <div>
                        <p className="text-[16px] font-[900] text-[#123d78] mb-5">Course Content:</p>
                        <div className="space-y-3">
                          {parts.body.filter((item, index, arr) => arr.findIndex((other) => other.trim().toLowerCase() === item.trim().toLowerCase()) === index).map((item, index) => (
                            <div key={index} className="flex items-start gap-3 text-[15px] leading-[1.5] text-[#35506f]">
                              <span className="font-[800] text-[#4f46e5] shrink-0 mt-1">•</span>
                              <span>{item}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {slide.topicPartCount && slide.topicPartCount > 1 ? (
                      <span className="inline-flex rounded-full bg-[#e8eef9] px-4 py-2 text-[11px] font-[900] uppercase tracking-[0.14em] text-[#4b6592] mt-6">
                        Part {(slide.topicPartIndex || 0) + 1} of {slide.topicPartCount}
                      </span>
                    ) : null}
                  </div>

                  <div className="grid gap-5 2xl:grid-cols-[minmax(0,1fr)_390px]">
                    <div className="space-y-5">
                      <div className="overflow-hidden rounded-[24px] border border-[#d8e2ef] bg-[#f5f8fc] p-5">
                        <div className="mb-3 flex items-center justify-between gap-3">
                          <p className="text-[12px] font-[900] uppercase tracking-[0.16em] text-[#4b6592]">Lesson Canvas</p>
                          {visualControls}
                        </div>
                        {visualMarkup ? (
                          <div className="overflow-hidden rounded-[18px] border border-[#d8deea] bg-white shadow-[0_16px_34px_rgba(15,23,42,0.08)]">
                            <div className="aspect-[16/10] w-full overflow-hidden bg-[#eef3f8]">
                              {visualMarkup}
                            </div>
                          </div>
                        ) : (
                          <div className="rounded-[18px] border border-dashed border-[#bfd0e4] bg-white/70 p-7 text-[14px] leading-relaxed text-[#607896]">
                            {parts.body[0] || parts.hook || "This lesson opens with a guided explanation before moving into activities and knowledge checks."}
                          </div>
                        )}
                      </div>

                      <div className="grid gap-4 md:grid-cols-2">
                        <div className="rounded-[22px] border border-[#d8e2ef] bg-[#fbfdff] p-5 shadow-sm">
                          <p className="text-[12px] font-[900] uppercase tracking-[0.16em] text-[#4b6592]">Core Explanation</p>
                          <div className="mt-3 space-y-2.5">
                            {chartSentenceEntries.slice(0, 4).map((line, index) => (
                              <div key={`${line.tone}-${index}`} className="flex items-start gap-2.5 text-[14px] leading-relaxed text-[#24486f]">
                                <div className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: line.tone === "takeaway" ? "#f59e0b" : line.tone === "challenge" ? "#7c3aed" : "#2b5fa4" }} />
                                <span>{line.text}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="rounded-[22px] border border-[#d8e2ef] bg-[#fffaf3] p-5 shadow-sm">
                          <p className="text-[12px] font-[900] uppercase tracking-[0.16em] text-[#9a6a1a]">Guided Coaching</p>
                          <p className="mt-3 text-[14px] leading-relaxed text-[#5f5a4a]">{parts.challenge || narratorExcerpt || "Think about how this would play out in your own workflow and where you would change your behavior."}</p>
                          <div className="mt-4 rounded-[18px] border border-[#f3d9a3] bg-white/80 p-3">
                            <p className="text-[11px] font-[900] uppercase tracking-[0.16em] text-[#9a6a1a]">Key Takeaway</p>
                            <p className="mt-2 text-[13px] leading-relaxed text-[#6f5b35]">{parts.takeaway || quickFact}</p>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-4">
                      {(slide.topicPartIndex || 0) === 0 && lessonObjectives.length > 0 && (
                        <div className="rounded-[22px] border border-[#d8e2ef] bg-[#f4f8fc] p-4 shadow-sm">
                          <p className="text-[12px] font-[900] uppercase tracking-[0.16em] text-[#4b6592]">Learning Objectives</p>
                          <div className="mt-3 space-y-3">
                            {lessonObjectives.map((objective, index) => (
                              <div key={`${objective}-${index}`} className="flex items-start gap-2 text-[13px] text-[#24486f]">
                                <div className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-[#f59e0b]" />
                                <span>{objective}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {currentModuleAssessment ? (
                        <div className="rounded-[22px] border border-[#d8e2ef] bg-white p-4 shadow-sm">
                          <p className="text-[12px] font-[900] uppercase tracking-[0.16em] text-[#4b6592]">Interactive Quiz</p>
                          <p className="mt-3 text-[15px] font-[800] leading-snug text-[#123d78]">{currentModuleAssessment.question}</p>
                          <div className="mt-3 space-y-2">
                            {(currentModuleAssessment.options || []).slice(0, 3).map((option, index) => (
                              <div key={`${option}-${index}`} className="rounded-xl border border-[#e2e8f0] bg-[#fbfdff] px-3 py-2 text-[13px] text-[#35506f]">
                                <span className="mr-2 font-[800] text-[#123d78]">{String.fromCharCode(65 + index)}.</span>
                                {stripOptionPrefix(option)}
                              </div>
                            ))}
                          </div>
                          {currentModuleAssessmentSlide ? (
                            <button
                              onClick={() => navigateToSlide(currentModuleAssessmentSlide.idx)}
                              className="mt-4 inline-flex h-10 items-center justify-center rounded-xl bg-[#1d4f93] px-4 text-[13px] font-[800] text-white transition-all hover:bg-[#173f78]"
                              type="button"
                            >
                              Open Quiz
                            </button>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="rounded-[22px] border border-[#f2d089] bg-[#fff5d6] p-4 shadow-sm">
                        <p className="text-[12px] font-[900] uppercase tracking-[0.16em] text-[#9a6a1a]">Did You Know?</p>
                        <p className="mt-3 text-[14px] leading-relaxed text-[#6f5b35]">{quickFact}</p>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="xl:sticky xl:top-6 xl:self-start">
                  <AvatarNarrator
                    topic={slide.topicTitle || slide.moduleTitle}
                    moduleContent={narratorExcerpt}
                    systemHint="Explain this lesson's practical application."
                    trainerName={trainerName}
                    avatarImageUrl={avatarImageUrl}
                    stillPhoto={isCustomTrainer && !customTrainerInfo?.photoSprites}
photoSprites={customTrainerInfo?.photoSprites ?? undefined}
                    avatarVideoUrl={isCustomTrainer ? currentTalkingUrl : avatarVideoUrl}
                    avatarPosterUrl={isCustomTrainer ? avatarImageUrl : avatarPosterUrl}
                    trainerId={selectedTrainer.id}
                    isVoiceActive={isPlaying}
                    isVoiceLoading={audioLoading}
                    currentViseme={activeViseme}
                    narratorLanguage={effectiveNarratorLanguage}
                  />
                </div>
              </div>
            </div>
          );
        }

        return (
          <div className="mx-auto w-full" key={currentSlide}>
            <div className={`learner-lesson-grid grid gap-6 items-stretch${narratorOnLeft ? " learner-lesson-grid--left" : ""}`}>
              <div className="relative flex min-w-0 flex-col px-6 pt-8 pb-7 md:px-9 md:pt-10 md:pb-9">
                <div className="relative flex-1 overflow-hidden rounded-[8px] border border-[#d8deea] bg-white px-6 py-6 md:px-8 md:py-7">
                  <div className="absolute inset-0 opacity-[0.12] bg-[#dbe4f0]" />
                  <div className="relative z-10">
                    {!visualMarkup && slide.type === "content" && slide.topicTitle && onUpdateVisualTopic ? (
                      <InsertImagePanel onSave={handleInsertImage} onGenerate={handleGenerateNewImage} generating={generatingNewImage} />
                    ) : null}
                    {showHeroVisual && (
                      <div className="mb-5 overflow-hidden rounded-[18px] border border-[#d8deea] bg-[#eef3f8] p-3"
                        aria-label={slide.visualAltText || `${slide.topicTitle} illustration`}>
                        <div className="mb-3 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <span className="rounded-full bg-[#e8eef9] px-3 py-1 text-[11px] font-[800] uppercase tracking-[0.14em] text-[#4b6592]">{slide.verbatim && slide.visualImageFromUpload ? "From your document" : "AI visual"}</span>
                            {slide.visualApproved ? <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-[800] text-emerald-700">Approved</span> : null}
                          </div>
                          {visualControls}
                        </div>
                        <div className="mx-auto aspect-[8/5] w-full overflow-hidden rounded-[14px]" style={{ width: IMAGE_SIZE_WIDTH[slide.visualImageSize ?? "full"] }}>
                          {visualMarkup}
                        </div>
                        {visualState?.error ? <p className="mt-2 text-[12px] font-semibold text-red-600">{visualState.error}</p> : null}
                      </div>
                    )}
                    {/* An unchanged document shows its own chapter heading here, never a module name the app made up. */}
                    {slide.verbatim && !slide.chapter ? null : (
                    <p className="mb-2 text-[12px] font-extrabold uppercase tracking-[0.18em]"
                      style={{ color: "#355fa8" }}>
                      {slide.verbatim ? slide.chapter : moduleLabel}
                    </p>
                    )}
                    <h2 className="mb-5 text-[28px] font-[900] leading-tight"
                      style={{ color: "#123d78" }}>
                      {slide.topicTitle}
                      {slide.topicPartCount && slide.topicPartCount > 1 ? (
                        <span className="ml-3 inline-flex rounded-full bg-[#e8eef9] px-3 py-1 align-middle text-[11px] font-[800] uppercase tracking-[0.14em] text-[#4b6592]">
                          Part {(slide.topicPartIndex || 0) + 1} of {slide.topicPartCount}
                        </span>
                      ) : null}
                    </h2>

                    <div className="space-y-2.5">
                      {safeChartEntries.length > 0 ? (
                        safeChartEntries.map((line, index) => {
                          const isActive = highlightEnabled && isPlaying && highlightSentenceIdx >= 0 && highlightSentenceIdx >= line.sentenceIndex && highlightSentenceIdx <= (line.sentenceEnd ?? line.sentenceIndex);

                          return (
                          <div key={`${line.tone}-${index}`} className="flex items-start gap-3"
                            style={{ animation: `chartLineIn 360ms cubic-bezier(0.22, 1, 0.36, 1) ${120 + index * 55}ms both` }}>
                            {line.table ? (
                              <DocumentTable
                                rows={line.table}
                                color="#2c5ea5"
                                contentStyle={contentTextStyle}
                                highlight={isActive ? activeHighlightPalette : null}
                              />
                            ) : (<>
                            <div className="mt-[0.72em] h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ background: line.tone === "takeaway" ? "#f59e0b" : line.tone === "challenge" ? "#7c3aed" : "#1d4ed8" }}
                            />
                            <p
                              className="min-w-0 flex-1 whitespace-normal break-words font-[700] tracking-normal"
                              style={{
                                color: isActive
                                  ? activeHighlightPalette.foreground
                                  : line.tone === "takeaway"
                                    ? "#92400e"
                                    : line.tone === "challenge"
                                      ? "#5b21b6"
                                      : line.tone === "lead"
                                        ? "#1e3a8a"
                                        : "#2c5ea5",
                                ...contentTextStyle,
                                padding: "2px 8px",
                                borderRadius: "10px",
                                transition: "background 0.2s ease, box-shadow 0.2s ease, color 0.2s ease",
                                ...(isActive
                                  ? {
                                      background: activeHighlightPalette.background,
                                      boxShadow: `inset 4px 0 0 ${activeHighlightPalette.border}`,
                                    }
                                  : {}),
                              }}
                            >
                              {line.text}
                            </p>
                            </>)}
                          </div>
                          );
                        })
                      ) : slide.verbatim ? null : (
                        <div className="text-center py-12">
                          <p className="text-[14px] font-medium text-[#7c8eb0]">
                            Content for this section will appear after the course has been fully generated.
                          </p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              <div className={`learner-lesson-guide min-w-0 space-y-5${narratorOnLeft ? " learner-lesson-guide--left" : ""}`}>
                {showSideVisual && (
                  <div className="overflow-hidden rounded-[28px] border p-3 shadow-sm"
                    style={{
                      background: "rgba(255,255,255,0.98)",
                      borderColor: "rgba(148,163,184,0.22)",
                      boxShadow: "0 18px 40px rgba(15, 23, 42, 0.12)",
                    }}
                    aria-label={slide.visualAltText || `${slide.topicTitle} illustration`}>
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-[#e8eef9] px-3 py-1 text-[11px] font-[800] uppercase tracking-[0.14em] text-[#4b6592]">{slide.verbatim && slide.visualImageFromUpload ? "From your document" : "AI visual"}</span>
                        {slide.visualApproved ? <span className="rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-[800] text-emerald-700">Approved</span> : null}
                      </div>
                      {visualControls}
                    </div>
                    <div className="mx-auto aspect-[8/5] w-full overflow-hidden rounded-[18px]">
                      {visualMarkup}
                    </div>
                    {visualState?.error ? <p className="mt-2 text-[12px] font-semibold text-red-600">{visualState.error}</p> : null}
                  </div>
                )}
                <div
                  className="rounded-[28px] border p-6 shadow-sm"
                  style={{
                    background: "rgba(37,99,235,0.08)",
                    borderColor: "rgba(99,102,241,0.22)",
                    boxShadow: "0 16px 36px rgba(79, 70, 229, 0.08)",
                    animation: "guidePanelIn 480ms cubic-bezier(0.22, 1, 0.36, 1) 120ms both",
                  }}
                >
                  <div className="mb-4 flex items-center gap-3">
                    <div
                      className="flex h-9 w-9 items-center justify-center rounded-full text-[15px] font-bold"
                      style={{ background: "rgba(79,70,229,0.14)", color: "#4f46e5" }}
                    >
                            {trainerBadgeInitial}
                    </div>
                    <div>
                      <p className="text-[13px] font-bold uppercase tracking-[0.16em]" style={{ color: "#4f46e5" }}>
                        {trainerName}'s Guide
                      </p>
                      <p className="text-[12px] font-medium" style={{ color: "#475569" }}>
                        Guide panel for quick explanation and examples.
                      </p>
                    </div>
                  </div>

                  <AvatarNarrator
                    topic={slide.topicTitle || slide.moduleTitle}
                    moduleContent={narratorExcerpt || `This section explains ${slide.topicTitle || slide.moduleTitle}.`}
                    systemHint="Focus on the practical benefit to an office worker."
                    trainerName={trainerName}
                    avatarImageUrl={avatarImageUrl}
                    stillPhoto={isCustomTrainer && !customTrainerInfo?.photoSprites}
photoSprites={customTrainerInfo?.photoSprites ?? undefined}
                    avatarVideoUrl={isCustomTrainer ? currentTalkingUrl : avatarVideoUrl}
                    avatarPosterUrl={isCustomTrainer ? avatarImageUrl : avatarPosterUrl}
                    trainerId={selectedTrainer.id}
                    isVoiceActive={isPlaying}
                    isVoiceLoading={audioLoading}
                    
                    currentViseme={activeViseme} mouthFrame={activeMouth}
                    narratorLanguage={effectiveNarratorLanguage}
                  />
                </div>


                {infographicsEnabled && slide.infographicSvg?.trim() && (
                  <div style={{ animation: "infographicExpandIn 360ms cubic-bezier(0.22, 1, 0.36, 1) 180ms both" }}>
                    <InfographicVisualAid
                      description={slide.infographicSvg}
                      moduleTitle={slide.moduleTitle}
                      topicTitle={slide.topicTitle}
                      content={slide.content}
                      standalone={standalone}
                    />
                  </div>
                )}

                <div className="flex justify-end">
                  <span className="rounded-full px-3 py-1 text-[12px] font-semibold"
                    style={{ color: "#cbd5e1", background: "rgba(255,255,255,0.08)" }}>
                    Slide {currentSlide + 1}
                  </span>
                </div>
              </div>
            </div>
          </div>
        );
      }

      case "assessment": {
        const ans = assessmentAnswers[currentSlide];
        const q = slide.question as any;
        if (!q) return null;
        const correctAnswerIndex = resolveAssessmentAnswer(q);
        const assessmentKind = assessmentKindOf(q);

        // Question numbering counts assessment slides only (not all screens),
        // so "Question 2 of 3" reflects the actual quiz, not the slide position.
        const assessmentSlideIndexes = slides.map((sl, i) => sl.type === "assessment" ? i : -1).filter(i => i >= 0);
        const questionNumber = assessmentSlideIndexes.indexOf(currentSlide) + 1;
        const questionTotal = assessmentSlideIndexes.length;

        /* ── Match the following ── */
        if (assessmentKind === "match") {
          const columnA: string[] = (q.column_a || []).map(String);
          const columnB: string[] = (q.column_b || []).map(String);
          const authoredPairs = resolveMatchPairings(q);
          const authoredKeys = Object.keys(authoredPairs).map(Number);
          const chosenPairs = ans?.pairs || {};
          const bOrder = shuffleQuestionOptions(columnB.map((_, i) => String(i)), `${currentSlide}|match`).map(Number);
          const allCorrect = authoredKeys.length > 0 && authoredKeys.every((aIndex) => chosenPairs[aIndex] === authoredPairs[aIndex]);
          const complete = authoredKeys.every((aIndex) => chosenPairs[aIndex] !== undefined);

          return (
            <div className="w-full h-full flex flex-col" key={currentSlide}>
              <div className="flex-1 overflow-y-auto px-6 py-8">
                <div className="max-w-[900px] mx-auto">
                  <div className="mb-8">
                    <span className="inline-block px-3 py-1 rounded-full bg-amber-100 text-amber-700 text-[12px] font-bold uppercase tracking-wider mb-4">
                      Q{questionNumber}
                    </span>
                    <h2 className="text-[28px] font-bold text-slate-900 leading-relaxed text-left">{q.question}</h2>
                  </div>

                  <div className="space-y-3 mb-8">
                    {columnA.map((item, aIndex) => {
                      const chosen = chosenPairs[aIndex];
                      const isCorrect = ans?.submitted && chosen === authoredPairs[aIndex];
                      const isWrong = ans?.submitted && !isCorrect;
                      return (
                        <div
                          key={`${item}-${aIndex}`}
                          className={`rounded-lg border-2 px-5 py-4 transition-all anim-fade-in-up ${isCorrect ? "border-emerald-500 bg-emerald-50" : isWrong ? "border-red-400 bg-red-50" : "border-slate-200 bg-white"}`}
                          style={{ animationDelay: `${0.1 + aIndex * 0.08}s` }}
                        >
                          <div className="flex flex-wrap items-center gap-4">
                            <div className="flex-1 min-w-[220px] text-[17px] font-medium text-slate-900">{item}</div>
                            <select
                              aria-label={`Partner for ${item}`}
                              value={chosen === undefined ? "" : String(chosen)}
                              disabled={ans?.submitted}
                              onChange={(event) => handleSelectPair(currentSlide, aIndex, Number(event.target.value))}
                              className="rounded-lg border-2 border-slate-200 bg-white px-3 py-2 text-[15px] text-slate-800 disabled:opacity-70"
                            >
                              <option value="">Choose a partner…</option>
                              {bOrder.map((bIndex) => (
                                <option key={bIndex} value={String(bIndex)}>{columnB[bIndex]}</option>
                              ))}
                            </select>
                            {isCorrect && (
                              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500 text-white" aria-label="Correct">
                                <Check className="w-5 h-5 stroke-[3]" />
                              </span>
                            )}
                            {isWrong && (
                              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-red-500 text-white" aria-label="Incorrect">
                                <X className="w-5 h-5 stroke-[3]" />
                              </span>
                            )}
                          </div>
                          {isWrong && ans?.revealed && authoredPairs[aIndex] !== undefined && (
                            <p className="mt-2 text-[14px] font-semibold text-emerald-700">Correct partner: {columnB[authoredPairs[aIndex]]}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {ans?.submitted && <AnswerFeedbackBanner correct={allCorrect} revealed={!!ans.revealed} />}
                  {ans?.submitted && ans.revealed && (q.rationale || q.explanation) && (
                    <div className="mb-6 p-4 rounded-lg bg-blue-50 border border-blue-200">
                      <p className="text-[14px] text-slate-700">
                        <span className="font-semibold text-blue-700">Explanation: </span>
                        {q.rationale || q.explanation}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="border-t border-slate-200 bg-white px-6 py-4 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[13px] text-slate-600">
                  <span>Question {questionNumber} of {questionTotal}</span>
                </div>
                <div className="flex gap-3">
                  {!ans?.submitted && (
                    <button
                      onClick={() => handleSubmitAnswer(currentSlide)}
                      disabled={!complete}
                      className="px-6 py-2.5 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 transition-all disabled:opacity-50"
                    >
                      Submit Answer
                    </button>
                  )}
                  {ans?.submitted && (
                    <button
                      onClick={goNext}
                      disabled={currentSlide === totalSlides - 1}
                      className="px-6 py-2.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 transition-all disabled:opacity-50"
                    >
                      {currentSlide === totalSlides - 1 ? "Finish" : "Next Question"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        }

        /* ── Fill in the blanks ── */
        if (assessmentKind === "fill") {
          const authoredAnswers = fillBlankAnswers(q);
          const segments = splitPassageAtBlanks(q.passage);
          const typed = ans?.texts || [];
          const blankCount = Math.max(0, segments.length - 1);
          const allCorrect = authoredAnswers.length > 0
            && authoredAnswers.every((answer, index) => normalizeBlankAnswer(typed[index] || "") === normalizeBlankAnswer(answer));
          const complete = typed.length >= blankCount && blankCount > 0;

          return (
            <div className="w-full h-full flex flex-col" key={currentSlide}>
              <div className="flex-1 overflow-y-auto px-6 py-8">
                <div className="max-w-[900px] mx-auto">
                  <div className="mb-8">
                    <span className="inline-block px-3 py-1 rounded-full bg-amber-100 text-amber-700 text-[12px] font-bold uppercase tracking-wider mb-4">
                      Q{questionNumber}
                    </span>
                    <h2 className="text-[28px] font-bold text-slate-900 leading-relaxed text-left">{q.question}</h2>
                  </div>

                  <div className="rounded-[22px] border border-[#d8e2ef] bg-[#f8fbff] p-6 text-[19px] leading-[2.6] text-slate-800">
                    {segments.map((segment, index) => {
                      const isLastSegment = index === segments.length - 1;
                      const authored = authoredAnswers[index];
                      const isCorrect = ans?.submitted && normalizeBlankAnswer(typed[index] || "") === normalizeBlankAnswer(authored || "");
                      const isWrong = ans?.submitted && !isCorrect;
                      return (
                        <React.Fragment key={index}>
                          <span>{segment}</span>
                          {!isLastSegment && (
                            <span className="mx-1 inline-flex flex-col align-middle">
                              <input
                                aria-label={`Blank ${index + 1}`}
                                value={typed[index] || ""}
                                disabled={ans?.submitted}
                                onChange={(event) => handleFillText(currentSlide, index, event.target.value)}
                                className={`w-[160px] rounded-lg border-2 px-3 py-1 text-[17px] text-slate-900 outline-none disabled:opacity-80 ${isCorrect ? "border-emerald-500 bg-emerald-50" : isWrong ? "border-red-400 bg-red-50" : "border-slate-300 bg-white focus:border-blue-500"}`}
                              />
                              {isWrong && ans?.revealed && authored && (
                                <span className="mt-1 text-[13px] font-semibold text-emerald-700">{authored}</span>
                              )}
                            </span>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </div>

                  <div className="mt-8">
                    {ans?.submitted && <AnswerFeedbackBanner correct={allCorrect} revealed={!!ans.revealed} />}
                    {ans?.submitted && ans.revealed && (q.rationale || q.explanation) && (
                      <div className="mb-6 p-4 rounded-lg bg-blue-50 border border-blue-200">
                        <p className="text-[14px] text-slate-700">
                          <span className="font-semibold text-blue-700">Explanation: </span>
                          {q.rationale || q.explanation}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-200 bg-white px-6 py-4 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[13px] text-slate-600">
                  <span>Question {questionNumber} of {questionTotal}</span>
                </div>
                <div className="flex gap-3">
                  {!ans?.submitted && (
                    <button
                      onClick={() => handleSubmitAnswer(currentSlide)}
                      disabled={!complete}
                      className="px-6 py-2.5 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 transition-all disabled:opacity-50"
                    >
                      Submit Answer
                    </button>
                  )}
                  {ans?.submitted && (
                    <button
                      onClick={goNext}
                      disabled={currentSlide === totalSlides - 1}
                      className="px-6 py-2.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 transition-all disabled:opacity-50"
                    >
                      {currentSlide === totalSlides - 1 ? "Finish" : "Next Question"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        }

        // If this is a scenario-based assessment, render it with avatar and 2-column layout
        if (slide.contentTemplate === "scenario" && (q.situation || q.scenario)) {
          return (
            <div className="mx-auto max-w-[1280px]" key={currentSlide}>
              <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">

                {/* LEFT: scenario content */}
                <div className="rounded-[30px] border border-[#d6e1ef] bg-white p-8 shadow-[0_22px_54px_rgba(15,23,42,0.1)] space-y-6">
                  {/* Header */}
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-[11px] font-[900] uppercase tracking-[0.18em] text-[#5f7b9e]">Scenario</p>
                      <h2 className="mt-1 text-[32px] font-[900] leading-tight text-[#123d78]">{slide.topicTitle || slide.moduleTitle}</h2>
                    </div>
                  </div>

                  {/* Situation */}
                  <div className="rounded-[22px] bg-[#f3f8fd] border border-[#d8e2ef] p-6">
                    <p className="text-[11px] font-[900] uppercase tracking-[0.14em] text-[#4b6592] mb-3">Situation</p>
                    <p className="text-[18px] leading-relaxed text-[#1a3a5c] font-[500]">
                      {q.situation || q.scenario || "Scenario context"}
                    </p>
                  </div>

                  {/* Options (Responses) */}
                  <div className="space-y-3">
                    <p className="text-[11px] font-[900] uppercase tracking-[0.14em] text-[#4b6592]">Your Response Options</p>
                    {(q.options || []).map((option: string, optionIdx: number) => {
                      const isCorrect = optionIdx === correctAnswerIndex;
                      let style = "border-2 border-slate-200 bg-white hover:border-slate-300";

                      if (ans?.submitted) {
                        if (isCorrect && ans.revealed) {
                          style = "border-2 border-emerald-500 bg-emerald-50";
                        } else if (optionIdx === ans.selected) {
                          style = "border-2 border-red-400 bg-red-50";
                        }
                      } else if (ans?.selected === optionIdx) {
                        style = "border-2 border-blue-500 bg-blue-50";
                      }

                      return (
                        <button
                          key={optionIdx}
                          onClick={() => !ans?.submitted && handleSelectAnswer(currentSlide, optionIdx)}
                          disabled={ans?.submitted}
                          className={`w-full px-6 py-4 rounded-lg text-left transition-all ${style} ${ans?.submitted ? 'cursor-default' : 'cursor-pointer'}`}
                        >
                          <div className="flex items-start gap-4">
                            <div className={`flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center font-bold text-[14px] ${
                              ans?.submitted && isCorrect && ans.revealed ? 'bg-emerald-500 text-white' :
                              ans?.submitted && optionIdx === ans.selected ? 'bg-red-400 text-white' :
                              ans?.selected === optionIdx ? 'bg-blue-500 text-white' : 'bg-slate-200 text-slate-600'
                            }`}>
                              {String.fromCharCode(65 + optionIdx)}
                            </div>
                            <div className="flex-1">
                              <p className="text-[16px] font-medium text-slate-900">{option}</p>
                            </div>
                            {ans?.submitted && isCorrect && ans.revealed && (
                              <div className="flex-shrink-0 flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500 text-white" aria-label="Correct">
                                <Check className="w-5 h-5 stroke-[3]" />
                              </div>
                            )}
                            {ans?.submitted && optionIdx === ans.selected && !isCorrect && (
                              <div className="flex-shrink-0 flex h-8 w-8 items-center justify-center rounded-full bg-red-500 text-white" aria-label="Incorrect">
                                <X className="w-5 h-5 stroke-[3]" />
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {ans?.submitted && <AnswerFeedbackBanner correct={ans.selected === correctAnswerIndex} revealed={!!ans.revealed} letter={String.fromCharCode(65 + (correctAnswerIndex ?? 0))} />}
                  {/* Submit: choosing an option only selects it; the answer is checked when submitted */}
                  {ans && !ans.submitted && (
                    <div className="flex justify-end">
                      <button
                        onClick={() => handleSubmitAnswer(currentSlide)}
                        className="px-6 py-2.5 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 transition-all"
                      >
                        Submit Answer
                      </button>
                    </div>
                  )}

                  {/* Rationale/Explanation */}
                  {ans?.submitted && ans.revealed && (q.rationale || q.explanation) && (
                    <div className="mb-6 p-4 rounded-lg bg-blue-50 border border-blue-200">
                      <p className="text-[14px] text-slate-700">
                        <span className="font-semibold text-blue-700">Explanation: </span>
                        {q.rationale || q.explanation}
                      </p>
                    </div>
                  )}
                </div>

                {/* RIGHT: avatar coach */}
                <div className="xl:sticky xl:top-6 xl:self-start">
                  <AvatarNarrator
                    topic={slide.topicTitle || slide.moduleTitle}
                    moduleContent={q.situation || "Review this scenario carefully."}
                    systemHint="Coach the learner through this scenario response and emphasize the best approach."
                    trainerName={trainerName}
                    avatarImageUrl={avatarImageUrl}
                    stillPhoto={isCustomTrainer && !customTrainerInfo?.photoSprites}
photoSprites={customTrainerInfo?.photoSprites ?? undefined}
                    avatarVideoUrl={isCustomTrainer ? currentTalkingUrl : avatarVideoUrl}
                    avatarPosterUrl={isCustomTrainer ? avatarImageUrl : avatarPosterUrl}
                    trainerId={selectedTrainer.id}
                    isVoiceActive={isPlaying}
                    isVoiceLoading={audioLoading}
                    currentViseme={activeViseme} mouthFrame={activeMouth}
                    narratorLanguage={effectiveNarratorLanguage}
                  />
                </div>
              </div>
            </div>
          );
        }

        // Regular MCQ assessment rendering
        // Clean up question text - remove any answer hints or "Correct Answer:" labels
        let cleanQuestion = q.question || "";
        cleanQuestion = cleanQuestion.replace(/Correct Answer:.*$/gi, '').replace(/Options:.*$/gi, '').trim();

        // Options were already shuffled once at build time (buildSlides) so the
        // correct answer is randomly placed; render them in that stable order.
        const optionsWithIndices = q.options.map((opt: string, idx: number) => ({ opt, originalIdx: idx }));
        const shuffledOptions = optionsWithIndices;

        const getShuffledIndex = (originalIdx: number) => shuffledOptions.findIndex(item => item.originalIdx === originalIdx);

        return (
          <div className="w-full h-full flex flex-col" key={currentSlide}>
            <div className="flex-1 overflow-y-auto px-6 py-8">
              <div className="max-w-[900px] mx-auto">
                {/* Header */}
                <div className="mb-8">
                  <span className="inline-block px-3 py-1 rounded-full bg-amber-100 text-amber-700 text-[12px] font-bold uppercase tracking-wider mb-4">
                    Q{questionNumber}
                  </span>
                  <h2 className="text-[28px] font-bold text-slate-900 leading-relaxed text-left">
                    {cleanQuestion}
                  </h2>
                </div>

                {/* Options */}
                <div className="space-y-4 mb-8">
                  {shuffledOptions.map(({ opt: originalOpt, originalIdx }, displayIdx) => {
                    let style = "border-2 border-slate-200 bg-white hover:border-slate-300 hover:shadow-md";
                    const isCorrect = originalIdx === correctAnswerIndex;

                    if (ans?.submitted) {
                      if (isCorrect && ans.revealed) style = "border-2 border-emerald-500 bg-emerald-50 shadow-md";
                      else if (originalIdx === ans.selected) style = "border-2 border-red-400 bg-red-50";
                    } else if (ans?.selected === originalIdx) {
                      style = "border-2 border-blue-500 bg-blue-50 shadow-md";
                    }

                    return (
                      <button
                        key={displayIdx}
                        onClick={() => !ans?.submitted && handleSelectAnswer(currentSlide, originalIdx)}
                        disabled={ans?.submitted}
                        className={`w-full px-6 py-4 rounded-lg text-left transition-all anim-fade-in-up ${style} ${ans?.submitted ? 'cursor-default' : 'cursor-pointer'}`}
                        style={{ animationDelay: `${0.1 + displayIdx * 0.08}s` }}
                      >
                        <div className="flex items-start gap-4">
                          <div className={`flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center font-bold text-[14px] ${
                            ans?.submitted && isCorrect && ans.revealed ? 'bg-emerald-500 text-white' :
                            ans?.submitted && originalIdx === ans.selected ? 'bg-red-400 text-white' :
                            ans?.selected === originalIdx ? 'bg-blue-500 text-white' : 'bg-slate-200 text-slate-600'
                          }`}>
                            {String.fromCharCode(65 + displayIdx)}
                          </div>
                          <div className="flex-1 text-left">
                            <p className="text-[18px] font-medium text-slate-900 leading-relaxed">
                              {stripOptionPrefix(originalOpt)}
                            </p>
                          </div>
                          {ans?.submitted && isCorrect && ans.revealed && (
                            <div className="flex-shrink-0 flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500 text-white" aria-label="Correct">
                              <Check className="w-5 h-5 stroke-[3]" />
                            </div>
                          )}
                          {ans?.submitted && originalIdx === ans.selected && !isCorrect && (
                            <div className="flex-shrink-0 flex h-8 w-8 items-center justify-center rounded-full bg-red-500 text-white" aria-label="Incorrect">
                              <X className="w-5 h-5 stroke-[3]" />
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Feedback after submission */}
                {ans?.submitted && <AnswerFeedbackBanner correct={ans.selected === correctAnswerIndex} revealed={!!ans.revealed} letter={String.fromCharCode(65 + Math.max(0, shuffledOptions.findIndex(o => o.originalIdx === correctAnswerIndex)))} />}
                {ans?.submitted && ans.revealed && q.rationale && (
                  <div className="mb-6 p-4 rounded-lg bg-blue-50 border border-blue-200">
                    <p className="text-[14px] text-slate-700">
                      <span className="font-semibold text-blue-700">Explanation: </span>
                      {q.rationale}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Footer with button */}
            <div className="border-t border-slate-200 bg-white px-6 py-4 flex items-center justify-between">
              <div className="flex items-center gap-2 text-[13px] text-slate-600">
                <span>Question {questionNumber} of {questionTotal}</span>
              </div>
              <div className="flex gap-3">
                {!ans?.submitted && (
                  <button
                    onClick={() => handleSubmitAnswer(currentSlide)}
                    disabled={ans?.selected === undefined}
                    className="px-6 py-2.5 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 transition-all disabled:opacity-50"
                  >
                    Submit Answer
                  </button>
                )}
                {ans?.submitted && (
                  <button
                    onClick={goNext}
                    disabled={currentSlide === totalSlides - 1}
                    className="px-6 py-2.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 transition-all disabled:opacity-50"
                  >
                    {currentSlide === totalSlides - 1 ? "Finish" : "Next Question"}
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      }

      case "summary":
        return (
          <div className="flex items-center justify-center h-full relative" key={currentSlide}>
            <Confetti />
            <div className="w-full max-w-[800px] rounded-2xl p-12 text-center relative z-20 anim-fade-in-down"
              style={{ background: "#2563EB" }}>
              <p className="text-[13px] font-bold text-white/60 uppercase tracking-[3px] mb-4">Module Complete</p>
              <h1 className="text-[32px] font-[800] text-white leading-tight mb-6">{slide.moduleTitle}</h1>
              <div className="text-left space-y-3 max-w-[500px] mx-auto mb-8">
                {(slide.takeaways || []).map((t, i) => (
                  <div key={i} className="flex items-start gap-3 text-white anim-slide-in-left"
                    style={{ animationDelay: `${0.2 + i * 0.1}s` }}>
                    <div className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center shrink-0 mt-0.5">
                      <Check className="w-3.5 h-3.5" />
                    </div>
                    <span className="text-[15px] leading-relaxed">{t}</span>
                  </div>
                ))}
              </div>
              {slide.moduleIndex < modules.length - 1 ? (
                <button onClick={goNext}
                  className="h-12 px-8 rounded-xl bg-white text-[#0f172a] text-[15px] font-bold hover:bg-white/90 transition-all">
                  Next Module -&gt;
                </button>
              ) : (
                <div className="flex flex-col items-center gap-3">
                  <button onClick={() => { if (canCompleteCourse) setShowCompletion(true); }}
                    disabled={!canCompleteCourse}
                    className="h-12 px-8 rounded-xl bg-white text-[#0f172a] text-[15px] font-bold hover:bg-white/90 transition-all disabled:cursor-not-allowed disabled:opacity-50">
                    Complete Course
                  </button>
                  {!canCompleteCourse && (
                    <p className="text-[13px] text-white/80" data-testid="completion-blockers">
                      {completionBlockers.unseen.length > 0 && `${completionBlockers.unseen.length} screen${completionBlockers.unseen.length === 1 ? "" : "s"} not viewed yet`}
                      {completionBlockers.unseen.length > 0 && completionBlockers.unanswered.length > 0 && " · "}
                      {completionBlockers.unanswered.length > 0 && `${completionBlockers.unanswered.length} knowledge check${completionBlockers.unanswered.length === 1 ? "" : "s"} unanswered`}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        );

      case "video": {
        // HeyGen video with visual overlays
        if (slide.heygenVideo) {
          const { videoUrl, duration, visualOverlays, title } = slide.heygenVideo;
          if (!videoUrl) {
            return (
              <div className="max-w-4xl mx-auto" key={currentSlide}>
                <div className="rounded-2xl bg-slate-100 p-12 text-center anim-fade-in-up">
                  <div className="w-12 h-12 rounded-full border-2 border-blue-400 border-t-transparent animate-spin mx-auto mb-4" />
                  <p className="text-slate-600">Generating video... This may take a few moments.</p>
                </div>
              </div>
            );
          }
          return (
            <div className="max-w-6xl mx-auto" key={currentSlide}>
              <VideoWithVisuals
                videoUrl={videoUrl}
                videoDurationSeconds={duration}
                visualOverlays={visualOverlays}
                title={title}
              />
            </div>
          );
        }

        // YouTube video (user-inserted)
        const vid = slide.video;
        if (!vid) return null;
        const startSec = vid.startTime ? vid.startTime.split(":").reduce((a: number, b: string) => a * 60 + parseInt(b), 0) : 0;
        const endParam = vid.endTime ? `&end=${vid.endTime.split(":").reduce((a: number, b: string) => a * 60 + parseInt(b), 0)}` : "";
        const src = `https://www.youtube.com/embed/${vid.videoId}?start=${startSec}${endParam}&rel=0&modestbranding=1&color=white`;
        const durMatch = vid.duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
        const durStr = durMatch ? `${parseInt(durMatch[2]||"0")}:${String(parseInt(durMatch[3]||"0")).padStart(2,"0")}` : "";
        return (
          <div className="max-w-[800px] mx-auto" key={currentSlide}>
            <div className="rounded-2xl overflow-hidden anim-fade-in-up" style={{ background: "#0f172a" }}>
              <div className="px-7 pt-5 flex items-center gap-2">
                <span className="text-[12px] text-white/50 uppercase tracking-wider font-semibold">Video Resource</span>
                <span className="w-2 h-2 rounded-full bg-[#ef4444]" />
              </div>
              <div className="px-7 pt-3 pb-3">
                <h2 className="text-[22px] font-bold text-white">{vid.title}</h2>
                <p className="text-[13px] text-white/60 mt-1">{vid.channelTitle} - {durStr}</p>
              </div>
              <div className="px-5 pb-4">
                <iframe
                  src={src}
                  className="w-full rounded-xl"
                  style={{ height: "338px" }}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
              <div className="px-7 pb-5">
                <p className="text-[11px] text-white/40">Source: YouTube - included for educational purposes</p>
              </div>
            </div>
          </div>
        );
      }

      default:
        return null;
    }
  };

  return (
    <div ref={previewRootRef} className="fixed inset-0 z-[9999] flex flex-col overflow-hidden p-3 md:p-5 learner-preview-3d" style={{ background: "#DCE6F1" }}>
      <style>
        {`
        .learner-stage { container-type: inline-size; }
        .learner-lesson-grid { grid-template-columns: minmax(0, 1fr); }
        @container (min-width: 900px) {
          .learner-lesson-grid { grid-template-columns: minmax(0, 1fr) 320px; }
          .learner-lesson-guide { position: sticky; top: 20px; align-self: start; }
        }
        @container (min-width: 1200px) {
          .learner-lesson-grid { grid-template-columns: minmax(0, 1fr) 400px; }
        }
        @container (min-width: 900px) {
          .learner-lesson-grid--left { grid-template-columns: 320px minmax(0, 1fr); }
          .learner-lesson-guide--left { order: -1; }
        }
        @container (min-width: 1200px) {
          .learner-lesson-grid--left { grid-template-columns: 400px minmax(0, 1fr); }
        }
        /* ── 3D lift for buttons ─────────────────────────────────────── */
        .learner-preview-3d button {
          box-shadow:
            0 2px 0 rgba(0,0,0,0.10),
            0 4px 8px rgba(0,0,0,0.06),
            inset 0 1px 0 rgba(255,255,255,0.18);
          transition: box-shadow 0.15s ease, transform 0.15s ease, background 0.15s ease;
        }
        .learner-preview-3d button:hover {
          transform: translateY(-1px);
          box-shadow:
            0 4px 2px rgba(0,0,0,0.08),
            0 8px 16px rgba(0,0,0,0.10),
            inset 0 1px 0 rgba(255,255,255,0.22);
        }
        .learner-preview-3d button:active {
          transform: translateY(1px);
          box-shadow:
            0 1px 0 rgba(0,0,0,0.12),
            0 2px 4px rgba(0,0,0,0.06),
            inset 0 2px 4px rgba(0,0,0,0.08);
        }
        /* Slide dots — keep them flat, they're too small for 3D */
        .learner-preview-3d .slide-dot-nav button {
          box-shadow: none !important;
          transform: none !important;
        }

        /* ── 3D lift for cards & panels ─────────────────────────────── */
        .learner-preview-3d [class*="rounded-2xl"][class*="border"],
        .learner-preview-3d [class*="rounded-[2"][class*="border"],
        .learner-preview-3d [class*="rounded-[3"][class*="border"],
        .learner-preview-3d [class*="rounded-xl"][class*="shadow"] {
          box-shadow:
            0 3px 0 rgba(0,0,0,0.06),
            0 6px 14px rgba(0,0,0,0.07),
            inset 0 1px 0 rgba(255,255,255,0.55);
          transition: box-shadow 0.2s ease, transform 0.2s ease;
        }
        .learner-preview-3d [class*="rounded-2xl"][class*="border"]:hover,
        .learner-preview-3d [class*="rounded-[2"][class*="border"]:hover,
        .learner-preview-3d [class*="rounded-[3"][class*="border"]:hover {
          box-shadow:
            0 5px 2px rgba(0,0,0,0.05),
            0 10px 22px rgba(0,0,0,0.09),
            inset 0 1px 0 rgba(255,255,255,0.60);
        }

        /* ── sidebar cards (dark bg — needs lighter inset) ──────── */
        .learner-preview-3d aside [class*="rounded-2xl"] {
          box-shadow:
            0 3px 0 rgba(0,0,0,0.18),
            0 6px 14px rgba(0,0,0,0.15),
            inset 0 1px 0 rgba(255,255,255,0.10);
        }

        /* ── bottom toolbar buttons — stronger 3D ───────────────── */
        .learner-preview-3d .bottom-toolbar button {
          box-shadow:
            0 3px 0 rgba(0,0,0,0.12),
            0 6px 12px rgba(0,0,0,0.08),
            inset 0 1px 0 rgba(255,255,255,0.25);
        }
        .learner-preview-3d .bottom-toolbar button:active {
          transform: translateY(2px);
          box-shadow:
            0 1px 0 rgba(0,0,0,0.15),
            inset 0 2px 6px rgba(0,0,0,0.10);
        }

        /* BUG FIX #3: Text Alignment Rules */
        .slide-container {
          text-align: left;
          word-wrap: break-word;
          overflow-wrap: break-word;
          hyphens: auto;
        }

        .slide-container p,
        .slide-container h1,
        .slide-container h2,
        .slide-container h3,
        .slide-container h4,
        .slide-container button {
          text-align: left;
          white-space: normal;
        }

        .scenario-text,
        .question-text {
          display: block;
          width: 100%;
          word-break: break-word;
        }

        .page-counter {
          position: absolute;
          bottom: 20px;
          right: 28px;
          font-size: 12px;
          color: #94a3b8;
          font-weight: 500;
        }

        /* Physical Flip: a book page turning sideways around its spine. */
        @keyframes sheetFlipForward {
          0% { opacity: 0.35; transform: perspective(1800px) rotateY(-88deg); transform-origin: left center; box-shadow: -30px 0 50px rgba(15, 23, 42, 0.28); }
          55% { opacity: 1; transform: perspective(1800px) rotateY(12deg); transform-origin: left center; box-shadow: -14px 0 28px rgba(15, 23, 42, 0.18); }
          80% { transform: perspective(1800px) rotateY(-4deg); transform-origin: left center; box-shadow: -4px 0 10px rgba(15, 23, 42, 0.08); }
          100% { opacity: 1; transform: perspective(1800px) rotateY(0deg); transform-origin: left center; box-shadow: 0 0 0 rgba(15, 23, 42, 0); }
        }

        @keyframes sheetFlipBackward {
          0% { opacity: 0.35; transform: perspective(1800px) rotateY(88deg); transform-origin: right center; box-shadow: 30px 0 50px rgba(15, 23, 42, 0.28); }
          55% { opacity: 1; transform: perspective(1800px) rotateY(-12deg); transform-origin: right center; box-shadow: 14px 0 28px rgba(15, 23, 42, 0.18); }
          80% { transform: perspective(1800px) rotateY(4deg); transform-origin: right center; box-shadow: 4px 0 10px rgba(15, 23, 42, 0.08); }
          100% { opacity: 1; transform: perspective(1800px) rotateY(0deg); transform-origin: right center; box-shadow: 0 0 0 rgba(15, 23, 42, 0); }
        }

        /* Subtle Flip: a calm slide-and-fade, no 3D turn. */
        @keyframes sheetFlipSubtleForward {
          0% { opacity: 0; transform: translateX(48px) scale(0.985); }
          100% { opacity: 1; transform: translateX(0) scale(1); }
        }

        @keyframes sheetFlipSubtleBackward {
          0% { opacity: 0; transform: translateX(-48px) scale(0.985); }
          100% { opacity: 1; transform: translateX(0) scale(1); }
        }

        @keyframes sheetFlipBoundForward {
          0% {
            opacity: 0.5;
            transform: perspective(2400px) rotateX(84deg) translateY(56px) scaleY(0.93) rotateZ(0.3deg);
            transform-origin: top center;
            box-shadow: 0 32px 56px rgba(15, 23, 42, 0.24);
          }
          48% {
            opacity: 0.96;
            transform: perspective(2400px) rotateX(16deg) translateY(6px) scaleY(1.01) rotateZ(0deg);
            transform-origin: top center;
            box-shadow: 0 16px 32px rgba(15, 23, 42, 0.18);
          }
          100% {
            opacity: 1;
            transform: perspective(2400px) rotateX(0deg) translateY(0) scaleY(1) rotateZ(0deg);
            transform-origin: top center;
            box-shadow: 0 0 0 rgba(15, 23, 42, 0);
          }
        }

        @keyframes sheetFlipBoundBackward {
          0% {
            opacity: 0.56;
            transform: perspective(2400px) rotateX(72deg) translateY(44px) scaleY(0.95) rotateZ(-0.25deg);
            transform-origin: top center;
            box-shadow: 0 24px 48px rgba(15, 23, 42, 0.22);
          }
          48% {
            opacity: 0.94;
            transform: perspective(2400px) rotateX(14deg) translateY(5px) scaleY(1.01) rotateZ(0deg);
            transform-origin: top center;
            box-shadow: 0 14px 28px rgba(15, 23, 42, 0.16);
          }
          100% {
            opacity: 1;
            transform: perspective(2400px) rotateX(0deg) translateY(0) scaleY(1) rotateZ(0deg);
            transform-origin: top center;
            box-shadow: 0 0 0 rgba(15, 23, 42, 0);
          }
        }

        @keyframes flipchartStageGlow {
          0% { opacity: 0.42; transform: scaleY(0.86); }
          100% { opacity: 0; transform: scaleY(1.08); }
        }

        @keyframes chartLineIn {
          0% { opacity: 0; transform: translateY(10px); }
          100% { opacity: 1; transform: translateY(0); }
        }

        @keyframes guidePanelIn {
          0% { opacity: 0; transform: translateX(18px) scale(0.98); }
          100% { opacity: 1; transform: translateX(0) scale(1); }
        }

        @keyframes infographicExpandIn {
          0% { opacity: 0; transform: translateY(10px) scale(0.98); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }

        @keyframes infographicZoomIn {
          0% { opacity: 0; transform: translateY(20px) scale(0.96); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }`}
      </style>
      <div className="relative flex min-h-0 flex-1 overflow-hidden rounded-[30px] border border-[#c7d6ea] bg-[#edf3f9] shadow-[0_40px_120px_rgba(15,23,42,0.28)]">
        <div className="pointer-events-none absolute inset-0 bg-transparent" />

        <Dialog open={lockNotice !== null} onOpenChange={(open) => { if (!open) setLockNotice(null); }}>
          <DialogContent className="max-w-md text-center">
            <DialogHeader>
              <DialogTitle className="text-center">Not yet</DialogTitle>
              <DialogDescription className="text-center text-[15px]">{lockNotice}</DialogDescription>
            </DialogHeader>
            <DialogFooter className="sm:justify-center">
              <Button onClick={() => setLockNotice(null)}>OK</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <aside className="relative hidden w-[260px] shrink-0 flex-col border-r border-[#335f99]/40 bg-[#1d4f93] text-white md:flex">
          <div className="border-b border-white/10 px-5 py-5">
            <p className="text-[11px] font-[900] uppercase tracking-[0.18em] text-white/55">ContentForge LMS</p>
            <p className="mt-1 text-[18px] font-[900] tracking-tight">{courseTitle}</p>
            <p className="mt-1 text-[12px] text-white/65">Structured learner preview with persistent navigation and course utilities.</p>
          </div>

          <div className="px-3 py-4">
            {platformNavItems.map((item, index) => {
              const Icon = item.icon;
              const isActive = activeSidebarPanel === item.id;
              return (
                <button
                  key={item.label}
                  onClick={() => handleSidebarSelect(item.id)}
                  type="button"
                  className={`mb-1 flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[13px] font-semibold transition-all ${isActive ? "bg-white/14 text-white shadow-[inset_3px_0_0_#8ec5ff,inset_0_0_0_1px_rgba(255,255,255,0.12)]" : "text-white/72 hover:bg-white/8 hover:text-white"}`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  {item.label}
                </button>
              );
            })}
          </div>

          <div className="order-2 min-h-0 flex-1 overflow-y-auto border-t border-white/10 px-4 py-4">
            <div className="mb-4 rounded-2xl bg-white/8 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
              <p className="text-[11px] font-[900] uppercase tracking-[0.18em] text-white/55">Current Module</p>
              <p className="mt-2 text-[15px] font-[900] leading-snug text-white">{currentModule?.title || "Course Overview"}</p>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/12">
                <div className="h-full rounded-full bg-[#8ec5ff]" style={{ width: `${currentModuleCompletion}%` }} />
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-white/60">
                <span>{currentModuleCompletion}% viewed</span>
                <span>{currentModuleSlides.filter((moduleSlide) => visited.has(moduleSlide.idx)).length}/{currentModuleSlides.length} screens</span>
              </div>
            </div>

            <p className="mb-3 text-[11px] font-[900] uppercase tracking-[0.2em] text-[#9fc3f0]">Lesson Map</p>
            {toc.map((mod, mi) => (
              <div key={mi} className={`mb-3 rounded-2xl border p-2.5 ${slide.moduleIndex === mi ? "border-[#8ec5ff]/45 bg-white/8" : "border-white/8 bg-white/4"}`}>
                <p className={`mb-2 border-b border-white/15 px-2 pb-2 text-[14px] font-[900] leading-snug ${slide.moduleIndex === mi ? "text-[#8ec5ff]" : "text-white"}`}>
                  {mod.title}
                </p>
                <div className="space-y-1">
                  {mod.slides.map((s) => ({
                    s,
                    label: s.type === "title" ? "Introduction" :
                      s.type === "assessment" ? "Knowledge Check" :
                      s.type === "summary" ? "Summary" :
                      s.type === "video" ? `Video: ${s.topicTitle?.slice(0, 20) || "Resource"}` :
                      s.topicTitle || `Topic ${(s.topicIndex || 0) + 1}`,
                  })).filter((entry, index, arr) => arr.findIndex((other) => other.label === entry.label) === index).map(({ s, label }) => (
                    <button
                      key={s.idx}
                      onClick={() => navigateToSlide(s.idx)}
                      aria-disabled={s.idx > furthestReachable}
                      title={s.idx > furthestReachable ? "Complete the earlier screens to unlock" : undefined}
                      className={`flex w-full items-center gap-2 rounded-lg py-1.5 pl-5 pr-2 text-left text-[12px] transition-all ${s.idx === currentSlide ? "bg-white font-[700] text-[#143a6f] shadow-sm" : s.idx > furthestReachable ? "cursor-not-allowed text-white/40" : "font-[500] text-white/80 hover:bg-white/10 hover:text-white"}`}
                      type="button"
                    >
                      {visited.has(s.idx) && s.idx !== currentSlide ? (
                        <Check className={`h-3 w-3 shrink-0 ${s.idx === currentSlide ? "text-[#143a6f]" : "text-emerald-300"}`} />
                      ) : s.idx === currentSlide ? (
                        <div className="h-2 w-2 shrink-0 rounded-full bg-[#1d4f93]" />
                      ) : s.type === "video" ? (
                        <div className="h-2 w-2 shrink-0 rounded-full bg-[#f97316]" />
                      ) : s.type === "assessment" ? (
                        <div className="h-2 w-2 shrink-0 rounded-full bg-[#fbbf24]" />
                      ) : (
                        <div className="h-2 w-2 shrink-0 rounded-full bg-white/25" />
                      )}
                      <span className="truncate">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Sits directly under the nav buttons, above the lesson list, so the panel a learner opens is where they look. */}
          <div id="cf-sidebar-panel" className="order-1 max-h-[45%] shrink-0 overflow-y-auto border-t border-white/10 px-4 py-4">
            <div className="rounded-2xl bg-white/8 p-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[12px] font-[800] text-white">
                  {activeSidebarPanel === "progress"
                    ? "Progress Snapshot"
                    : activeSidebarPanel === "objectives"
                      ? "Learning Objectives"
                      : activeSidebarPanel === "notes"
                        ? "Learner Notes"
                        : "Module Resources"}
                </p>
                <HelpCircle className="h-4 w-4 text-white/70" />
              </div>
              {activeSidebarPanel === "progress" ? (
                <div className="space-y-3 text-[12px] leading-relaxed text-white/70">
                  <div className="rounded-xl bg-white/8 px-3 py-2">
                    <p className="text-[11px] font-[900] uppercase tracking-[0.16em] text-white/52">Course Completion</p>
                    <p className="mt-1 text-[24px] font-[900] text-white">{courseCompletion}%</p>
                    <p>{visited.size} of {totalSlides} screens viewed.</p>
                  </div>
                  <div className="rounded-xl bg-white/8 px-3 py-2">
                    <p className="text-[11px] font-[900] uppercase tracking-[0.16em] text-white/52">Current Module</p>
                    <p className="mt-1 text-[18px] font-[900] text-white">{currentModuleCompletion}%</p>
                    <p>{currentModuleSlides.filter((moduleSlide) => visited.has(moduleSlide.idx)).length} of {currentModuleSlides.length} screens viewed.</p>
                  </div>
                  {currentModuleSummarySlide && currentModuleSummarySlide.idx !== currentSlide ? (
                    <button
                      onClick={() => navigateToSlide(currentModuleSummarySlide.idx)}
                      disabled={currentModuleSummarySlide.idx > furthestReachable}
                      title={currentModuleSummarySlide.idx > furthestReachable ? "Finish this module's screens to unlock the summary" : undefined}
                      className="rounded-full bg-white px-3 py-1.5 text-[11px] font-[800] text-[#123d78] transition-all hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
                      type="button"
                    >
                      Jump to Module Summary
                    </button>
                  ) : null}
                </div>
              ) : null}
              {activeSidebarPanel === "notes" ? (
                <div className="space-y-2">
                  <p className="text-[12px] leading-relaxed text-white/70">These notes are saved locally for this course preview.</p>
                  <textarea
                    value={learnerNotes}
                    onChange={(event) => setLearnerNotes(event.target.value)}
                    placeholder={`Capture takeaways for ${shellPageTitle}...`}
                    className="min-h-[128px] w-full rounded-xl border border-white/14 bg-white/10 px-3 py-2 text-[12px] text-white placeholder:text-white/35 focus:border-white/30 focus:outline-none"
                  />
                </div>
              ) : null}
              {activeSidebarPanel === "objectives" ? (
                <div className="space-y-3 text-[12px] leading-relaxed text-white/70">
                  {currentLessonObjectives.length > 0 ? (
                    <>
                      <p className="text-[11px] font-[900] uppercase tracking-[0.16em] text-white/52 mb-3">This lesson covers:</p>
                      <div className="space-y-2">
                        {currentLessonObjectives.map((objective, idx) => (
                          <div key={idx} className="flex items-start gap-2 rounded-xl bg-white/8 p-3">
                            <div className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#8ec5ff]" />
                            <span className="text-white/80">{objective}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p className="text-white/60 italic">Learning objectives will appear as you progress through the course.</p>
                  )}
                </div>
              ) : null}
              {activeSidebarPanel === "resources" ? (
                <div className="space-y-3 text-[12px] leading-relaxed text-white/70">
                  <div className="rounded-xl bg-white/8 px-3 py-2">
                    <p className="text-[11px] font-[900] uppercase tracking-[0.16em] text-white/52">Current Module Assets</p>
                    <p className="mt-1">{currentModuleVideoCount} video resource{currentModuleVideoCount === 1 ? "" : "s"}</p>
                    <p>{currentModuleVisualCount} visual lesson screen{currentModuleVisualCount === 1 ? "" : "s"}</p>
                    <p>{currentModuleAssessment ? "Knowledge check available" : "No module quiz yet"}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {currentModuleVideoSlide ? (
                      <button
                        onClick={() => navigateToSlide(currentModuleVideoSlide.idx)}
                        className="rounded-full bg-white px-3 py-1.5 text-[11px] font-[800] text-[#123d78] transition-all hover:bg-slate-100"
                        type="button"
                      >
                        Open Video Resource
                      </button>
                    ) : null}
                    {currentModuleAssessmentSlide ? (
                      <button
                        onClick={() => navigateToSlide(currentModuleAssessmentSlide.idx)}
                        className="rounded-full border border-white/18 bg-white/8 px-3 py-1.5 text-[11px] font-[800] text-white transition-all hover:bg-white/12"
                        type="button"
                      >
                        Open Quiz
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </aside>

        <div className="relative min-w-0 flex flex-1 flex-col overflow-hidden">
          <div className="shrink-0 border-b border-[#31598d] bg-[#1f4f8a] px-5 py-4 text-white md:px-7">
            <div className="flex items-center justify-between gap-4">
              {companyLogo && <img src={companyLogo} alt="Client logo" className="h-10 w-20 shrink-0 object-contain md:h-12 md:w-28" />}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[12px] font-semibold text-white/70">
                  <span className="truncate font-[900] text-white">{courseTitle}</span>
                  {currentModule?.title && currentModule.title !== courseTitle ? (
                    <>
                      <span>&gt;</span>
                      <span className="truncate">{currentModule.title}</span>
                    </>
                  ) : null}
                </div>
                <p className="mt-1 text-[18px] font-[900] tracking-tight">{currentModule?.title || shellPageTitle}</p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {/* Help Button */}
                <button
                  onClick={() => setShowHelpModal(true)}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/14 bg-white/8 px-3 text-[12px] font-[800] text-white/90 transition-all hover:bg-white/14"
                  type="button"
                  title="Help & Support"
                >
                  <HelpCircle className="h-4 w-4" />
                </button>

                {/* Utility menu dropdown */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setActiveUtilityPanel(activeUtilityPanel ? null : "discussion")}
                    className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/14 bg-white/8 px-3 text-[12px] font-[800] text-white/90 transition-all hover:bg-white/14"
                    title="Tools & Resources"
                  >
                    <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 5v.01M12 12v.01M12 19v.01M12 6a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2zm0 7a1 1 0 110-2 1 1 0 010 2z" /></svg>
                  </button>
                </div>

                <button
                  onClick={onClose}
                  className="inline-flex h-10 items-center gap-2 rounded-lg border border-white/14 bg-white/8 px-3 text-[12px] font-[800] text-white/90 transition-all hover:bg-white/14"
                  type="button"
                  title="Exit Preview"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {activeUtilityPanel && (
            <div className="shrink-0 border-b border-[#d7e1ee] bg-[#f0f5fc] px-6 py-3">
              <div className="mx-auto max-w-[900px]">
                <div className="flex items-center justify-between mb-2">
                  <p className="text-[12px] font-[900] uppercase tracking-[0.12em] text-[#3a5a8a]">
                    {activeUtilityPanel === "discussion" ? "Discussion" : activeUtilityPanel === "glossary" ? "Glossary" : "Settings"}
                  </p>
                  <button type="button" onClick={() => setActiveUtilityPanel(null)} className="p-1 text-[#5f7b9e] hover:bg-white/40 hover:text-[#123d78] rounded">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <p className="text-[12px] leading-relaxed text-[#4a6585]">
                  {activeUtilityPanel === "discussion"
                    ? "Discussion threads will be available when the course is published to your LMS. Learners can post questions, reply to peers, and interact with facilitators here."
                    : activeUtilityPanel === "glossary"
                      ? "The glossary will be auto-generated from key terms in the course content once published. Learners can search and browse definitions inline."
                      : "Playback settings such as narration speed, closed captions, font size adjustments, and accessibility preferences will be available in the published course."}
                </p>
              </div>
            </div>
          )}

          <div className="shrink-0 border-b border-[#d7e1ee] bg-white/80 px-4 py-2 backdrop-blur md:px-6">
            <div className="flex gap-4 items-center justify-start text-[12px]">
              <div className="flex items-center gap-1 text-[#5f7b9e]">
                <span className="font-[900]">{currentModuleCompletion}%</span>
                <span className="text-[11px]">Progress</span>
              </div>
              <div className="h-4 w-px bg-[#d8e2ef]"></div>
              <div className="flex items-center gap-1 text-[#5f7b9e]">
                <span className="font-[900]">{currentModuleSlides.filter((moduleSlide) => visited.has(moduleSlide.idx)).length}/{currentModuleSlides.length}</span>
                <span className="text-[11px]">Screens</span>
              </div>
              <div className="h-4 w-px bg-[#d8e2ef]"></div>
              <div className="flex items-center gap-1 text-[#5f7b9e]">
                <span className="font-[900]">{currentModuleObjectiveCount}</span>
                <span className="text-[11px]">Objectives</span>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto bg-[#eef3f9] px-5 py-6 md:px-8 md:py-8">

            <div className="learner-stage relative mx-auto max-w-[1600px] [perspective:2200px]">
              {showStageGlow && (
                <div
                  className="pointer-events-none absolute inset-x-10 top-10 z-0 h-24 rounded-full blur-3xl"
                  style={{
                    background: "rgba(148,163,184,0.24)",
                    animation: "flipchartStageGlow 520ms ease-out both",
                  }}
                />
              )}
              {showBinding && slide?.type !== "content" && (
                <div className="pointer-events-none absolute inset-x-12 top-1 z-20 hidden md:block">
                  <div className="mx-auto h-2 max-w-[980px] rounded-full bg-white/25" />
                  <div className="mx-auto mt-1 flex max-w-[900px] items-center justify-between px-10">
                    {Array.from({ length: 8 }).map((_, index) => (
                      <div
                        key={index}
                        className="h-6 w-4 rounded-b-full border-2 border-slate-300/80 border-t-0 bg-transparent"
                        style={{ boxShadow: "0 2px 4px rgba(15,23,42,0.12)" }}
                      />
                    ))}
                  </div>
                </div>
              )}
              <div
                key={`slide-anim-${currentSlide}-${flipStyle}`}
                className="relative z-10 [transform-style:preserve-3d]"
                style={{
                  animation: slideAnimationName
                    ? `${slideAnimationName} ${slideAnimationDuration}ms cubic-bezier(0.2, 0.88, 0.24, 1)`
                    : undefined,
                  transformOrigin: "top center",
                  willChange: slideMotion ? "transform, opacity" : undefined,
                }}
              >
                {renderSlide()}
              </div>
              <div className="pointer-events-none absolute bottom-[-18px] left-1/2 z-0 h-10 w-[82%] -translate-x-1/2 rounded-full bg-black/15 blur-2xl" />
              <div className="pointer-events-none absolute bottom-[-26px] left-1/2 z-0 h-6 w-[68%] -translate-x-1/2 rounded-full bg-black/20 blur-3xl" />
            </div>
          </div>

          {isCustomTrainer && avatarTrainerId && !standalone && customTrainerInfo?.animationMode !== "photos" ? (
            <TalkingVideoPanel
              trainerId={avatarTrainerId}
              trainerName={trainerName}
              narrations={narrationsForCourse}
              clips={talkingClips}
              onClip={(text, clip) => setTalkingClips((prev) => ({ ...prev, [text]: clip }))}
            />
          ) : null}
          <div className="bottom-toolbar shrink-0 border-t border-[#d7e1ee] bg-white/90 px-5 py-4 backdrop-blur md:px-7">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <button
                onClick={goPrev}
                disabled={currentSlide === 0}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-[#c9d8ea] bg-white px-5 text-[14px] font-semibold text-[#123d78] transition-all hover:bg-[#f7fbff] disabled:opacity-40"
                type="button"
              >
                <ChevronLeft className="h-4 w-4" /> Previous
              </button>

              <div className="flex flex-col items-center gap-2">
                <div className="slide-dot-nav flex items-center gap-1.5">
                  {currentModuleSlides.map((s) => (
                    <button
                      key={s.idx}
                      onClick={() => navigateToSlide(s.idx)}
                      aria-disabled={s.idx > furthestReachable}
                      className={`h-2.5 w-2.5 rounded-full transition-all ${s.idx > furthestReachable ? "cursor-not-allowed" : ""} ${s.idx === currentSlide ? "scale-125 bg-[#1d4f93]" : visited.has(s.idx) ? "bg-[#8ba8c9]" : "bg-[#d5deea]"}`}
                      type="button"
                    />
                  ))}
                </div>
                <span className="text-[12px] font-semibold text-[#5f7b9e]">Slide {currentSlide + 1} of {totalSlides} - Score {score.correct}/{score.total || 0}</span>
              </div>

              <div className="flex items-center gap-2.5 self-end lg:self-auto">
                {/* Quiz (hidden on the first slide so learners read the course first) */}
                {false ? (
                  <button
                    onClick={() => {
                      if (currentModuleAssessmentSlide) {
                        navigateToSlide(currentModuleAssessmentSlide.idx);
                      } else {
                        setActiveLearningTool(activeLearningTool === "quiz" ? null : "quiz");
                      }
                    }}
                    className={`inline-flex h-12 items-center justify-center gap-2 rounded-xl border px-4 text-[13px] font-semibold transition-all ${activeLearningTool === "quiz" || slide.type === "assessment" ? "border-[#1d4f93] bg-[#eef4ff] text-[#1d4f93]" : "border-[#c9d8ea] bg-white text-[#123d78] hover:bg-[#f7fbff]"}`}
                    type="button"
                    aria-label="Quiz"
                  >
                    <HelpCircle className="h-5 w-5" />
                    <span>Quiz</span>
                  </button>
                ) : null}

                {/* Explain */}
                {currentNarration && !hasAvatarVideoNarration ? (
                  <button
                    onClick={() => {
                      if (audioLoading) return;
                      const cachedUrl = getCachedAudio(currentSlide, currentNarration);
                      if (isPlaying) {
                        audioRef.current?.pause();
                        if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
                        setIsPlaying(false);
                        return;
                      }
                      // If we already have a cached URL for this slide, (re)create the element and play it.
                      if (cachedUrl) {
                        ensureMouthTrack(currentSlide, cachedUrl);
                        const audio = new Audio(cachedUrl);
                        wireAudio(audio);
                        audio.play().catch(() => {
                          // Autoplay/playback blocked — try a fresh fetch as fallback
                          void playNarration();
                        });
                        return;
                      }
                      void playNarration();
                    }}
                    className={`inline-flex h-12 items-center justify-center gap-2 rounded-xl border px-4 text-[13px] font-semibold transition-all ${isPlaying ? "border-[#1d4f93] bg-[#eef4ff] text-[#1d4f93]" : "border-[#c9d8ea] bg-white text-[#123d78] hover:bg-[#f7fbff]"}`}
                    type="button"
                    aria-label={audioLoading ? "Loading…" : isPlaying ? "Pause" : "Explain"}
                  >
                    {audioLoading ? (
                      <div className="h-5 w-5 rounded-full border-2 border-[#123d78]/30 border-t-[#123d78] animate-spin" />
                    ) : isPlaying ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
                    <span>{audioLoading ? "Loading…" : isPlaying ? "Pause" : "Explain"}</span>
                  </button>
                ) : null}

                {/* Voiceover toggle + language */}
                {currentNarration && (
                  <div className="inline-flex items-center gap-2 rounded-xl border-2 px-2 py-1 transition-all"
                    style={{
                      borderColor: muted ? "#c9d8ea" : "#1d4f93",
                      backgroundColor: muted ? "white" : "#eef4ff"
                    }}>
                    <button
                      onClick={handleToggleVoiceover}
                      className="inline-flex items-center gap-2 px-2 h-10 rounded-lg text-[12px] font-semibold transition-all"
                      style={{
                        color: muted ? "#123d78" : "#1d4f93",
                        backgroundColor: muted ? "transparent" : "#fff"
                      }}
                      type="button"
                      aria-label={muted ? "Turn voiceover on" : "Turn voiceover off"}
                      title={muted ? "Click to enable voice narration" : "Click to disable voice narration"}
                    >
                      {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-5 w-5 text-blue-600" />}
                      <span className="font-bold">{muted ? "Voice Off" : "Voice On"}</span>
                    </button>
                  </div>
                )}

                <button
                  onClick={handleToggleFullscreen}
                  className={`inline-flex h-12 items-center justify-center gap-2 rounded-xl border px-4 text-[13px] font-semibold transition-all ${isFullscreen ? "border-[#1d4f93] bg-[#eef4ff] text-[#1d4f93]" : "border-[#c9d8ea] bg-white text-[#123d78] hover:bg-[#f7fbff]"}`}
                  type="button"
                  aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                  title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                >
                  {isFullscreen ? <Minimize2 className="h-5 w-5" /> : <Maximize2 className="h-5 w-5" />}
                  <span>{isFullscreen ? "Exit Full Screen" : "Full Screen"}</span>
                </button>



                {pauseLocked ? (
                  <span data-testid="pause-countdown" className="mr-3 text-[14px] font-semibold text-[#1d4f93]">
                    {pauseSlide === currentSlide ? `Take a moment… ${Math.max(1, Math.ceil((pauseEndsAt - pauseNow) / 1000))} s` : "Take a moment…"}
                  </span>
                ) : null}
                {/* A course whose last screen is not a summary is completed from here. */}
                {currentSlide === totalSlides - 1 && totalSlides > 1 && slides[currentSlide]?.type !== "summary" && !isAssessmentLocked(currentSlide) ? (
                <button
                  onClick={() => { if (canCompleteCourse) setShowCompletion(true); }}
                  disabled={!canCompleteCourse}
                  title={canCompleteCourse ? undefined : "View every screen to complete the course"}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#1d4f93] whitespace-nowrap px-5 text-[14px] font-semibold text-white transition-all hover:bg-[#173f78] disabled:opacity-40 disabled:cursor-not-allowed"
                  type="button"
                >
                  Complete Course
                </button>
                ) : (
                <button
                  onClick={goNext}
                  disabled={currentSlide === totalSlides - 1 || isAssessmentLocked(currentSlide) || pauseLocked}
                  title={isAssessmentLocked(currentSlide) ? "Answer the question to continue" : pauseLocked ? "Take a moment first" : undefined}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#1d4f93] px-6 text-[14px] font-semibold text-white transition-all hover:bg-[#173f78] disabled:opacity-40 disabled:cursor-not-allowed"
                  type="button"
                >
                  Next <ChevronRight className="h-5 w-5" />
                </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* VideoTimelinePlacer overlay */}
      {showPlacer && (
        <VideoTimelinePlacer
          clips={localVideos.map(v => ({
            id: v.videoId,
            videoId: v.videoId,
            title: v.title,
            channelTitle: v.channelTitle,
            thumbnail: v.thumbnail,
            duration: v.duration,
            clipType: "all" as const,
            startTime: v.startTime,
            endTime: v.endTime,
            customName: v.customName || v.title,
            insertAfterModule: v.moduleTitle || "",
          }))}
          modules={modules.map(m => ({ title: m.title, sections: m.topics }))}
          courseDuration={courseDuration || "15min"}
          onUpdateClip={(id, updates) => {
            setLocalVideos(prev => prev.map(v =>
              v.videoId === id
                ? { ...v, moduleTitle: updates.insertAfterModule ?? v.moduleTitle }
                : v
            ));
          }}
          onRemoveClip={(id) => {
            setLocalVideos(prev => prev.filter(v => v.videoId !== id));
          }}
          onFinish={() => setShowPlacer(false)}
          onBack={() => setShowPlacer(false)}
        />
      )}

      {/* Floating Lesson Controls: design-phase only; exported/standalone courses use the Course Setup choices. */}
      {!standalone && (
        <PreviewActionBar
          highlightEnabled={highlightEnabled}
          highlightPalette={highlightPalette}
          flipStyle={flipStyle}
          onToggleHighlight={() => setHighlightEnabled(prev => !prev)}
          onSelectPalette={setHighlightPalette}
          onSelectFlipStyle={setFlipStyle}
          onPlaceVideos={unassignedCount > 0 ? () => setShowPlacer(true) : undefined}
          unassignedCount={unassignedCount}
        />
      )}

      <HelpModal
        isOpen={showHelpModal}
        onClose={() => setShowHelpModal(false)}
      />
    </div>
  );
};


/** A table of an uploaded document, drawn as a table: its first row is the header, as in the document. */
function DocumentTable({
  rows,
  color,
  contentStyle,
  highlight,
}: {
  rows: string[][];
  color: string;
  contentStyle: React.CSSProperties;
  highlight: { background: string; border: string; foreground: string } | null;
}) {
  const [head = [], ...body] = rows;
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const cellsOf = (row: string[]) => Array.from({ length: columns }, (_, i) => row[i] ?? "");
  return (
    <div
      className="min-w-0 flex-1 overflow-x-auto"
      style={{
        padding: "4px 8px",
        borderRadius: "10px",
        ...(highlight ? { background: highlight.background, boxShadow: `inset 4px 0 0 ${highlight.border}` } : {}),
      }}
    >
      <table className="w-full border-collapse" style={{ ...contentStyle, color: highlight ? highlight.foreground : color }}>
        <thead>
          <tr>
            {cellsOf(head).map((cell, i) => (
              <th key={i} className="border-b-2 px-2 py-1 text-left font-[800]" style={{ borderColor: "#1d4ed8" }}>{cell}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, r) => (
            <tr key={r} className="border-b border-[#c7d7f2]">
              {cellsOf(row).map((cell, i) => (
                <td key={i} className="px-2 py-1 align-top">{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
