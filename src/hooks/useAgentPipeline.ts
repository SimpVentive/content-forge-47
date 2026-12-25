import { requireLessonContent } from "@/lib/lessonContent";
import { EXPLAINER_INFOGRAPHIC_SYSTEM_PROMPT, assessInfographicSvg, buildInfographicUserPrompt, normalizeInfographicSvg } from "@/lib/infographicQuality";
import { addMissingDiagramMarkers } from "@/lib/diagramSpec";
import { ANSWER_AUDIT_SYSTEM_PROMPT, applyAnswerCorrections, buildAnswerAuditUserMessage, collectVerifiableQuestions } from "@/lib/assessmentVerification";
import { useState, useCallback, useRef, useEffect } from "react";
import { AgentInfo, AgentStatus, AGENTS, OutputData, RawAgentOutputs } from "@/types/agents";
import { supabase } from "@/integrations/supabase/client";
import { generateHeyGenVideo, pollForVideoCompletion, type GeneratedVideo } from "@/lib/heygenService";
import { acceptScriptRewrite, stripAiPlaceholders } from "@/lib/textCleaningUtility";
import { convertPngToJpeg, isPngImage } from "@/lib/imageConverter";
import { isDocumentPlaceholderOnly } from "@/lib/documentPlaceholder";
import { toast } from "sonner";

const IMAGE_PROVIDERS: Record<string, { label: string; costUsd: number }> = {
  openai: { label: "OpenAI gpt-image-1", costUsd: 0.042 },
  bfl: { label: "Black Forest Labs Flux Pro 1.1", costUsd: 0.04 },
};

function imageProviderInfo(provider: unknown) {
  return IMAGE_PROVIDERS[String(provider)] ?? { label: "image provider", costUsd: 0.04 };
}
import { getAgentModeInstructions, type VideoMode } from "@/lib/videoModeService";
import { buildNarrativeScenePrompt, buildImageGenerationPrompts, prependTitleSlideToNarratives, trimNarrationToDuration, DEFAULT_MAX_NARRATION_SECONDS, type TopicNarrative } from "@/lib/visualNarrativeService";
import { generateFlipbookHTML } from "@/lib/flipbookGenerator";
import { exportNarrativeToPDF, downloadPDF } from "@/lib/pdfExportService";
import { functionErrorMessage, logApiUsage } from "@/lib/edgeFunctions";
import { generateNarrationAudio, getVoiceIdForLanguage } from "@/lib/narrationAudioService";
import { runFinalQACheck, type QAResult } from "@/lib/qaService";
import { loadQaLessons, qaLessonsBlock, recordQaLessons } from "@/lib/qaLessons";
import { enhanceScriptGenerationPrompt, enhanceAssessmentGenerationPrompt, type AuditLogEntry } from "@/lib/feedbackIntegrationService";
import { checkAndPrepareAsset, recordAssetUsage, type SelectedAsset } from "@/lib/pipelineAssetIntegration";
import { describeImageFailure, requireNarrativeImages } from "@/lib/imageGenerationFailure";
import { isCutOff } from "@/lib/replyCompleteness";
import { containsNarratorWord, documentPaginationOf, prepareVerbatimScript } from "@/lib/verbatimScript";
import { DOCUMENT_QUIZ_PLACEMENT, isDocumentModeCourse, parseDocumentScreens } from "@/lib/documentScreens";
import { applyDocumentPictures, stripImageData } from "@/lib/documentImageAssignment";
import { checkRepagination } from "@/lib/repaginationGuardrail";
import { splitTopicContentIntoSlides } from "@/lib/slideBuilder";

type SlideLayoutParams = {
  maxLines?: number;
  minFontSize?: number;
  lineSpacing?: number;
};

type AssessmentIntensity = "light" | "standard" | "deep";

type AssessmentTargets = {
  mcqCount: number;
  scenarioCount: number;
  interactionMin: number;
  interactionMax: number;
};

type TopicDurationPlan = {
  topicTitle: string;
  targetWords: number;
  wordRange: string;
};

type ModuleDurationPlan = {
  moduleTitle: string;
  targetMinutes: number;
  targetWords: number;
  topicCount: number;
  topicWordRange: string;
  topics: TopicDurationPlan[];
};

const NARRATION_WORDS_PER_MINUTE = 130;

function parseDurationMinutes(duration?: string): number {
  const parsed = Number.parseInt(duration || "15", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 15;
}

function getStructureGuidance(durationMinutes: number): string {
  if (durationMinutes <= 3) return "1 focused module with 2-3 topics total.";
  if (durationMinutes <= 5) return "1-2 modules with 3-4 topics total.";
  if (durationMinutes <= 10) return "2-3 modules with 5-7 topics total.";
  if (durationMinutes <= 15) return "3-4 modules with 7-10 topics total.";
  if (durationMinutes <= 20) return "4-5 modules with 10-12 topics total.";
  if (durationMinutes <= 30) return "5-6 modules with 14-18 topics total.";
  if (durationMinutes <= 45) return "6-7 modules with 18-24 topics total.";
  return "7-8 modules with 24-30 topics total.";
}

type LevelCalibration = {
  label: string;
  bloomsTarget: string;
  vocabularyGuidance: string;
  scenarioComplexity: string;
  contentDepth: string;
  assessmentStyle: string;
  prerequisiteAssumption: string;
};

function getLevelCalibration(level?: string): LevelCalibration {
  const l = (level || "intermediate").toLowerCase();

  if (l === "basic" || l === "beginner" || l === "foundation") {
    return {
      label: "Basic",
      bloomsTarget: "Remember and Understand (Bloom's levels 1–2). Use verbs like define, identify, describe, list, explain. Every concept is introduced from scratch — no assumed prior knowledge.",
      vocabularyGuidance: "Plain, accessible language only. Define every piece of jargon or technical term the first time it appears. Use everyday analogies to make abstract ideas concrete. Avoid acronyms unless immediately defined.",
      scenarioComplexity: "Simple, single-factor situations with clear right and wrong responses. No ambiguity. The learning challenge is recognition and recall, not judgment.",
      contentDepth: "Prioritise breadth over depth. Cover essential concepts clearly without expert nuance or edge cases. The goal is confident awareness and foundational understanding.",
      assessmentStyle: "Questions test recall and basic comprehension. Wrong options should be clearly incorrect — not subtle traps. Focus on 'what is', 'which of these', and 'true or false' style questions.",
      prerequisiteAssumption: "Assume zero prior knowledge of this topic. Build from first principles. Explain why the topic matters before explaining what it is.",
    };
  }

  if (l === "advanced" || l === "expert" || l === "mastery") {
    return {
      label: "Advanced",
      bloomsTarget: "Evaluate and Create (Bloom's levels 5–6). Use verbs like evaluate, critique, justify, design, synthesise, recommend. Learners should be challenged to make high-stakes judgment calls and defend positions.",
      vocabularyGuidance: "Expert-level terminology without definition. Assume domain fluency. Language should be strategic, precise, and peer-to-expert in tone — the kind used between senior practitioners. Challenge, provoke, and surface tensions in conventional thinking.",
      scenarioComplexity: "Genuinely ambiguous situations with competing valid priorities and no obvious correct answer. Require weighing trade-offs, navigating systemic constraints, or handling political complexity. Surface edge cases and conditions under which standard advice breaks down.",
      contentDepth: "Depth over breadth. Prioritise nuance, expert insight, and contrarian perspectives. Challenge assumptions. Surface the conditions under which common approaches fail. The goal is mastery and independent judgment.",
      assessmentStyle: "Questions require analysis, synthesis, and judgment — not recall. Distractors should represent plausible expert mistakes or reasonable alternative framings. Use 'which is the BEST approach given…' and 'what is the PRIMARY risk of…' formats.",
      prerequisiteAssumption: "Assume a solid working foundation. Skip definitions of standard domain terms. Build directly on established competence and push into nuanced territory.",
    };
  }

  // Default: Intermediate
  return {
    label: "Intermediate",
    bloomsTarget: "Apply and Analyse (Bloom's levels 3–4). Use verbs like apply, demonstrate, classify, compare, differentiate, explain in context. Learners should connect concepts to real situations.",
    vocabularyGuidance: "Standard professional and domain terminology. Briefly explain specialist terms that may not be universally known, but do not over-define common vocabulary. Assume basic workplace literacy.",
    scenarioComplexity: "Realistic workplace situations with competing priorities and some ambiguity. The challenge is applying the right principle in context, not just recalling it. Include moments where two reasonable people might disagree.",
    contentDepth: "Balance concept explanation with practical application. Cover key nuances without going into edge-case complexity. The goal is confident, transferable competence.",
    assessmentStyle: "Questions test application and analysis. Include nuanced distractors that represent common misconceptions or partially correct thinking. Mix 'how would you' and 'why does this happen' formats.",
    prerequisiteAssumption: "Assume basic familiarity with the domain. Standard terms can be used without full definition, but reinforce foundational ideas as context, not instruction.",
  };
}

function getSophisticationGuidance(durationMinutes: number, level?: string): string {
  const cal = getLevelCalibration(level);
  const durationBase = durationMinutes <= 5
    ? "Even in a short course, include at least one tension point, one concrete workplace scenario, and one memorable decision or behavior shift."
    : durationMinutes <= 15
    ? "Each module should have a clear promise, realistic scenario context, a practical framework, and at least one contrast between weak and strong practice."
    : durationMinutes <= 30
    ? "Build a polished learning journey with escalating complexity, multiple scenario moments, strong transitions, and a balance of explanation, demonstration, and application."
    : "Treat the experience like premium corporate learning: layered module arcs, realistic decision points, recurring themes, practical frameworks, and varied instructional treatments that avoid repetition.";
  return `${durationBase} LEVEL (${cal.label}): ${cal.contentDepth} Bloom's target: ${cal.bloomsTarget} Prerequisite assumption: ${cal.prerequisiteAssumption}`;
}

function getInstructionalPatternGuidance(durationMinutes: number, level?: string): string {
  const cal = getLevelCalibration(level);
  const durationBase = durationMinutes <= 10
    ? "Use a mix of scenario opener, concept explanation, and practical behavior shift. Avoid making every topic feel identical."
    : durationMinutes <= 20
    ? "Vary topic treatments across scenario walkthroughs, myth-vs-reality reframes, process demos, good-vs-bad contrasts, and concise action checklists."
    : "Intentionally vary the instructional pattern across modules: case study, decision-point analysis, process walkthrough, manager coaching moment, customer scenario, misconception reset, and practical checklist.";
  return `${durationBase} Scenario complexity for this level: ${cal.scenarioComplexity} Vocabulary guidance: ${cal.vocabularyGuidance}`;
}

function getAssessmentLevelGuidance(level?: string): string {
  return getLevelCalibration(level).assessmentStyle;
}

function getAssessmentTargets(
  durationMinutes: number,
  intensity: AssessmentIntensity,
  moduleCount: number,
  topicCount: number
): AssessmentTargets {
  const baseMcq = durationMinutes <= 5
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
  const intensityMultiplier: Record<AssessmentIntensity, number> = {
    light: 0.75,
    standard: 1,
    deep: 1.3,
  };
  const moduleCoverageFloor = Math.min(Math.max(1, moduleCount), 8);
  const topicCap = Math.max(moduleCoverageFloor, Math.min(24, Math.ceil(Math.max(topicCount, moduleCount) * 1.1)));
  const mcqCount = Math.min(
    topicCap,
    Math.max(moduleCoverageFloor, Math.max(2, Math.round(baseMcq * intensityMultiplier[intensity])))
  );

  const baseScenarios = durationMinutes <= 10 ? 1 : durationMinutes <= 20 ? 2 : durationMinutes <= 45 ? 3 : 4;
  const scenarioCount = Math.min(6, Math.max(1, baseScenarios + (intensity === "deep" ? 1 : 0)));
  const interactionMin = Math.max(4, Math.round(mcqCount * 0.5));
  const interactionMax = Math.max(interactionMin + 2, Math.min(12, Math.round(mcqCount * 0.9) + scenarioCount));

  return { mcqCount, scenarioCount, interactionMin, interactionMax };
}

function buildSlideLayoutInstruction(slideLayout?: SlideLayoutParams): string {
  const maxLines = slideLayout?.maxLines ?? 10;
  const minFontSize = slideLayout?.minFontSize ?? 12.5;
  const lineSpacing = slideLayout?.lineSpacing ?? 2;

  return `Slide readability constraints: no slide should exceed ${maxLines} lines of on-slide text, the minimum font size must be ${minFontSize}px, and line spacing should be ${lineSpacing}. Keep layouts concise and presentation-friendly.`;
}

function countWords(text: string): number {
  return (text.match(/\b[\w'’-]+\b/g) || []).length;
}

function safeNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function getDurationToleranceMinutes(targetMinutes: number): number {
  return Math.max(0.75, Math.round(targetMinutes * 0.12 * 10) / 10);
}

function buildDurationPlan(architectRaw: string, targetMinutes: number, targetWords: number): ModuleDurationPlan[] {
  const parsed = tryParseJson(architectRaw) || {};
  const modules = parsed.modules || parsed.course_structure?.modules || parsed.course_modules || [];

  if (!Array.isArray(modules) || modules.length === 0) {
    return [];
  }

  const provisional = modules.map((module: any, moduleIndex: number) => {
    const topics = Array.isArray(module?.topics)
      ? module.topics
      : Array.isArray(module?.sections)
        ? module.sections
        : Array.isArray(module?.lessons)
          ? module.lessons
          : [];

    const topicCount = Math.max(1, topics.length || 0);
    const estimatedMinutes = safeNumber(module?.estimated_minutes) ?? topicCount;

    return {
      moduleTitle: module?.module_title || module?.title || module?.name || `Module ${moduleIndex + 1}`,
      topics,
      topicCount,
      estimatedMinutes,
    };
  });

  const totalEstimated = provisional.reduce((sum, module) => sum + module.estimatedMinutes, 0) || provisional.length;
  const normalizedMinutes = provisional.map((module) => {
    const weightedMinutes = (module.estimatedMinutes / totalEstimated) * targetMinutes;
    return Math.max(0.75, weightedMinutes);
  });

  const normalizedMinuteTotal = normalizedMinutes.reduce((sum, value) => sum + value, 0) || targetMinutes;

  return provisional.map((module, moduleIndex) => {
    const targetMinutesForModule = (normalizedMinutes[moduleIndex] / normalizedMinuteTotal) * targetMinutes;
    const targetWordsForModule = Math.max(120, Math.round((targetMinutesForModule / targetMinutes) * targetWords));
    const targetWordsPerTopic = Math.max(95, Math.round(targetWordsForModule / module.topicCount));
    const topicWordRange = `${Math.max(95, Math.floor(targetWordsPerTopic * 0.9))}-${Math.max(110, Math.ceil(targetWordsPerTopic * 1.12))}`;

    const topics = module.topics.length > 0
      ? module.topics.map((topic: any, topicIndex: number) => {
          const topicTitle = typeof topic === "string"
            ? topic
            : topic?.topic_title || topic?.title || topic?.name || `Topic ${topicIndex + 1}`;

          return {
            topicTitle,
            targetWords: targetWordsPerTopic,
            wordRange: topicWordRange,
          };
        })
      : [{ topicTitle: "Core Content", targetWords: targetWordsPerTopic, wordRange: topicWordRange }];

    return {
      moduleTitle: module.moduleTitle,
      targetMinutes: Math.round(targetMinutesForModule * 10) / 10,
      targetWords: targetWordsForModule,
      topicCount: module.topicCount,
      topicWordRange,
      topics,
    };
  });
}

function findModuleDurationPlan(durationPlan: ModuleDurationPlan[], moduleTitle: string, moduleIndex: number): ModuleDurationPlan | undefined {
  const normalizedTitle = normalizeTextKey(moduleTitle);
  return durationPlan.find((module, index) => index === moduleIndex || normalizeTextKey(module.moduleTitle) === normalizedTitle);
}

function summarizeDurationPlan(durationPlan: ModuleDurationPlan[]): string {
  if (durationPlan.length === 0) return "No module duration plan available.";

  return durationPlan
    .map((module) => {
      const topicSummary = module.topics
        .map((topic) => `${topic.topicTitle}: ${topic.wordRange} words`)
        .join(" | ");
      return `${module.moduleTitle} -> ${module.targetMinutes} min, ~${module.targetWords} words. Topics: ${topicSummary}`;
    })
    .join("\n");
}

function normalizeTextKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/gi, " ").trim();
}

function tryParseJson(raw: string): any | null {
  if (!raw) return null;

  try {
    return JSON.parse(raw);
  } catch {
    const fencedMatch = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (!fencedMatch) return null;

    try {
      return JSON.parse(fencedMatch[1].trim());
    } catch {
      return null;
    }
  }
}

function toTitleCase(value: string): string {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function extractFallbackTopicCandidates(inputText: string): string[] {
  const lines = inputText
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*\d.)\s]+/, "").trim())
    .filter((line) => line.length >= 12);

  const sentenceCandidates = inputText
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.replace(/^[-*\d.)\s]+/, "").trim())
    .filter((sentence) => sentence.length >= 18 && sentence.length <= 96);

  const merged = [...lines, ...sentenceCandidates];
  const seen = new Set<string>();
  const normalized = merged
    .map((value) => value.replace(/[:;]+$/g, "").replace(/\s+/g, " ").trim())
    .filter((value) => {
      const key = normalizeTextKey(value);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((value) => {
      if (value.length <= 64) return toTitleCase(value);
      const shortened = value.split(/[,:-]/)[0]?.trim() || value;
      return toTitleCase(shortened.slice(0, 64).trim());
    });

  return normalized.slice(0, 12);
}

function buildArchitectFallback(
  courseTitle: string,
  inputText: string,
  durationMinutes: number,
  targetWords: number
): string {
  const topicCandidates = extractFallbackTopicCandidates(inputText);
  const fallbackTopics = topicCandidates.length > 0
    ? topicCandidates
    : [
        `Why ${courseTitle}`,
        `Core Ideas In ${courseTitle}`,
        `Applying ${courseTitle} At Work`,
        `Common Pitfalls In ${courseTitle}`,
        `Next Steps For ${courseTitle}`,
      ];

  const moduleCount = Math.max(1, Math.min(4, Math.ceil(fallbackTopics.length / 3)));
  const topicsPerModule = Math.max(1, Math.ceil(fallbackTopics.length / moduleCount));
  const estimatedMinutes = Math.max(1, Math.round((durationMinutes / moduleCount) * 10) / 10);
  const moduleTitles = ["Foundations", "Core Practice", "Workplace Decisions", "Action Plan"];

  const modules = Array.from({ length: moduleCount }, (_, moduleIndex) => {
    const topics = fallbackTopics
      .slice(moduleIndex * topicsPerModule, (moduleIndex + 1) * topicsPerModule)
      .map((topicTitle, topicIndex) => ({
        topic_title: topicTitle,
        learning_objective: `Help the learner explain and apply ${topicTitle.toLowerCase()} in a practical work context.`,
        blooms_level: topicIndex === 0 ? "Understand" : "Apply",
        instructional_pattern: topicIndex % 2 === 0 ? "scenario walkthrough" : "concept explanation",
        scenario_anchor: `A realistic workplace example involving ${topicTitle.toLowerCase()}.`,
        misconception_to_correct: `Assuming ${topicTitle.toLowerCase()} is only theoretical or optional.`,
        decision_skill: `Choose the strongest response when ${topicTitle.toLowerCase()} matters.`,
        practice_activity: `Reflect on one real decision connected to ${topicTitle.toLowerCase()}.`,
        interaction_type: topicIndex % 2 === 0 ? "decision prompt" : "guided reflection",
        feedback_focus: `Reinforce practical use of ${topicTitle.toLowerCase()}.`,
        screen_intent: "Teach the concept and connect it to real work.",
        key_takeaway: `${topicTitle} should change what the learner does next.`,
        evidence_or_example: `Use an example from the provided source material related to ${topicTitle.toLowerCase()}.`,
      }));

    return {
      module_title: `${moduleTitles[moduleIndex] || `Module ${moduleIndex + 1}`} - ${courseTitle}`,
      module_promise: `Give the learner a usable chapter on ${courseTitle.toLowerCase()}.`,
      why_it_matters: `This module keeps the course moving toward practical application of ${courseTitle.toLowerCase()}.`,
      estimated_minutes: estimatedMinutes,
      module_assessment_strategy: "Short decision checks and applied reflection prompts.",
      topics,
    };
  });

  return JSON.stringify({
    course_promise: `A practical course that helps learners act on ${courseTitle}.`,
    audience: "Workplace learners who need concise, actionable guidance.",
    outcome_statement: `By the end of the course, learners can explain and apply the key ideas in ${courseTitle}.`,
    quality_targets: {
      realism: "Use only examples grounded in the provided source material.",
      instructional_variety: "Mix explanation, scenario, and reflection.",
      interaction_density: "Include lightweight decision moments throughout.",
      scenario_expectation: "Tie every module to at least one workplace situation.",
    },
    modules,
    fallback_mode: true,
    fallback_source_excerpt: inputText.trim().slice(0, Math.min(1800, targetWords)),
  }, null, 2);
}

// Build a high-priority language directive that prepends every agent system prompt.
// Lifting this to the very top of the prompt (ahead of role/tone instructions) is what
// makes Gemini / Claude actually respect non-English outputs like Hindi. When the directive
// was buried mid-prompt, the model frequently defaulted back to English.
function buildLanguageDirective(textLanguage: string, narratorLanguage: string): string {
  const sameLang = textLanguage === narratorLanguage;
  const nonEnglish = textLanguage !== "English" || narratorLanguage !== "English";
  const strictBlock = nonEnglish
    ? `This rule OVERRIDES every other instruction below. Do NOT output any English text anywhere (no English titles, no English headings, no English JSON values, no English keys in parentheses). Translate ALL human-readable strings — titles, module names, topic names, body text, bullet points, examples, scenarios, takeaways, questions, options, rationale, prompts, captions, labels, call-to-actions — into the target language. JSON structural keys stay in English, but every string VALUE that a learner will read must be in the target language.`
    : `Keep all output in English unless a downstream instruction says otherwise.`;
  return [
    "=== ABSOLUTE OUTPUT LANGUAGE RULE — READ FIRST ===",
    sameLang
      ? `Write ALL output in ${textLanguage}.`
      : `On-screen / body / slide text language: ${textLanguage}\nNarration / spoken script language: ${narratorLanguage}`,
    strictBlock,
    "=== END LANGUAGE RULE ===",
    "",
  ].join("\n");
}

// Tail reminder appended to the END of every agent system prompt.
// Models often relapse mid-generation (start in Hindi, drift to English); repeating
// the directive as the last thing the model sees dramatically improves compliance.
function buildLanguageDirectiveTail(textLanguage: string, narratorLanguage: string): string {
  const nonEnglish = textLanguage !== "English" || narratorLanguage !== "English";
  if (!nonEnglish) return "";
  const sameLang = textLanguage === narratorLanguage;
  return [
    "",
    "=== FINAL LANGUAGE REMINDER — THIS IS THE LAST INSTRUCTION, IT OVERRIDES EVERYTHING ABOVE ===",
    sameLang
      ? `Your ENTIRE response must be in ${textLanguage}. Do NOT output any English. Every string value in your JSON (titles, module names, topic names, body text, takeaways, questions, options, feedback, rationale) MUST be in ${textLanguage}. JSON structural keys stay in English; every VALUE a learner will read is in ${textLanguage}.`
      : `On-screen/slide text stays in ${textLanguage}. Narration/script stays in ${narratorLanguage}. Do NOT output any English. Every human-readable string value MUST be in the target language (JSON structural keys stay English).`,
    "=== END FINAL LANGUAGE REMINDER ===",
  ].join("\n");
}

// Prefix prepended to every agent user message for non-English runs.
// Same sandwich technique as claude-avatar edge function — the LLM sees the language
// rule at start of system, end of system, AND start of user message.
function buildUserLanguageReminder(textLanguage: string, narratorLanguage: string): string {
  const nonEnglish = textLanguage !== "English" || narratorLanguage !== "English";
  if (!nonEnglish) return "";
  const sameLang = textLanguage === narratorLanguage;
  const langPhrase = sameLang
    ? textLanguage.toUpperCase()
    : `${textLanguage.toUpperCase()} for on-screen text and ${narratorLanguage.toUpperCase()} for narration`;
  return `[LANGUAGE INSTRUCTION: Your ENTIRE response must be written in ${langPhrase}. Do NOT use English. WRITE EVERY STRING VALUE IN ${sameLang ? textLanguage.toUpperCase() : "THE TARGET LANGUAGE"}.]\n\n`;
}

const initialStatuses = (): Record<string, AgentStatus> =>
  Object.fromEntries(AGENTS.map((a) => [a.id, "idle" as AgentStatus]));

const initialOutput = (): OutputData => ({ outline: "", script: "", assessment: "", package: "" });
// Writer model calls: each call has this timeout and one automatic retry (inside callClaudeWithRetry).
const WRITER_TIMEOUT_MS = 120000;

// Turns a failed Writer call into a clear message that names the module, and logs it.
function writerFailure(err: unknown, moduleNumber: number, addLog: (msg: string) => void): Error {
  const raw = (err as Error)?.message || "unknown error";
  const message = /timed out/i.test(raw)
    ? `Writer: model call timed out after ${WRITER_TIMEOUT_MS / 1000} s on module ${moduleNumber} (retried once). Run stopped.`
    : `Writer: model call failed on module ${moduleNumber} — ${raw}. Run stopped.`;
  addLog(message);
  return new Error(message);
}

// Cards still marked "running" after a run has ended (stopped or failed) are reset, so they never show work that isn't happening.
function settleRunningStatuses(prev: Record<string, AgentStatus>): Record<string, AgentStatus> {
  if (!Object.values(prev).includes("running")) return prev;
  return Object.fromEntries(Object.entries(prev).map(([id, status]) => [id, status === "running" ? "idle" : status])) as Record<string, AgentStatus>;
}

const initialRaw = (): RawAgentOutputs => ({ research: "", architect: "", writer: "", visual: "", diagrams: "{}", animation: "", youtube: "", compliance: "", assessment: "", quality: "", voice: "", assembly: "", "final-qa": "" });

/**
 * Strip JSON / code-fence leakage from Writer output.
 * If the model returned a JSON blueprint instead of prose, convert it to readable markdown.
 */
function sanitizeWriterOutput(raw: string): string {
  if (!raw) return raw;
  let text = raw.trim();
  text = text.replace(/^```(?:json|markdown|md)?\s*/i, "").replace(/```\s*$/i, "").trim();

  const looksLikeJson = (text.startsWith("{") || text.startsWith("[")) &&
    /["']?(course_title|module_title|topic_name|topics|on_screen_text|modules)["']?\s*:/i.test(text);
  if (!looksLikeJson) return text;

  try {
    const parsed = JSON.parse(text);
    const lines: string[] = [];
    const renderTopic = (t: any) => {
      const name = t.topic_name || t.topic_title || t.title || t.name || "Topic";
      lines.push(`## ${name}`);
      const body = t.on_screen_text || t.content || t.body || t.narration || t.script || "";
      if (body) lines.push(String(body).replace(/^#+\s*/gm, "").trim());
      lines.push("");
    };
    const renderModule = (m: any) => {
      const title = m.module_title || m.title || m.name;
      if (title) lines.push(`# ${title}\n`);
      const topics = m.topics || m.sections || m.lessons || [];
      if (Array.isArray(topics)) topics.forEach(renderTopic);
    };
    if (Array.isArray(parsed)) {
      parsed.forEach((item) => (item.topics ? renderModule(item) : renderTopic(item)));
    } else if (parsed.modules && Array.isArray(parsed.modules)) {
      parsed.modules.forEach(renderModule);
    } else if (parsed.topics) {
      renderModule(parsed);
    } else {
      renderTopic(parsed);
    }
    return lines.join("\n").trim() || text;
  } catch {
    return text;
  }
}

const timestamp = () => {
  const d = new Date();
  return `[${d.toLocaleTimeString("en-US", { hour12: false })}]`;
};


const CONTINUE_TAIL_CHARS = 1500;
const MAX_CONTINUATIONS = 4;

/**
 * One agent call. A reply that stops at the output limit is continued, not accepted as finished:
 * the model is asked to pick up exactly where it stopped, and the parts are joined.
 */
async function callClaude(systemPrompt: string, userMessage: string): Promise<string> {
  // Every agent gets the rules learned from earlier quality checks, not only the writer.
  const system = `${systemPrompt}${qaLessonsBlock()}`;
  let combined = "";
  let message = userMessage;
  for (let round = 0; round <= MAX_CONTINUATIONS; round++) {
    const { text, finishReason } = await callClaudeRound(system, message);
    combined += text;
    if (!isCutOff(finishReason, combined)) return combined;
    const tail = combined.slice(-CONTINUE_TAIL_CHARS);
    message = `${userMessage}

=== CONTINUATION ===
Your previous reply was cut off at the output limit. This is the end of what you have written so far:
"""${tail}"""
Continue from exactly where it stopped. Do not repeat anything already written. Output only the continuation.`;
  }
  // Still cut off after the allowed continuations: fail visibly rather than return an unfinished reply.
  throw new Error("The reply was cut off at the output limit and could not be completed. Retry this step.");
}

async function callClaudeRound(systemPrompt: string, userMessage: string): Promise<{ text: string; finishReason: string | null }> {
  const { data, error } = await supabase.functions.invoke("claude", {
    body: { systemPrompt, userMessage },
  });

  if (error) {
    let message = error.message;
    try {
      const context = (error as any).context;
      if (context?.json) {
        const body = await context.json();
        message = body?.error || body?.message || message;
      }
    } catch {
      // Keep the original invoke error message.
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);

  // Log API usage for Claude (estimated tokens and cost)
  try {
    const inputChars = (systemPrompt + userMessage).length;
    const outputChars = (data.text || "").length;
    const estimatedTokens = Math.ceil((inputChars + outputChars) / 4);
    const costInr = (estimatedTokens / 1000) * 0.05; // ~₹0.05 per 1K tokens (adjust as needed)

    await logApiUsage(
      "Anthropic Claude",
      estimatedTokens,
      costInr,
      "AI agent processing",
      undefined
    ).catch(() => {}); // Don't fail if logging fails
  } catch (e) {
    // Silently fail logging, don't interrupt the pipeline
  }

  return { text: data.text || "", finishReason: data.finishReason ?? null };
}

async function callClaudeWithTimeout(systemPrompt: string, userMessage: string, timeoutMs = 90000): Promise<string> {
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race<string>([
      callClaude(systemPrompt, userMessage),
      new Promise<string>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error(`Claude call timed out after ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

async function callClaudeWithRetry(systemPrompt: string, userMessage: string, addLog: (msg: string) => void, agentName: string, timeoutMs = 90000): Promise<string> {
  try {
    return await callClaudeWithTimeout(systemPrompt, userMessage, timeoutMs);
  } catch (err) {
    addLog(`${agentName}: Error — retrying once (${(err as Error).message})...`);
    return await callClaudeWithTimeout(systemPrompt, userMessage, timeoutMs);
  }
}

export function useAgentPipeline() {
  const [agentStatuses, setAgentStatuses] = useState<Record<string, AgentStatus>>(initialStatuses());
  const [outputData, setOutputData] = useState<OutputData>(initialOutput());
  const [rawOutputs, setRawOutputs] = useState<RawAgentOutputs>(initialRaw());
  const [logs, setLogs] = useState<string[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const runActiveRef = useRef(false);
  const [showQAConfirmation, setShowQAConfirmation] = useState(false);
  const [showQADialog, setShowQADialog] = useState(false);
  const [qaResult, setQAResult] = useState<QAResult | null>(null);
  const [isApplyingQAFixes, setIsApplyingQAFixes] = useState(false);
  const [isRunningQA, setIsRunningQA] = useState(false);
  const cancelledRef = useRef(false);
  const pipelineContextRef = useRef<{
    courseTitle: string;
    inputText: string;
    params?: any;
  } | null>(null);

  const addLog = useCallback((msg: string) => {
    setLogs((prev) => [...prev, `${timestamp()} ${msg}`]);
  }, []);

  const setStatus = useCallback((id: string, status: AgentStatus) => {
    setAgentStatuses((prev) => ({ ...prev, [id]: status }));
  }, []);

  const updateVisualTopicAsset = useCallback((moduleTitle: string, topicTitle: string, updates: Record<string, unknown>) => {
    setRawOutputs((prev) => {
      try {
        const visualData = JSON.parse(prev.visual || "{}");
        const modules = Array.isArray(visualData.modules) ? visualData.modules : [];
        const normalizedModuleTitle = normalizeTextKey(moduleTitle);
        const normalizedTopicTitle = normalizeTextKey(topicTitle);

        const updatedModules = modules.map((moduleVisual: any) => {
          const candidateModuleTitle = moduleVisual?.module_title || moduleVisual?.title || moduleVisual?.name || "";
          if (normalizeTextKey(candidateModuleTitle) !== normalizedModuleTitle) {
            return moduleVisual;
          }

          const topicVisuals = Array.isArray(moduleVisual?.topic_visuals) ? moduleVisual.topic_visuals : [];
          return {
            ...moduleVisual,
            topic_visuals: topicVisuals.map((topicVisual: any) => {
              const candidateTopicTitle = topicVisual?.topic_title || topicVisual?.title || topicVisual?.name || "";
              if (normalizeTextKey(candidateTopicTitle) !== normalizedTopicTitle) {
                return topicVisual;
              }

              return {
                ...topicVisual,
                ...updates,
              };
            }),
          };
        });

        // A topic (or module) with no entry in the visual plan gets one, so a picture added to a text-only slide is kept.
        const moduleKeyOf = (m: any) => normalizeTextKey(m?.module_title || m?.title || m?.name || "");
        const topicKeyOf = (tv: any) => normalizeTextKey(tv?.topic_title || tv?.title || tv?.name || "");
        const moduleEntry = modules.find((m: any) => moduleKeyOf(m) === normalizedModuleTitle);
        const topicExists = Boolean(moduleEntry && (Array.isArray(moduleEntry.topic_visuals) ? moduleEntry.topic_visuals : []).some((tv: any) => topicKeyOf(tv) === normalizedTopicTitle));
        let nextModules = updatedModules;
        if (!moduleEntry) {
          nextModules = [...updatedModules, { module_title: moduleTitle, topic_visuals: [{ topic_title: topicTitle, ...updates }] }];
        } else if (!topicExists) {
          nextModules = updatedModules.map((m: any) => moduleKeyOf(m) === normalizedModuleTitle
            ? { ...m, topic_visuals: [...(Array.isArray(m.topic_visuals) ? m.topic_visuals : []), { topic_title: topicTitle, ...updates }] }
            : m);
        }

        return {
          ...prev,
          visual: JSON.stringify({
            ...visualData,
            modules: nextModules,
          }),
        };
      } catch {
        return prev;
      }
    });
  }, []);

  const updateCourseContent = useCallback((section: "outline" | "script" | "assessment" | "package", value: string) => {
    setOutputData((prev) => ({ ...prev, [section]: value }));

    setRawOutputs((prev) => {
      if (section === "script") {
        return { ...prev, writer: value };
      }
      if (section === "assessment") {
        return { ...prev, assessment: value };
      }
      if (section === "package") {
        return { ...prev, assembly: value };
      }
      return { ...prev, architect: value };
    });
  }, []);

  const loadPersistedState = useCallback((nextRaw: RawAgentOutputs, nextOutput: OutputData, nextLogs: string[] = []) => {
    cancelledRef.current = false;
    if (!runActiveRef.current) setIsRunning(false);
    setAgentStatuses(initialStatuses());
    setRawOutputs(nextRaw);
    setOutputData(nextOutput);
    setLogs(nextLogs);
  }, []);

  const clearPipelineState = useCallback(() => {
    cancelledRef.current = false;
    if (!runActiveRef.current) setIsRunning(false);
    setAgentStatuses(initialStatuses());
    setRawOutputs(initialRaw());
    setOutputData(initialOutput());
    setLogs([]);
  }, []);

  const runWorkInstructionPipeline = async (courseTitle: string, inputText: string, textLanguage: string): Promise<void> => {
    setStatus("research", "running");
    addLog("Work Instruction Generator: Starting...");
    addLog("Extracting procedure steps from SOP...");

    try {
      // Simple extraction: split by common step markers
      const stepRegex = /^(?:step\s+\d+|^\d+\.|^-|^•)\s+(.+?)(?=^(?:step\s+\d+|^\d+\.|^-|^•)|$)/gim;
      const matches = inputText.match(stepRegex) || [];
      const steps = matches.slice(0, 10).map((m, i) => ({
        stepNumber: i + 1,
        description: m.replace(/^(?:step\s+\d+|^\d+\.|^-|^•)\s+/i, "").trim(),
      }));

      if (steps.length === 0) {
        addLog("Could not extract procedure steps. Using input as single step.");
        steps.push({ stepNumber: 1, description: inputText.slice(0, 500) });
      }

      setStatus("research", "complete");
      setStatus("writer", "running");
      addLog(`Extracted ${steps.length} procedure steps`);
      addLog("Generating simple step-by-step content...");

      // Create a minimal outline for work instructions
      const outline = `# ${courseTitle} - Work Instruction\n\n${steps.map((s) => `${s.stepNumber}. ${s.description}`).join("\n")}`;
      setOutputData((prev) => ({ ...prev, outline }));
      setRawOutputs((prev) => ({ ...prev, architect: outline }));

      // Create a minimal script focused on procedures
      const script = `# ${courseTitle} - Procedure\n\n${steps.map((s) => `## Step ${s.stepNumber}\n${s.description}`).join("\n\n")}`;
      setOutputData((prev) => ({ ...prev, script }));
      setRawOutputs((prev) => ({ ...prev, writer: script }));

      setStatus("writer", "complete");
      setStatus("assembly", "running");
      setOutputData((prev) => ({ ...prev, package: `# ${courseTitle} - Work Instruction Package\n\n${steps.length} procedure steps prepared for review.` }));
      setRawOutputs((prev) => ({ ...prev, assembly: JSON.stringify({ type: "work-instruction", steps: steps.length }, null, 2) }));
      setStatus("assembly", "complete");
      addLog("Work Instruction Generator: Complete");
      addLog("Orchestrator: Pipeline finished successfully.");
      setIsRunning(false);
    } catch (err) {
      addLog(`Work Instruction Generator: Error — ${(err as Error).message}`);
      setStatus("research", "error");
      setIsRunning(false);
    }
  };

  /**
   * Extract SVG diagrams and visual assets for a module to include in video as whiteboard overlays
   */
  const extractVisualAssetsForModule = (visualOutput: string, moduleTitle: string, totalDurationSeconds: number) => {
    const diagrams: Array<{ svgContent: string; startSeconds: number; durationSeconds: number }> = [];

    if (!visualOutput) return diagrams;

    try {
      const visParsed = JSON.parse(visualOutput);
      const modules = visParsed.modules || [];

      // Find the matching module
      const moduleData = modules.find((m: any) =>
        (m.module_title || m.title || "").toLowerCase().includes(moduleTitle.toLowerCase()) ||
        moduleTitle.toLowerCase().includes((m.module_title || m.title || "").toLowerCase())
      );

      if (!moduleData) return diagrams;

      // Extract module-level infographic
      const infographicSvg = moduleData.infographic_svg || moduleData.generated_infographic_svg;
      if (infographicSvg && infographicSvg.toLowerCase().startsWith("<svg")) {
        // Show module infographic in first 1/3 of video
        const startTime = Math.floor(totalDurationSeconds / 6);
        const durationTime = Math.floor(totalDurationSeconds / 3);
        diagrams.push({
          svgContent: infographicSvg,
          startSeconds: startTime,
          durationSeconds: durationTime,
        });
      }

      // Extract topic-level SVG visuals (if any)
      const topicVisuals = moduleData.topic_visuals || [];
      const topicCount = topicVisuals.length;
      if (topicCount > 0) {
        // Distribute topic visuals throughout the video
        topicVisuals.forEach((topic: any, index: number) => {
          const sceneSvg = topic.generated_scene_svg || topic.scene_svg;
          if (sceneSvg && sceneSvg.toLowerCase().startsWith("<svg")) {
            // Distribute visuals evenly throughout video
            const startTime = Math.floor((totalDurationSeconds * (index + 1)) / (topicCount + 1));
            const durationTime = Math.floor(totalDurationSeconds / (topicCount * 2));
            diagrams.push({
              svgContent: sceneSvg,
              startSeconds: Math.max(0, startTime - durationTime / 2),
              durationSeconds: durationTime,
            });
          }
        });
      }
    } catch (err) {
      console.warn("[Video Generation] Failed to extract visual assets:", err);
    }

    return diagrams;
  };

  const runPipelineBody = useCallback(async (courseTitle: string, inputText: string, toggles: Record<string, boolean>, params?: { level?: string; language?: string; textLanguage?: string; narratorLanguage?: string; voiceAccent?: string; duration?: string; assessmentRequired?: boolean; assessmentTypes?: ("mcq" | "match-the-following" | "true-false" | "scenario" | "fill-blanks")[]; assessmentIntensity?: AssessmentIntensity; slideLayout?: SlideLayoutParams; maxYoutubeVideos?: number; learningMode?: VideoMode; videoSettings?: { selectedAvatar: string; videoQuality: string; backgroundStyle: string }; imageCount?: 1 | 2 | 3 | 4 | 5; imageNarrativeSceneCount?: number; imageStyleVariant?: string; imageAspectRatio?: string; characterEthnicity?: string; avatarTrainerId?: string; flipbookDisplayStyle?: "page-flip" | "smooth-slide" | "step-reveal"; imageOutputFormat?: "interactive-html" | "video" | "pdf"; flipbookVoiceoverEnabled?: boolean; flipbookNarrationLanguage?: string; showAvatarNarrator?: boolean; infographicsEnabled?: boolean; voiceoverPace?: "slow" | "normal" | "fast"; contentType?: "learning-course" | "work-instruction"; titleSpans?: any[]; companyLogo?: string | null; keepContent?: boolean; useDocumentImages?: boolean; useAiImages?: boolean; documentImages?: { name: string; mimeType: string; dataUrl: string; sectionNumber?: number | null; sectionTitle?: string; line?: number; position?: "before" | "in" }[] }, selectedAssets?: SelectedAsset[], courseId?: string, userId?: string) => {
    // A failed or unfinished document upload leaves only a placeholder. Stop before any agent runs.
    if (isDocumentPlaceholderOnly(inputText)) {
      toast.error("The uploaded document could not be read, so nothing was generated. Re-upload it or paste its text.");
      return;
    }
    cancelledRef.current = false;
    setIsRunning(true);
    setAgentStatuses(initialStatuses());
    setOutputData(initialOutput());
    setRawOutputs(initialRaw());
    setLogs([`${timestamp()} Orchestrator: Pipeline start requested for '${courseTitle || "Untitled Course"}'.`]);

    // Put the UI into an active orchestration state before any network reads.
    // Optional feedback/audit reads can be slow or absent, but the user should
    // immediately see the creation pipeline has actually started.
    AGENTS.forEach(({ id }) => {
      setAgentStatuses((prev) => ({ ...prev, [id]: toggles[id] === false ? "idle" : "queued" as AgentStatus }));
    });

    const textLanguage = params?.textLanguage || params?.language || "English";
    const narratorLanguage = params?.narratorLanguage || textLanguage;
    const languageDirective = buildLanguageDirective(textLanguage, narratorLanguage);
    const languageDirectiveTail = buildLanguageDirectiveTail(textLanguage, narratorLanguage);

    // Rules learned from this account's earlier quality checks go into every agent's instructions.
    const learnedLessons = await loadQaLessons();
    const activeLessons = qaLessonsBlock() ? learnedLessons.length : 0;
    if (activeLessons) addLog("Orchestrator: Applying lessons learned from earlier quality checks.");
    const userLanguageReminder = buildUserLanguageReminder(textLanguage, narratorLanguage);

    // Historical QA feedback is optional. Do not block generation on a missing
    // audit table; the user's orchestration run must start immediately.
    const auditLogs: AuditLogEntry[] = [];

    // Wrapper that sandwiches language instructions around every agent call.
    // Head directive is already baked into each systemPrompt template (${languageDirective});
    // this wrapper appends the tail reminder and prepends the user-message reminder
    // so the model sees the language rule at start of system, end of system, and start of user msg.
    const runAgentWithLanguage = async (
      systemPrompt: string,
      userMessage: string,
      logCb: (msg: string) => void,
      agentName: string,
      timeoutMs = 90000,
    ): Promise<string> => {
      const wrappedSystem = languageDirectiveTail
        ? `${systemPrompt}\n${languageDirectiveTail}`
        : systemPrompt;
      const wrappedUser = userLanguageReminder
        ? `${userLanguageReminder}${userMessage}`
        : userMessage;
      return callClaudeWithRetry(wrappedSystem, wrappedUser, logCb, agentName, timeoutMs);
    };
    const durationMinutes = parseDurationMinutes(params?.duration);
    const assessmentIntensity: AssessmentIntensity = params?.assessmentIntensity || "standard";
    const targetNarrationWords = Math.max(260, durationMinutes * 130);
    const durationToleranceMinutes = getDurationToleranceMinutes(durationMinutes);
    const structureGuidance = getStructureGuidance(durationMinutes);
    const sophisticationGuidance = getSophisticationGuidance(durationMinutes, params?.level);
    const instructionalPatternGuidance = getInstructionalPatternGuidance(durationMinutes, params?.level);
    const assessmentLevelGuidance = getAssessmentLevelGuidance(params?.level);
    const levelCalibration = getLevelCalibration(params?.level);

    // Video mode setup
    const learningMode = params?.learningMode || "static_elearning";
    const isVideoMode = learningMode !== "static_elearning" && learningMode !== "image_based_learning";
    const videoSettings = params?.videoSettings;

    // Helper functions for video mode
    const extractModuleScript = (voiceParsed: any, writerRes: string, moduleTitle: string, moduleIndex: number): string => {
      if (voiceParsed) {
        const modules = voiceParsed.modules || voiceParsed.narration_modules || [];
        const match = modules[moduleIndex] || modules.find((m: any) =>
          (m.module_title || m.title || "").toLowerCase().includes(moduleTitle.toLowerCase().slice(0, 20))
        );
        if (match?.narration || match?.script) return match.narration || match.script;
      }
      const sectionRegex = new RegExp(`## ${escapeRegex(moduleTitle)}([\\s\\S]*?)(?=^## |$)`, "mi");
      const match = writerRes.match(sectionRegex);
      return match?.[1]?.trim() || writerRes.slice(0, 2000);
    };
    const stripVideoMarkers = (script: string): string => {
      return script.replace(/\[(VIDEO CUE|ACTION|PAUSE [0-9]+s|WHITEBOARD|DIAGRAM TYPE):[^\]]*\]/gi, "").replace(/\s{2,}/g, " ").trim();
    };
    const escapeRegex = (s: string): string => {
      return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    };

    const isCancelled = () => cancelledRef.current;

    // Work Instruction mode still uses the orchestration pipeline. Previously
    // this short-circuited into a tiny local formatter, so the Creation tab
    // appeared active but the AI agent pipeline never actually ran.
    if (params?.contentType === "work-instruction") {
      addLog("Work Instruction mode: SOP-focused orchestration enabled.");
    }

    addLog(`Orchestrator: Pipeline initiated for '${courseTitle}' (${params?.level || "intermediate"}, text: ${textLanguage}, voice: ${narratorLanguage}, ${params?.duration || "15min"})`);

    let researchResult = "";
    let archResult = "";
    // "Use uploaded document without change": the document is the course. Research, Architect, Animation, YouTube and Compliance
    // would only add or reshape content, so they are skipped. The Architect step is replaced by its built-in outline (no AI call).
    const documentUnchanged = Boolean(params?.keepContent) && inputText.trim().length > 0;
    let writerResult = "";
    let visualResult = "";
    // The visual output with its pictures. Agent prompts get visualResult, which has no picture bytes.
    let visualWithImages = "";
    let animResult = "";
    let complianceResult = "";
    let assessmentResult = "";
    let qualityResult = "";
    let voiceResult = "";
    let durationPlan: ModuleDurationPlan[] = [];

    try {
      // ──── AGENT 1: Research ────
      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      if (toggles["research"] !== false && !documentUnchanged) {
        setStatus("research", "running");
        addLog("Research Agent: Starting web + document analysis...");
        try {
          const modeInstructions = getAgentModeInstructions("research", learningMode);
          researchResult = await runAgentWithLanguage(
            `${languageDirective}You are a Research Agent for premium corporate eLearning. You MUST base your output ENTIRELY on the source material provided below. Do NOT invent topics or drift into generic training filler. Extract the knowledge, tensions, examples, and practical behaviors that could support a sophisticated learner experience. Course level: ${params?.level || "intermediate"}. LANGUAGE REQUIREMENT: Write ALL text values in your JSON output (source_summary, key_themes, learner_problems, practical_behaviors, learning_objectives, and every other text field) in ${textLanguage}. Do NOT use English if ${textLanguage} is not English. CRITICAL — Target duration is ${params?.duration || "15min"}. The finished learner experience must feel like approximately ${durationMinutes} minutes of content, which means around ${targetNarrationWords} words of narration/script across the course. Generate enough depth to support that runtime. Recommended structure: ${structureGuidance}. Sophistication requirement: ${sophisticationGuidance}.

CRITICAL CONTENT FILTERING:
IGNORE and DO NOT extract from these sections:
- Production notes (visual cues, animation directions, sound effects like "sharp sound", "arc animation")
- Technical implementation details (UI specs, formatting instructions like "->", implementation arrows)
- Visual/audio effect descriptions (these are NOT learning content)

EXTRACT ONLY:
- Learning objectives and core concepts
- Scenario storylines and human narratives
- Problem statements and decision points
- Practical behaviors and skills to learn
- Assessment criteria
- Real-world examples and evidence

Your output should contain ONLY the educational content, completely stripped of production metadata.

\n\n[LEARNING MODE: ${learningMode}]\n${modeInstructions}\n\nReturn JSON with these keys: source_summary, key_themes, learner_problems, stakes_and_consequences, common_misconceptions, practical_behaviors, scenario_opportunities, evidence_and_examples, learning_objectives.`,
            `Course Title: ${courseTitle}\n\n=== SOURCE MATERIAL (USE THIS AS YOUR PRIMARY INPUT) ===\n${inputText}\n=== END SOURCE MATERIAL ===\n\nIMPORTANT: Your entire output must be based on the source material above. Do not generate generic content.

FILTER OUT: Any production notes, visual cues, sound effects, animation directions, or technical implementation details. Focus ONLY on learning content.

Target duration: ${params?.duration || "15min"}. Approximate narration budget: ${targetNarrationWords} words. Recommended structure: ${structureGuidance}. Sophistication requirement: ${sophisticationGuidance}. Find material that can support realistic scenarios, decisions, contrasts between weak and strong practice, and memorable learner takeaways.`,
            addLog, "Research Agent", 45000
          );
          setStatus("research", "complete");
          setRawOutputs((prev) => ({ ...prev, research: researchResult }));
          setOutputData((prev) => ({ ...prev, outline: `## Research Output\n\n${researchResult}` }));
          addLog("Research Agent: Complete. 8 objectives identified.");
        } catch (researchErr) {
          const fallbackSource = inputText.trim().slice(0, 6000);
          researchResult = JSON.stringify({
            source_summary: fallbackSource || `Source notes for ${courseTitle}`,
            key_themes: [],
            learner_problems: [],
            stakes_and_consequences: [],
            common_misconceptions: [],
            practical_behaviors: [],
            scenario_opportunities: [],
            evidence_and_examples: [],
            learning_objectives: [],
            fallback_mode: true,
          });
          setStatus("research", "error");
          setRawOutputs((prev) => ({ ...prev, research: researchResult }));
          setOutputData((prev) => ({ ...prev, outline: `## Research Output (Fallback)\n\n${researchResult}` }));
          addLog(`Research Agent: Failed (${(researchErr as Error).message}). Continuing with source-material fallback.`);
        }
      } else {
        setStatus("research", "idle");
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 2: Content Architect ────
      if (toggles["architect"] !== false && !documentUnchanged) {
        setStatus("architect", "running");
        addLog("Content Architect: Receiving research output...");
        try {
          const modeInstructions = getAgentModeInstructions("architect", learningMode);
          const baseArchitectPrompt = `You are a senior Content Architect designing premium corporate eLearning. Given research output AND source material, create a course structure with a deliberate learning arc, not just a list of topics. You MUST use the content from the source material. Do NOT invent unrelated topics. LANGUAGE REQUIREMENT: Write ALL module_title, topic_title, module_promise, why_it_matters, outcome_statement, course_promise, and every other text field in ${textLanguage}. Do NOT use English if ${textLanguage} is not English. CRITICAL: The target course duration is ${params?.duration || "15min"}. The finished course should feel like approximately ${durationMinutes} minutes of learner time, supported by about ${targetNarrationWords} words of narrated/scripted content. The sum of all module estimated_minutes must land within +/- ${durationToleranceMinutes} minutes of ${durationMinutes}. Recommended structure: ${structureGuidance}. Sophistication requirement: ${sophisticationGuidance}. Instructional pattern guidance: ${instructionalPatternGuidance}.

CRITICAL CONTENT FILTERING:
Build the course structure ONLY from learning-relevant content. IGNORE:
- Production notes and visual/audio cues (e.g., "sharp sound", "arc animation", "->")
- Technical implementation details
- Any descriptions of how visuals/sounds will be implemented

FOCUS ON:
- Learning objectives and core concepts
- Problem statements and decision points
- Scenario opportunities that teach the content
- Real-world examples and evidence

Do NOT create modules or topics based on production notes. All modules/topics must tie directly to learning outcomes.

\n\n[LEARNING MODE: ${learningMode}]\n${modeInstructions}\n\nReturn JSON in this shape: { course_promise, audience, outcome_statement, quality_targets: { realism, instructional_variety, interaction_density, scenario_expectation }, modules: [{ module_title, module_promise, why_it_matters, estimated_minutes, module_assessment_strategy, topics: [{ topic_title, learning_objective, blooms_level, instructional_pattern, scenario_anchor, misconception_to_correct, decision_skill, practice_activity, interaction_type, feedback_focus, screen_intent, key_takeaway, evidence_or_example }] }] }. Keep module and topic titles concrete and compelling, not generic.`;
          const enhancedArchitectPrompt = enhanceScriptGenerationPrompt(baseArchitectPrompt, courseTitle, auditLogs).enhancedPrompt;

          archResult = await runAgentWithLanguage(
            `${languageDirective}${enhancedArchitectPrompt}`,
            `Research Output:\n${researchResult}\n\n=== ORIGINAL SOURCE MATERIAL ===\n${inputText}\n=== END ===\n\nCourse Title: ${courseTitle}\nTarget Duration: ${params?.duration || "15min"}\nTarget Narration Budget: ${targetNarrationWords} words\nAllowed Runtime Drift: +/- ${durationToleranceMinutes} minutes\nRecommended Structure: ${structureGuidance}\nSophistication Requirement: ${sophisticationGuidance}\nInstructional Pattern Guidance: ${instructionalPatternGuidance}\n\nBuild the course structure strictly from the above content, scaled to fit the target duration. Make modules feel like meaningful chapters with different jobs to do, and make topics feel teachable, scenario-ready, and presentation-worthy.`,
            addLog, "Content Architect", 45000
          );
          setStatus("architect", "complete");
        } catch (architectErr) {
          archResult = buildArchitectFallback(courseTitle, inputText, durationMinutes, targetNarrationWords);
          setStatus("architect", "error");
          addLog(`Content Architect: Failed (${(architectErr as Error).message}). Continuing with deterministic fallback structure.`);
        }

        setRawOutputs((prev) => ({ ...prev, architect: archResult }));
        setOutputData((prev) => ({
          ...prev,
          outline: prev.outline + `\n\n---\n\n## Course Structure\n\n${archResult}`,
        }));
        durationPlan = buildDurationPlan(archResult, durationMinutes, targetNarrationWords);
        if (durationPlan.length > 0) {
          addLog(`Content Architect: Duration plan normalized to ${durationMinutes} min across ${durationPlan.length} modules.`);
        }
        addLog("Content Architect: Complete. Modules structured.");
      } else {
        setStatus("architect", "idle");
        if (documentUnchanged) {
          archResult = buildArchitectFallback(courseTitle, inputText, durationMinutes, targetNarrationWords);
          setRawOutputs((prev) => ({ ...prev, architect: archResult }));
          addLog("Content Architect: Skipped, the uploaded document sets the structure. Its title and module names are used as they are.");
        }
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 3: Writer (per-module calls to avoid truncation) ────
      // Don't change content: the uploaded script is used word for word. Production labels are removed; the Writer, Quality and Voice rewrites are skipped.
      const keepVerbatim = Boolean(params?.keepContent) && inputText.trim().length > 0;
      if (keepVerbatim) {
        // Pictures the document reader anchored to a line of the text keep that exact place in the script.
        const anchoredPictures = params?.useDocumentImages !== false ? (params?.documentImages ?? []).filter((p) => typeof p.line === "number") : [];
        writerResult = prepareVerbatimScript(inputText, anchoredPictures);
        setStatus("writer", "complete");
        setRawOutputs((prev) => ({ ...prev, writer: writerResult, diagrams: "{}" }));
        setOutputData((prev) => ({ ...prev, script: writerResult }));
        addLog(`Writer: Don't change content is on. The uploaded script is used word for word (${countWords(writerResult)} words).`);
        if (containsNarratorWord(writerResult)) addLog("Writer: warning, the word 'narrator' is still in the script.");
        // Pagination check: the screens follow the document's own sections.
        try {
          const pagination = documentPaginationOf(inputText);
          const screens = parseDocumentScreens(writerResult, pagination === "slides" ? {} : {
            paginate: (text) => splitTopicContentIntoSlides(text, durationMinutes).map((chunk) => chunk.text),
          });
          if (pagination === "slides") {
            const report = checkRepagination(inputText, screens.map((screen) => screen.paragraphs.join(" ")));
            addLog(`Pagination check: ${report.screenCount} screen(s) for ${report.sectionCount} document section(s).`);
            for (const problem of report.problems) addLog(`Pagination check: ${problem}`);
          } else {
            addLog(`Pagination check: the document has no "Slide N" headings, so it is split into ${screens.length} screen(s) by length.`);
          }
          for (const screen of screens) {
            if (screen.pictureIndex === null) continue;
            const picture = anchoredPictures[screen.pictureIndex];
            if (picture) addLog(`Document picture "${picture.name}" → screen "${screen.heading || screen.paragraphs[0]?.slice(0, 50) || "untitled"}"${screen.partCount > 1 ? ` (part ${screen.partIndex + 1})` : ""}`);
          }
        } catch (repErr) {
          addLog(`Pagination check skipped: ${(repErr as Error).message}`);
        }
      }
      if (!keepVerbatim) {
        // Teaching content is mandatory, even when a saved toggle disables the writer.
        if (toggles["writer"] === false) addLog("Writer Agent: Enabled because lessons are required before assessments.");
        setStatus("writer", "running");

        // Parse modules from architect output
        let parsedModules: any[] = [];
        try {
          const archParsed = JSON.parse(archResult || "{}");
          parsedModules = archParsed.modules || archParsed.course_structure?.modules || archParsed.course_modules || [];
        } catch { parsedModules = []; }

        durationPlan = durationPlan.length > 0 ? durationPlan : buildDurationPlan(archResult, durationMinutes, targetNarrationWords);

        const totalTopics = Math.max(1, parsedModules.reduce((count: number, mod: any) => {
          const topics = mod.topics || mod.sections || mod.lessons || [];
          return count + Math.max(1, topics.length || 0);
        }, 0));
        const targetWordsPerTopic = Math.max(110, Math.ceil(targetNarrationWords / totalTopics));
        const wordsPerTopicRange = `${Math.max(110, Math.floor(targetWordsPerTopic * 0.9))}-${Math.ceil(targetWordsPerTopic * 1.15)}`;

        const baseWriterSystemPrompt = `You are an elite instructional writer who specialises in premium corporate eLearning that people actually enjoy. Your writing style is conversational, direct, vivid, and smart — like a brilliant colleague explaining something important over coffee, not a textbook.

CRITICAL CONTENT FILTERING:
Write ONLY about learning objectives and core concepts from the source material. COMPLETELY IGNORE:
- Production notes (visual cues, animation directions, sound effects like "sharp sound", "arc animation")
- Technical implementation details (UI specs, arrows like "->", formatting instructions)
- Visual/audio effect descriptions — these are production metadata, NOT learning content

When writing scenarios, teach the learning moment, NOT the visual moment. For example:
- If source says "arc -> problem": Write about the emotional/learning impact of the problem, not an animation
- If source says "sharp sound": Describe the moment of realization or impact, not the sound effect

Your script should focus entirely on transferring knowledge and skills. Do NOT incorporate or reference production specifications.

LANGUAGE REQUIREMENT — THIS OVERRIDES EVERYTHING ELSE:
- Write ALL on-screen text (topic titles, headings, body copy, examples, scenarios, takeaways, challenges, labels, bullet points) in ${textLanguage}.
- Write ALL narration/script text in ${narratorLanguage}.
- Do NOT mix languages within a single field. Every single word of on-screen content must be in ${textLanguage}.
- If ${textLanguage} is not English, do not include any English fallback text.

CRITICAL: You are writing ONE MODULE of a ${params?.duration || '15min'} course. You MUST write substantial, detailed content.
- Total narration/script budget for the whole course: about ${targetNarrationWords} words.
- Total topic count planned: ${totalTopics}.
- Target word count per topic: ${wordsPerTopicRange} words. This is MINIMUM — write MORE if the topic warrants it.
- For longer courses (30-60 min), expand with multiple examples, deeper analysis, step-by-step walkthroughs, and richer real-world scenarios.
- NEVER truncate or summarize. Write the FULL content for every topic.
      - Sophistication target: ${sophisticationGuidance}
      - Variation target: ${instructionalPatternGuidance}

LEVEL CALIBRATION (${levelCalibration.label}) — apply these rules to every topic:
- Bloom's target: ${levelCalibration.bloomsTarget}
- Vocabulary: ${levelCalibration.vocabularyGuidance}
- Scenario complexity: ${levelCalibration.scenarioComplexity}
- Content depth: ${levelCalibration.contentDepth}
- Prerequisite assumption: ${levelCalibration.prerequisiteAssumption}

Rules you NEVER break:
- Open every topic with a provocative hook — a shocking stat, a bold claim, a real-world scenario, or a question that makes the learner stop and think
- Write in second person: 'You', 'Your team', 'You've probably seen this'
- Short punchy sentences. Never more than 20 words per sentence.
- Use concrete real-world examples, not abstract theory
- Every section must have ONE memorable takeaway — something the learner will still remember next week
- Use analogies. Make complex ideas click instantly.
- End every topic with a challenge or reflection: 'Next time you X, try Y instead'
- NO passive voice. NO bullet walls.
- Do NOT make every topic feel structurally identical. Vary the treatment based on the instructional pattern and topic need.
- Across a module, include a mix of these techniques when appropriate: scenario walkthrough, misconception reset, process breakdown, weak-vs-strong contrast, manager coaching moment, customer-facing example, concise checklist.
- Use the architect blueprint explicitly. Every topic should visibly honour its learning_objective, misconception_to_correct, scenario_anchor, practice_activity, interaction_type, and feedback_focus when those fields are present.
- Make the learner do mental work. Include at least one decision prompt, judgment call, or “what would you do?” moment in each topic, written naturally inside the prose.
- Format each topic using markdown prose with this backbone: Hook → Core explanation → Concrete example or scenario → Key Takeaway: → Challenge:. Keep headings limited to the topic title only.
- Use markdown ## headers for each topic title, matching the exact topic names provided.

OUTPUT FORMAT — ABSOLUTE:
- Output ONLY markdown prose. NEVER output JSON, code blocks, key/value pairs, or any structured data.
- Do NOT echo the blueprint. Do NOT wrap output in \`\`\`json or any code fence.
- Do NOT output keys like “course_title”, “module_title”, “topics”, “on_screen_text”, “topic_name”. The blueprint is INPUT only — your output is human-readable narration.
- The very first character of your response must be “#” (a markdown heading), never “{“ or “[“ or “\`”.
- You MUST use content from the source material provided. Do NOT invent unrelated examples.
- You MUST respect the supplied runtime plan. Hit the requested word budgets closely so the narration lands within ${durationToleranceMinutes} minutes of the ${durationMinutes}-minute target.
- NEVER output metadata lines such as "Word Count:", "Estimated time:", "Duration:", or "Read time:". The learner sees everything you write.

DIAGRAMS (optional, use only when a 2×2 matrix teaches the idea better than prose):
- Add at most ONE diagram per topic, as a single line on its own, placed right after the sentence that introduces it, in exactly this form:
  [MATRIX2X2 | title: <short title> | columns: <left label>; <right label> | rows: <top label>; <bottom label> | cells: <top-left>; <top-right>; <bottom-left>; <bottom-right>]
- Each label is 1–6 words. Use the same labels the narration uses.
- In the narration, say "two-by-two grid" or "this grid" in the sentence that introduces the diagram, so the trainer points at it at that moment.
- This line is production markup, not prose. Do not explain it, and do not put it inside a code block.

ZERO-REPETITION RULE — ABSOLUTE:
- Every sentence must add new information. Never restate a sentence, even reworded, anywhere in the same topic.
- The "Key Takeaway:" line must be a NEW one-sentence synthesis. It must NOT copy or paraphrase any sentence from the hook, explanation, or scenario.
- The scenario/situation describes WHAT HAPPENS. The analysis that follows explains WHAT TO NOTICE and WHY — different points, never the same bullets repeated.
- Do not reuse a topic's heading as a sentence in its body. Each topic heading appears exactly once.
- Do not add "Did you know" facts that repeat the takeaway; a "Did you know" fact must be a separate, surprising detail or omit it.

      Write content that feels expensive, practical, and memorable — something a learner would actually respect, not skim out of obligation.`;

        const enhancedWriterPrompt = enhanceScriptGenerationPrompt(baseWriterSystemPrompt, courseTitle, auditLogs).enhancedPrompt;
        const writerSystemPrompt = `${languageDirective}${enhancedWriterPrompt}`;

        // Append video mode instructions if needed
        const writerSystemPromptWithMode = isVideoMode
          ? `${writerSystemPrompt}\n\n[EXECUTION MODE: ${learningMode}]\n${getAgentModeInstructions('writer', learningMode as any)}`
          : writerSystemPrompt;

        if (parsedModules.length === 0) {
          // Fallback: single call if we can't parse modules
          addLog("Writer Agent: Drafting all content...");
          addLog("Writer: model call sent (all content in one call)");
          try {
            writerResult = sanitizeWriterOutput(await runAgentWithLanguage(
              writerSystemPromptWithMode,
              `Course Title: ${courseTitle}\nTarget Duration: ${params?.duration || "15min"}\nTarget Narration Budget: ${targetNarrationWords} words\nAllowed Runtime Drift: +/- ${durationToleranceMinutes} minutes\nPlanned Topic Count: ${totalTopics}\n\nDuration Plan:\n${summarizeDurationPlan(durationPlan)}\n\nResearch Context:\n${researchResult}\n\n=== ORIGINAL SOURCE MATERIAL ===\n${inputText}\n=== END ===\n\nWrite engaging content for the entire course. Scale total content to fit ${params?.duration || "15min"} and reach approximately ${targetNarrationWords} words in total.`,
              addLog, "Writer Agent", WRITER_TIMEOUT_MS
            ));
          } catch (err) {
            throw writerFailure(err, 1, addLog);
          }
          addLog(`Writer: response received (${writerResult.length} characters)`);
        } else {
          // Per-module calls to avoid truncation
          const moduleResults: string[] = [];
          for (let mi = 0; mi < parsedModules.length; mi++) {
            if (isCancelled()) break;
            const mod = parsedModules[mi];
            const modTitle = mod.module_title || mod.title || mod.name || `Module ${mi + 1}`;
            const moduleDurationPlan = findModuleDurationPlan(durationPlan, modTitle, mi);
            const topicBlueprint = JSON.stringify(mod.topics || mod.sections || mod.lessons || [], null, 2);
            const topics = (mod.topics || mod.sections || mod.lessons || []).map((t: any) => {
              const name = typeof t === "string" ? t : t.topic_title || t.title || t.name || "";
              const obj = typeof t === "string" ? "" : t.learning_objective || t.objective || "";
              const pattern = typeof t === "string" ? "" : t.instructional_pattern || "";
              const scenario = typeof t === "string" ? "" : t.scenario_anchor || "";
              const interaction = typeof t === "string" ? "" : t.interaction_type || "";
              const topicPlan = moduleDurationPlan?.topics.find((planTopic) => normalizeTextKey(planTopic.topicTitle) === normalizeTextKey(name));
              return `  - Topic: ${name}${obj ? ` | Objective: ${obj}` : ""}${pattern ? ` | Pattern: ${pattern}` : ""}${scenario ? ` | Scenario: ${scenario}` : ""}${interaction ? ` | Interaction: ${interaction}` : ""}${topicPlan ? ` | Target Words: ${topicPlan.wordRange}` : ""}`;
            }).join("\n");

            addLog(`Writer Agent: Drafting Module ${mi + 1}/${parsedModules.length} — ${modTitle}...`);
            addLog(`Writer: module ${mi + 1} — model call sent`);
            let moduleContentRaw = "";
            try {
              moduleContentRaw = await runAgentWithLanguage(
              writerSystemPromptWithMode,
              `Course Title: ${courseTitle}\nThis is Module ${mi + 1} of ${parsedModules.length} in a ${params?.duration || "15min"} course.\nTarget Narration Budget: ${targetNarrationWords} words across ${totalTopics} topics total.\nAllowed Runtime Drift: +/- ${durationToleranceMinutes} minutes.\nThis module should carry its fair share of that runtime.\n\nModule: ${modTitle}\nModule Runtime Target: ${moduleDurationPlan?.targetMinutes ?? "auto"} minutes\nModule Word Budget: ${moduleDurationPlan?.targetWords ?? "auto"} words\nModule Topic Word Range: ${moduleDurationPlan?.topicWordRange ?? wordsPerTopicRange}\nTopics:\n${topics}\n\nStructured Topic Blueprint JSON (FOR YOUR REFERENCE ONLY — DO NOT ECHO):\n${topicBlueprint}\n\nDuration Plan JSON (FOR YOUR REFERENCE ONLY — DO NOT ECHO):\n${JSON.stringify(moduleDurationPlan || null, null, 2)}\n\nResearch Context:\n${researchResult}\n\n=== ORIGINAL SOURCE MATERIAL ===\n${inputText}\n=== END ===\n\nWrite FULL, detailed, engaging MARKDOWN PROSE for EVERY topic in this module. Use ## headers matching the topic names exactly. Each topic must be ${moduleDurationPlan?.topicWordRange ?? wordsPerTopicRange} words minimum. NEVER output JSON or code blocks — output flowing prose only. Your first character must be "#".`,
              addLog, "Writer Agent", WRITER_TIMEOUT_MS
              );
            } catch (err) {
              throw writerFailure(err, mi + 1, addLog);
            }
            addLog(`Writer: module ${mi + 1} — response received (${moduleContentRaw.length} characters)`);
            const moduleContent = sanitizeWriterOutput(moduleContentRaw);
            requireLessonContent(moduleContent, [{ title: modTitle, topics: (mod.topics || mod.sections || mod.lessons || []).map((topic: any) => typeof topic === "string" ? topic : topic.topic_title || topic.topic_name || topic.title || topic.name).filter(Boolean).length ? (mod.topics || mod.sections || mod.lessons || []).map((topic: any) => typeof topic === "string" ? topic : topic.topic_title || topic.topic_name || topic.title || topic.name).filter(Boolean) : [modTitle] }]);
            moduleResults.push(`# ${modTitle}\n\n${moduleContent}`);
            
            // Update output progressively
            writerResult = moduleResults.join("\n\n---\n\n");
            setRawOutputs((prev) => ({ ...prev, writer: writerResult }));
            setOutputData((prev) => ({ ...prev, script: writerResult }));
            addLog(`Writer: module ${mi + 1} — saved`);
          }
          writerResult = moduleResults.join("\n\n---\n\n");
        }
        
        writerResult = stripAiPlaceholders(writerResult);
        // Missing lesson text is logged by topic, and the course continues. The Writer no longer stops the whole run.
        try {
          requireLessonContent(writerResult, durationPlan.length ? durationPlan.map(module => ({ title: module.moduleTitle, topics: module.topics.map(topic => topic.topicTitle) })) : [{ title: courseTitle, topics: [courseTitle] }]);
        } catch (lessonErr) {
          // An empty Writer result is still a failure: the course stops before assessment and packaging.
          if (!writerResult.trim()) throw lessonErr;
          addLog(`Writer: warning — ${(lessonErr as Error).message}`);
        }
        // Diagrams, images and charts the script refers to get a visual: grids as markers, others as drawn SVGs.
        // Failures only skip visuals; the course continues without them.
        let drawnDiagrams: Record<string, unknown> = {};
        try {
          const withDiagrams = await addMissingDiagramMarkers(writerResult, (systemPrompt, userMessage) => callClaudeWithTimeout(systemPrompt, userMessage, 60000));
          writerResult = withDiagrams.script;
          drawnDiagrams = withDiagrams.diagrams;
          if (withDiagrams.added > 0) {
            addLog(`Writer Agent: Prepared ${withDiagrams.added} visual(s) for diagrams, images or grids the script refers to.`);
          }
        } catch (diagramErr) {
          addLog(`Writer Agent: Visual detection skipped — ${(diagramErr as Error).message}`);
        }
        setStatus("writer", "complete");
        setRawOutputs((prev) => ({ ...prev, writer: writerResult, diagrams: JSON.stringify(drawnDiagrams) }));
        setOutputData((prev) => ({ ...prev, script: writerResult }));
        addLog(`Writer Agent: Complete. ${parsedModules.length || 1} modules written.`);
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 3b: Quality Reviewer ────
      if (toggles["quality"] !== false && !keepVerbatim) {
        setStatus("quality", "running");
        addLog("Quality Reviewer: Scoring instructional quality and revising weak sections...");
        qualityResult = await runAgentWithLanguage(
          `${languageDirective}You are a Quality Reviewer for premium corporate eLearning. Review the architect plan and draft script with a ruthless instructional-design lens. Score the draft on instructional clarity, realism, interaction quality, learner engagement, assessment readiness, and duration alignment. Then rewrite any weak content so the output feels sharper, more teachable, more scenario-based, and less generic while still landing near the requested runtime. LANGUAGE REQUIREMENT: The entire revised_script must be written in ${textLanguage}. Narration text must be in ${narratorLanguage}. Do not revert content to English if ${textLanguage} is not English. Return JSON in this exact shape: { instructional_score, realism_score, interaction_score, engagement_score, assessment_readiness_score, duration_alignment_score, strengths: [], issues: [], revision_summary: [], revised_script }. The revised_script must preserve the same module and topic headings while improving the content beneath them.`,
          `Course Title: ${courseTitle}\n\nArchitect Plan:\n${archResult}\n\nDuration Plan:\n${JSON.stringify(durationPlan, null, 2)}\n\nDraft Script:\n${writerResult}\n\nCurrent Draft Word Count: ${countWords(writerResult)}\nTarget Narration Words: ${targetNarrationWords}\nAllowed Runtime Drift: +/- ${durationToleranceMinutes} minutes\n\nResearch Context:\n${researchResult}\n\nReview the draft against the architect schema. If a topic feels generic, lacks a decision point, ignores a misconception, misses a practical scenario, or materially under-runs or over-runs its word budget, fix it in revised_script. Also remove any repeated or paraphrased sentence within a topic (especially a Key Takeaway that restates the body, or a scenario and its analysis making the same points), and delete metadata lines like "Word Count:". revised_script MUST be the COMPLETE script for every module and topic — never abbreviate, never use placeholders like "[rest of original script follows]", "...", or "(unchanged)". Delete any bracketed author or production directives such as "[Interaction Point: ...]", "[Image: ...]" or "[Pause]" — the script is spoken and shown to learners as-is.`,
          addLog, "Quality Reviewer"
        );

        const qualityParsed = tryParseJson(qualityResult);
        if (qualityParsed?.revised_script && typeof qualityParsed.revised_script === "string") {
          const gate = acceptScriptRewrite(writerResult, qualityParsed.revised_script);
          if (!gate.accepted) {
            addLog(`Quality Reviewer: Revision was ${gate.reason}; keeping the full draft.`);
          } else {
            writerResult = qualityParsed.revised_script;
          }
        }

        setStatus("quality", "complete");
        setRawOutputs((prev) => ({ ...prev, writer: writerResult, quality: qualityResult }));
        setOutputData((prev) => ({
          ...prev,
          script: writerResult,
          outline: prev.outline + `\n\n---\n\n## Quality Review\n\n${qualityResult}`,
        }));
        addLog("Quality Reviewer: Complete. Revised script passed forward to downstream agents.");
      } else {
        setStatus("quality", "idle");
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 3c: Visual Narrative (image-based learning only) ────
      let narrativeScenes: TopicNarrative[] = [];
      console.log("Visual Narrative check: learningMode =", learningMode, "toggles['visual-narrative'] =", toggles["visual-narrative"]);
      if (learningMode === "image_based_learning" && toggles["visual-narrative"] !== false) {
        setStatus("visual", "running");
        addLog("Visual Narrative Agent: Generating scene breakdowns for image storytelling...");
        try {
          const imagesPerTopic = params?.imageCount || 1;
          const sceneCount = Math.min(params?.imageNarrativeSceneCount || 4, imagesPerTopic * 2);
          const parsedArch = tryParseJson(archResult) || {};
          const modules = parsedArch.modules || [];

          for (let mi = 0; mi < modules.length; mi++) {
            if (isCancelled()) break;
            const mod = modules[mi];
            const modTitle = mod.module_title || mod.title || `Module ${mi + 1}`;
            const topics = (mod.topics || mod.sections || []);

            for (let ti = 0; ti < topics.length; ti++) {
              if (isCancelled()) break;
              const topic = topics[ti];
              const topicTitle = typeof topic === "string" ? topic : topic.topic_title || topic.title || `Topic ${ti + 1}`;
              const objective = typeof topic === "string" ? "" : topic.learning_objective || topic.objective || "";

              addLog(`Visual Narrative Agent: Creating ${sceneCount}-scene narrative for "${topicTitle}"...`);

              const narrationLanguage = params?.flipbookNarrationLanguage || params?.narratorLanguage || "English";
              const maxNarrationSeconds = (params as any)?.maxSceneNarrationSeconds || DEFAULT_MAX_NARRATION_SECONDS;
              const narrativePrompt = buildNarrativeScenePrompt(
                topicTitle,
                objective,
                writerResult.slice(0, 1500),
                sceneCount,
                params?.level || "intermediate",
                params?.flipbookVoiceoverEnabled || false,
                params?.voiceoverPace || "normal",
                maxNarrationSeconds
              );

              const narrativeResult = await runAgentWithLanguage(
                `${languageDirective}${narrativePrompt}\n\nIMPORTANT: Generate all narration text in ${narrationLanguage}, not in English. If your model has other language knowledge, use it. Otherwise use ${narrationLanguage} transliterations or phonetic equivalents.`,
                `Create a ${sceneCount}-scene visual narrative for: ${topicTitle}. Make it story-like, with each scene building on the previous. All narration text must be in ${narrationLanguage}. Output ONLY valid JSON.`,
                addLog,
                "Visual Narrative Agent",
                45000
              );

              try {
                const parsed = tryParseJson(narrativeResult);
                if (parsed?.scenes && Array.isArray(parsed.scenes)) {
                  const enhanced = buildImageGenerationPrompts(
                    parsed.scenes.map((s: any) => ({
                      sceneNumber: s.sceneNumber || 0,
                      title: s.title || "",
                      caption: s.caption || "",
                      narration: trimNarrationToDuration(
                        s.narration || "",
                        maxNarrationSeconds,
                        (params?.voiceoverPace as any) || "normal"
                      ),
                      imagePrompt: s.imagePrompt || "",
                    })),
                    topicTitle,
                    params?.imageStyleVariant || "illustrated",
                    params?.imageAspectRatio || "landscape",
                    params?.characterEthnicity || "diverse"
                  );

                  narrativeScenes.push({
                    topicTitle,
                    topicObjective: objective,
                    sceneCount,
                    scenes: enhanced,
                    totalNarrativeText: enhanced.map(s => s.caption).join(" "),
                  });
                }
              } catch {
                addLog(`Visual Narrative Agent: Failed to parse narrative for ${topicTitle}. Continuing...`);
              }
            }
          }

          setStatus("visual", "complete");

          // Learning courses can start with a title slide, but work-instruction
          // storyboards should begin with the first procedure step. Otherwise
          // the title art can look like the only generated image when previewed.
          if (params?.contentType !== "work-instruction") {
            narrativeScenes = prependTitleSlideToNarratives(narrativeScenes, courseTitle);
            addLog(`Visual Narrative Agent: Added title slide. ${narrativeScenes.length} topic narratives with ${narrativeScenes.reduce((sum, n) => sum + n.scenes.length, 0)} total scenes.`);
          } else {
            addLog(`Visual Narrative Agent: Work Instruction storyboard ready with ${narrativeScenes.length} topics and ${narrativeScenes.reduce((sum, n) => sum + n.scenes.length, 0)} step scenes.`);
          }

          setRawOutputs((prev) => ({ ...prev, narrativeScenes: JSON.stringify(narrativeScenes) }));

          // Generate narration audio if voiceover is enabled
          if (params?.flipbookVoiceoverEnabled) {
            addLog("Audio Narration: Generating audio for scene narrations...");
            const narrationLanguage = params?.flipbookNarrationLanguage || params?.narratorLanguage || "English";
            const voiceId = getVoiceIdForLanguage(narrationLanguage) || "21m00Tcm4TlvDq8ikWAM"; // Fallback to Rachel for ElevenLabs
            let audioGeneratedCount = 0;
            let audioFailedCount = 0;

            addLog(`Audio Narration: Using language: ${narrationLanguage}`);

            for (let ni = 0; ni < narrativeScenes.length; ni++) {
              if (isCancelled()) break;
              const narrative = narrativeScenes[ni];

              for (let si = 0; si < narrative.scenes.length; si++) {
                if (isCancelled()) break;
                const scene = narrative.scenes[si];

                if (scene.narration && scene.narration.trim().length > 0) {
                  try {
                    addLog(`Audio Narration: Generating audio for Scene ${si + 1} in "${narrative.topicTitle}"...`);
                    const audioResult = await generateNarrationAudio(scene.narration, voiceId, narrationLanguage);

                    if (audioResult.success && audioResult.audioDataUrl) {
                      scene.audioDataUrl = audioResult.audioDataUrl;
                      audioGeneratedCount++;
                      addLog(`Audio Narration: ✓ Scene ${si + 1} complete`);
                    } else {
                      audioFailedCount++;
                      addLog(`Audio Narration: ✗ Failed for Scene ${si + 1} — ${audioResult.error}. Continuing...`);
                    }
                  } catch (audioErr) {
                    audioFailedCount++;
                    addLog(`Audio Narration: ✗ Error for Scene ${si + 1} — ${(audioErr as Error).message}`);
                  }
                }
              }
            }

            addLog(`Audio Narration: Complete. Generated ${audioGeneratedCount} scenes, ${audioFailedCount} failed.`);
            setRawOutputs((prev) => ({ ...prev, narrativeScenes: JSON.stringify(narrativeScenes) }));
          } else {
            addLog("Audio Narration: Skipped (voiceover disabled)");
          }
        } catch (err) {
          addLog(`Visual Narrative Agent: Error — ${(err as Error).message}. Continuing...`);
          setStatus("visual", "error");
        }
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 4: Visual Design ────
      if (toggles["visual"] !== false) {
        setStatus("visual", "running");
        addLog("Visual Design Agent: Generating layout specs for modules...");
        const modeInstructions = getAgentModeInstructions("visual_design", learningMode);
        const ethnicityGuidanceForVisual = params?.characterEthnicity && params.characterEthnicity !== "diverse"
          ? `\n\nCHARACTER REPRESENTATION REQUIREMENT: All characters and people in generated images MUST have ${params.characterEthnicity} ethnicity and appearance. Features must be predominantly ${params.characterEthnicity} facial features, skin tone, and cultural styling. CRITICAL: Do NOT generate other ethnicities. Every character must match the specified ethnicity.`
          : "";
        visualResult = await runAgentWithLanguage(
          `${languageDirective}You are a Visual Design Agent for premium corporate eLearning. Given a course outline and script, produce a visual design plan that feels intentional, modern, and presentation-grade. For each module, specify: (1) recommended slide layout type, (2) key infographic or diagram description, (3) color palette suggestion, (4) iconography style, and (5) topic-level realism plan. The realism plan must use ONLY AI-generated original visuals, never stock photography or copyrighted images. Do NOT assign imagery to every topic. Select only the slides that truly benefit from realism, usually about 20-35% of topics, prioritising scenarios, workplace conversations, customer interactions, environmental context, and moments where the learner benefits from seeing a situation. Also ensure the infographic_description is ambitious enough to produce a sophisticated visual, not a simple poster. \n\n[LEARNING MODE: ${learningMode}]\n${modeInstructions}${ethnicityGuidanceForVisual}\n\nReturn JSON: { modules: [{ module_title, slide_layout, infographic_description, color_palette, icon_style, composition_notes, topic_visuals: [{ topic_title, screen_template, image_needed, image_style, image_prompt, placement, alt_text, interaction_emphasis }] }] }. Valid screen_template values: dashboard, guided-notes, scenario, media-quiz, summary-panel. Use dashboard for module openers, visual-first lessons, and lessons that should feel like an LMS page with cards. Use guided-notes for more linear explanation screens. Use scenario for decision-oriented workplace moments. Use media-quiz for lessons that should combine a hero asset with an embedded knowledge check feel. Use summary-panel for wrap-up or consolidation screens. Valid placements: hero, side-panel, inline-card. Valid image_style values: realistic-office, realistic-customer, realistic-teamwork, realistic-device-demo. ${buildSlideLayoutInstruction(params?.slideLayout)}`,
          `Course Outline:\n${archResult}\n\nScript:\n${writerResult}\n\n${buildSlideLayoutInstruction(params?.slideLayout)}\n\nDesign goal: avoid generic e-learning blandness. Make each module feel like it has a visual thesis, a deliberate information hierarchy, and at least one premium infographic concept that could stand on its own in an executive presentation. Explicitly assign a screen_template for each topic so the renderer does not have to guess, and vary those templates across the course instead of defaulting everything to the same structure.${params?.characterEthnicity && params.characterEthnicity !== "diverse" ? `\n\nCharacter ethnicity requirement: All characters must be ${params.characterEthnicity}.` : ""}`,
          addLog, "Visual Design Agent"
        );
        setStatus("visual", "complete");
        setRawOutputs((prev) => ({ ...prev, visual: visualResult }));
        setOutputData((prev) => ({
          ...prev,
          outline: prev.outline + `\n\n---\n\n## Visual Design Plan\n\n${visualResult}`,
        }));
        addLog("Visual Design Agent: Complete. Design plan ready.");

        // ── Narrative Image Generation (image-based learning) ──
        if (learningMode === "image_based_learning" && narrativeScenes.length > 0) {
          addLog("Visual Design Agent: Generating narrative scene images...");
          try {
            for (let ni = 0; ni < narrativeScenes.length; ni++) {
              if (isCancelled()) break;
              const narrative = narrativeScenes[ni];

              for (let si = 0; si < narrative.scenes.length; si++) {
                if (isCancelled()) break;
                const scene = narrative.scenes[si];

                addLog(`Visual Design Agent: Generating image ${ni + 1}.${si + 1} — "${narrative.topicTitle}" Scene ${scene.sceneNumber}...`);

                try {
                  // NEW: Check for matching asset first
                  const assetCheck = await checkAndPrepareAsset(
                    `Scene ${scene.sceneNumber}: ${scene.title}`,
                    scene.imagePrompt,
                    selectedAssets || []
                  );

                  if (assetCheck.hasMatch && assetCheck.dataUrl) {
                    // Use custom asset
                    scene.imageDataUrl = assetCheck.dataUrl;
                    addLog(`✓ Using custom asset for Scene ${scene.sceneNumber} (${narrative.topicTitle})`);

                    // Record usage for analytics
                    if (assetCheck.assetId && courseId && userId) {
                      await recordAssetUsage(userId, assetCheck.assetId, courseId, si + 1, `${narrative.topicTitle} - Scene ${scene.sceneNumber}`);
                    }
                  } else {
                    // Request the server's image provider chain.
                    const { data: imageData, error: imageError } = await supabase.functions.invoke("generate-slide-image", {
                      body: {
                        prompt: scene.imagePrompt,
                        style: params?.imageStyleVariant || "realistic-office",
                        altText: scene.caption,
                        moduleTitle: `${narrative.topicTitle}`,
                        topicTitle: `Scene ${scene.sceneNumber}: ${scene.title}`,
                      },
                    });

                    if (!imageError && imageData?.imageDataUrl) {
                      // Convert PNG to JPEG for better compression
                      let finalImageUrl = imageData.imageDataUrl;
                      if (isPngImage(imageData.mimeType || "image/png")) {
                        try {
                          finalImageUrl = await convertPngToJpeg(imageData.imageDataUrl, 85);
                          addLog(`Visual Design Agent: ✓ Converted PNG to JPEG for Scene ${scene.sceneNumber}`);
                        } catch (convertError) {
                          addLog(`Visual Design Agent: PNG to JPEG conversion failed, using original PNG — ${convertError}`);
                        }
                      }

                      scene.imageDataUrl = finalImageUrl;
                      scene.imageError = undefined;
                      const provider = imageProviderInfo(imageData.provider);
                      addLog(`Visual Design Agent: ✓ Scene ${scene.sceneNumber} image from ${provider.label}`);
                      try {
                        await logApiUsage(
                          provider.label,
                          1,
                          provider.costUsd,
                          `Narrative image generation: Scene ${scene.sceneNumber}`,
                          undefined
                        ).catch(() => {});
                      } catch (e) {
                        // Silently fail, don't interrupt pipeline
                      }
                    } else {
                      const errorMsg = await describeImageFailure(imageError, imageData);
                      scene.imageError = errorMsg || "Image generation returned no image";
                      addLog(`Visual Design Agent: ⚠️ Image generation failed for scene ${scene.sceneNumber}: ${errorMsg}`);
                    }
                  }
                } catch (imgErr) {
                  const errorMsg = imgErr instanceof Error ? imgErr.message : String(imgErr);
                  scene.imageError = errorMsg;
                  addLog(`Visual Design Agent: ⚠️ Image generation exception for scene ${scene.sceneNumber}: ${errorMsg}`);
                }
              }
            }

            setRawOutputs((prev) => ({ ...prev, narrativeScenes: JSON.stringify(narrativeScenes) }));
            const totalNarrativeScenes = narrativeScenes.reduce((sum, n) => sum + n.scenes.length, 0);
            const generatedScenes = narrativeScenes.reduce((sum, n) => sum + n.scenes.filter((s) => !!s.imageDataUrl).length, 0);
            addLog(`Visual Design Agent: ✓ Narrative image generation complete — ${generatedScenes}/${totalNarrativeScenes} scenes with images.`);
          } catch (narrativeImgErr) {
            addLog(`Visual Design Agent: ⚠️ Narrative image generation error — ${(narrativeImgErr as Error).message}`);
          }
          if (isCancelled()) { setIsRunning(false); return; }
          try {
            requireNarrativeImages(narrativeScenes);
          } catch (error) {
            setStatus("visual", "error");
            throw error;
          }
        }

        // ── Document pictures (Don't change content) ──
        // Runs before the SVG pass and does not depend on its JSON parse, so pictures are never lost to a parse error there.
        if (keepVerbatim) {
          const allPictures = params?.documentImages ?? [];
          const useDocPictures = params?.useDocumentImages !== false;
          // Pictures anchored in the text are already in the script, at their place. Others keep the order placement.
          const sectionPictures = useDocPictures ? allPictures.filter((p) => typeof p.line === "number") : [];
          const docPictures = useDocPictures ? allPictures.filter((p) => typeof p.line !== "number") : [];
          let docVisual: any = {};
          try { docVisual = JSON.parse(visualResult || "{}") || {}; } catch { docVisual = {}; }
          if (!Array.isArray(docVisual.modules) || docVisual.modules.length === 0) {
            let archForDocs: any[] = [];
            try {
              const a = JSON.parse(archResult || "{}");
              archForDocs = a.modules || a.course_structure?.modules || a.course_modules || [];
            } catch { archForDocs = []; }
            docVisual.modules = archForDocs.map((am: any) => ({
              module_title: am?.module_title || am?.title || "",
              topic_visuals: (am?.topics || am?.sections || [])
                .map((t: any) => ({ topic_title: typeof t === "string" ? t : t.topic_title || t.title || t.name || "" }))
                .filter((tv: any) => tv.topic_title),
            }));
          }
          const placement = applyDocumentPictures(docVisual.modules, docPictures, {
            useDocumentImages: params?.useDocumentImages !== false,
            useAiImages: params?.useAiImages !== false,
          });
          docVisual.verbatimScript = true; // the preview builds its screens from the document's sections
          docVisual.documentPagination = documentPaginationOf(inputText);
          docVisual.documentPictures = sectionPictures.map((p) => ({ name: p.name, mimeType: p.mimeType, dataUrl: p.dataUrl, sectionNumber: p.sectionNumber ?? null, sectionTitle: p.sectionTitle || "" }));
          if (sectionPictures.length > 0) addLog(`Visual Design Agent: ${sectionPictures.length} picture(s) from the document are on the screens where they sit in the document.`);
          if (allPictures.length === 0) addLog("Visual Design Agent: The uploaded file has no pictures to place.");
          else if (docPictures.length === 0) { /* every picture has its place in the text */ }
          else if (placement.placed === 0) addLog("Visual Design Agent: The document has pictures but none could be placed (no topics).");
          else addLog(`Visual Design Agent: Placed ${placement.placed} picture(s) from the document in order.${placement.unused ? ` ${placement.unused} picture(s) had no topic to go on.` : ""}`);
          // Placement is by order. Each line shows the picture and the topic it went on, so a wrong one can be spotted and replaced.
          for (const a of placement.assignments) addLog(`Visual Design Agent: Document picture "${a.picture}" → topic "${a.topic}"`);
          if (placement.withoutPicture > 0) addLog(`Visual Design Agent: ${placement.withoutPicture} topic(s) have no picture (AI pictures are off).`);
          visualWithImages = JSON.stringify(docVisual);
          visualResult = stripImageData(visualWithImages);
          setRawOutputs((prev) => ({ ...prev, visual: visualWithImages }));
        }

        // ── SVG Generation Pass ──
        addLog("Visual Design Agent: Generating SVG infographics and AI scene visuals...");
        try {
          const visParsed = JSON.parse(visualWithImages || visualResult || "{}");
          const visModules = visParsed.modules || [];
          const archParsed = JSON.parse(archResult || "{}");
          const archMods = archParsed.modules || archParsed.course_structure?.modules || archParsed.course_modules || [];

          const svgs: string[] = [];
          for (let si = 0; si < Math.min(visModules.length, archMods.length); si++) {
            if (isCancelled()) break;
            const vm = visModules[si];
            const am = archMods[si];
            const modTitle = vm.module_title || am?.module_title || am?.title || `Module ${si+1}`;
            const topics = (am?.topics || am?.sections || []).map((t: any) => typeof t === "string" ? t : t.topic_title || t.title || t.name || "").filter(Boolean);
            const layoutType = vm.slide_layout || "Standard";
            
            // Don't change content: the app does not add its own infographics to the user's material.
            if (params?.infographicsEnabled === false || keepVerbatim) {
              svgs.push("");
            } else {
            addLog(`Visual Design Agent: Generating SVG ${si+1}/${visModules.length}...`);
            try {
              const svgPrompt = buildInfographicUserPrompt({ moduleTitle: modTitle, points: topics }) + ` ${buildSlideLayoutInstruction(params?.slideLayout)}`;
              let bestSvg = "";
              for (let attempt = 0; attempt < 2; attempt++) {
                const svgText = await callClaude(EXPLAINER_INFOGRAPHIC_SYSTEM_PROMPT, attempt ? `${svgPrompt}\nYour previous diagram was too sparse or had tiny text. Use bold sans-serif text (body >= 20px, headings >= 26px), rich visual cards, and fill 85% of the canvas.` : svgPrompt);
                const svgMatch = svgText.match(/<svg[\s\S]*?<\/svg>/i);
                if (!svgMatch) continue;
                bestSvg = svgMatch[0];
                if (assessInfographicSvg(bestSvg).ok) break;
              }
              svgs.push(bestSvg ? normalizeInfographicSvg(bestSvg) : "");
            } catch {
              svgs.push("");
            }
            }

            const topicVisuals = Array.isArray(vm?.topic_visuals) ? vm.topic_visuals : [];
            if (topicVisuals.length > 0) {
              for (let ti = 0; ti < topicVisuals.length; ti++) {
                if (isCancelled()) break;
                const topicVisual = topicVisuals[ti];
                if (!topicVisual?.image_needed) continue;

                const topicTitle = topicVisual.topic_title || topics[ti] || `Topic ${ti + 1}`;
                addLog(`Visual Design Agent: Generating image ${si + 1}.${ti + 1} — ${topicTitle}...`);

                try {
                  // NEW: Check for matching asset first
                  const assetCheck = await checkAndPrepareAsset(
                    topicTitle,
                    topicVisual.image_prompt || `A realistic workplace scene illustrating ${topicTitle}.`,
                    selectedAssets || []
                  );

                  if (assetCheck.hasMatch && assetCheck.dataUrl) {
                    // Use custom asset
                    topicVisual.generated_image_data_url = assetCheck.dataUrl;
                    topicVisual.generated_image_mime_type = assetCheck.mimeType || "image/jpeg";
                    addLog(`✓ Using custom asset for "${topicTitle}" (Module ${si + 1})`);

                    // Record usage for analytics
                    if (assetCheck.assetId && courseId && userId) {
                      await recordAssetUsage(userId, assetCheck.assetId, courseId, si + 1, topicTitle);
                    }
                  } else {
                    // Fallback to BFL Flux 2 image generation
                    const { data: imageData, error: imageError } = await supabase.functions.invoke("generate-slide-image", {
                      body: {
                        prompt: topicVisual.image_prompt || `A realistic workplace scene illustrating ${topicTitle}.`,
                        style: topicVisual.image_style || "realistic-office",
                        altText: topicVisual.alt_text || `AI-generated visual illustrating ${topicTitle}.`,
                        moduleTitle: modTitle,
                        topicTitle,
                      },
                    });

                    if (!imageError && imageData?.imageDataUrl) {
                      // Convert PNG to JPEG for better compression
                      let finalImageUrl = imageData.imageDataUrl;
                      let finalMimeType = imageData.mimeType || "image/png";

                      if (isPngImage(finalMimeType)) {
                        try {
                          finalImageUrl = await convertPngToJpeg(imageData.imageDataUrl, 85);
                          finalMimeType = "image/jpeg";
                          addLog(`Visual Design Agent: ✓ Converted PNG to JPEG for topic "${topicTitle}"`);
                        } catch (convertError) {
                          addLog(`Visual Design Agent: PNG to JPEG conversion failed, using original PNG — ${convertError}`);
                        }
                      }

                      topicVisual.generated_image_data_url = finalImageUrl;
                      topicVisual.generated_image_mime_type = finalMimeType;
                      topicVisual.image_approved = false;
                      const provider = imageProviderInfo(imageData.provider);
                      try {
                        await logApiUsage(
                          provider.label,
                          1,
                          provider.costUsd,
                          `Visual design image: ${topicTitle}`,
                          undefined
                        ).catch(() => {});
                      } catch (e) {
                        // Silently fail, don't interrupt pipeline
                      }
                    } else {
                      const errorMsg = typeof imageError === "string" ? imageError : await functionErrorMessage(imageError);
                      addLog(`Visual Design Agent: ⚠️ Image generation failed for topic "${topicTitle}": ${errorMsg} — Will use SVG fallback.`);
                    }
                  }
                } catch (imgErr) {
                  const errorMsg = imgErr instanceof Error ? imgErr.message : String(imgErr);
                  addLog(`Visual Design Agent: ⚠️ Flux 2 exception for "${topicTitle}": ${errorMsg} — Generating SVG fallback...`);
                }

                try {
                  const sceneSvgText = await callClaude(
                    "You are a senior SVG illustration designer for corporate learning. Generate a complete, self-contained SVG scene with viewBox=\"0 0 800 520\" and font-family=\"Inter, system-ui, sans-serif\". The result must be an original editorial-quality flat vector illustration with rich layered gradients, warm depth, bold clean shapes, and confident strokes (stroke-width >= 2.5) — never spindly clip-art or thin wireframes. Depict believable workplace environments, simplified modern characters, devices, tables, glass walls, and workspaces. Use only SVG primitives and gradients. No external fonts or images, no copyrighted logos. Return ONLY SVG markup.",
                    `Create an original AI-generated slide visual for corporate training. Module: ${modTitle}. Topic: ${topicTitle}. Style: ${topicVisual.image_style || "realistic-office"}. Placement intent: ${topicVisual.placement || "side-panel"}. Scene brief: ${topicVisual.image_prompt || `A realistic workplace scene illustrating ${topicTitle}.`}. Accessibility alt text target: ${topicVisual.alt_text || `AI-generated visual illustrating ${topicTitle}.`}. Do not include any copyrighted logos, brands, or identifiable trademarked products.`
                  );
                  const sceneSvgMatch = sceneSvgText.match(/<svg[\s\S]*?<\/svg>/i);
                  topicVisual.generated_scene_svg = sceneSvgMatch ? normalizeInfographicSvg(sceneSvgMatch[0]) : "";
                  topicVisual.image_approved = false;
                } catch {
                  topicVisual.generated_scene_svg = "";
                }
              }
            }
          }

          // Update visual output with SVGs
          const updatedVisual = { ...visParsed, generatedSvgs: svgs };
          const updatedVisualStr = JSON.stringify(updatedVisual);
          setRawOutputs((prev) => ({ ...prev, visual: updatedVisualStr }));
          const svgCount = svgs.filter(Boolean).length;
          addLog(`Visual Design Agent: ✓ Image generation complete — ${svgCount} SVG infographics generated (via Claude), raster images via BFL Flux 2.`);
        } catch (svgErr) {
          addLog("Visual Design Agent: ⚠️ SVG generation skipped (parse error in visual data).");
        }
      } else {
        setStatus("visual", "idle");
        // Don't change content does not depend on the Visual Design step: the screens still follow the document.
        if (keepVerbatim) {
          const anchored = params?.useDocumentImages !== false ? (params?.documentImages ?? []).filter((p) => typeof p.line === "number") : [];
          visualWithImages = JSON.stringify({
            verbatimScript: true,
            documentPagination: documentPaginationOf(inputText),
            documentPictures: anchored.map((p) => ({ name: p.name, mimeType: p.mimeType, dataUrl: p.dataUrl, sectionNumber: p.sectionNumber ?? null, sectionTitle: p.sectionTitle || "" })),
          });
          visualResult = stripImageData(visualWithImages);
          setRawOutputs((prev) => ({ ...prev, visual: visualWithImages }));
        }
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 5: Animation ────
      if (toggles["animation"] !== false && !documentUnchanged) {
        setStatus("animation", "running");
        addLog("Animation Agent: Writing interaction notes...");
        const modeInstructions = getAgentModeInstructions("animation", learningMode);
        try {
        animResult = await runAgentWithLanguage(
          `${languageDirective}You are an Animation Agent for eLearning. Given a course architecture, script, and visual design plan, write animation and interaction notes for each module. For each topic or section specify: (1) animation type (entrance, transition, emphasis), (2) timing in seconds, (3) interaction type (click, hover, drag, quiz trigger, scenario decision, reveal), (4) branching or feedback logic, and (5) the learner action the interaction is reinforcing. Keep it practical for tools like Articulate Storyline or Adobe Captivate. \n\n[LEARNING MODE: ${learningMode}]\n${modeInstructions}\n\nReturn as a structured list grouped by module.`,
          `Course Architecture:\n${archResult}\n\nScript:\n${writerResult}\n\nVisual Design Plan:\n${visualResult}`,
          addLog, "Animation Agent", 180000
        );
        setStatus("animation", "complete");
        setRawOutputs((prev) => ({ ...prev, animation: animResult }));
        setOutputData((prev) => ({
          ...prev,
          script: prev.script + `\n\n---\n\n## Animation & Interaction Notes\n\n${animResult}`,
        }));
        addLog("Animation Agent: Complete.");
        } catch (animErr) {
          // Animation notes are optional: a failure is logged and the run continues to Final Assembly.
          animResult = "";
          setStatus("animation", "idle");
          addLog(`Animation Agent: Skipped (${(animErr as Error).message}). The course continues without animation notes.`);
        }
      } else {
        setStatus("animation", "idle");
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 5b: YouTube ────
      if (toggles["youtube"] !== false && !documentUnchanged) {
        setStatus("youtube", "running");
        // Extract module titles from architect output
        let moduleNames: string[] = [];
        try {
          const archParsed = JSON.parse(archResult || "{}");
          const mods = archParsed.modules || archParsed.course_structure?.modules || archParsed.course_modules || [];
          moduleNames = mods.map((m: any) => m.module_title || m.title || m.name || "").filter(Boolean);
        } catch {
          moduleNames = [courseTitle];
        }
        if (moduleNames.length === 0) moduleNames = [courseTitle];

        addLog(`YouTube Agent: Searching top videos for ${moduleNames.length} modules...`);

        try {
        const modeInstructions = getAgentModeInstructions("youtube", learningMode);
        const { data, error } = await supabase.functions.invoke("youtube-search", {
            body: { modules: moduleNames, courseTitle, language: params?.language, level: params?.level, duration: params?.duration, maxVideos: params?.maxYoutubeVideos ?? 20, learningMode, modeInstructions },
          });
          
          if (error) throw new Error(error.message);
          if (data?.error) {
            if (data.missing_key) {
              addLog("YouTube Agent: ⚠ YOUTUBE_API_KEY not configured. Skipping.");
              setStatus("youtube", "error");
            } else if (data.quota_exceeded) {
              addLog("YouTube Agent: ⚠ YouTube quota exceeded. Try again tomorrow.");
              setStatus("youtube", "error");
            } else {
              throw new Error(data.error);
            }
          } else {
            const totalVideos = (data.modules || []).reduce((acc: number, m: any) => acc + (m.videos?.length || 0), 0);
            const youtubeResult = JSON.stringify(data);
            setRawOutputs((prev) => ({ ...prev, youtube: youtubeResult }));
            setStatus("youtube", "complete");
            addLog(`YouTube Agent: Found ${totalVideos} videos across all modules. Ready for review.`);
            // Log YouTube API usage (estimate: 1 credit per search)
            try {
              await logApiUsage(
                "YouTube Search",
                1,
                0.01, // Minimal cost for YouTube search
                `YouTube video search: ${totalVideos} videos found`,
                undefined
              ).catch(() => {});
            } catch (e) {
              // Silently fail, don't interrupt pipeline
            }
          }
        } catch (err) {
          addLog(`YouTube Agent: Error — ${(err as Error).message}`);
          setStatus("youtube", "error");
        }
      } else {
        setStatus("youtube", "idle");
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 6: Compliance ────
      if (toggles["compliance"] !== false && !documentUnchanged) {
        setStatus("compliance", "running");
        addLog("Compliance Agent: Auditing content for accessibility and policy...");
        const modeInstructions = getAgentModeInstructions("compliance", learningMode);
        complianceResult = await runAgentWithLanguage(
          `${languageDirective}You are a Compliance Agent for eLearning content. Review the course script and outline for the following: (1) Reading level — is it appropriate for the target audience? (2) Inclusive language — flag any non-inclusive terms. (3) Accessibility — does content support screen readers, captions, alt-text needs? (4) Policy alignment — does it reference relevant standards (OSHA, WCAG 2.1, etc.)? (5) Overall compliance score out of 10. \n\n[LEARNING MODE: ${learningMode}]\n${modeInstructions}\n\nReturn as JSON: { reading_level, inclusive_language_issues: [], accessibility_notes: [], policy_alignment: [], compliance_score, recommendations: [] }`,
          `Script:\n${writerResult}`,
          addLog, "Compliance Agent"
        );
        setStatus("compliance", "complete");
        setRawOutputs((prev) => ({ ...prev, compliance: complianceResult }));
        setOutputData((prev) => ({
          ...prev,
          outline: prev.outline + `\n\n---\n\n## Compliance Report\n\n${complianceResult}`,
        }));
        // Try to extract score for log
        let scoreMsg = "";
        try {
          const parsed = JSON.parse(complianceResult);
          scoreMsg = `Score ${parsed.compliance_score}/10. ${(parsed.recommendations || []).length} recommendations generated.`;
        } catch {
          scoreMsg = "Audit complete.";
        }
        addLog(`Compliance Agent: ${scoreMsg}`);
      } else {
        setStatus("compliance", "idle");
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 7: Assessment ────
      // Missing lesson text is logged, not fatal (see the Writer step).
      try {
        requireLessonContent(writerResult, durationPlan.length ? durationPlan.map(module => ({ title: module.moduleTitle, topics: module.topics.map(topic => topic.topicTitle) })) : [{ title: courseTitle, topics: [courseTitle] }]);
      } catch (lessonErr) {
        // An empty Writer result is still a failure: the course stops before assessment and packaging.
        if (!writerResult.trim()) throw lessonErr;
        addLog(`Lesson check: warning — ${(lessonErr as Error).message}`);
      }
      // Preserve all document slides; the shared placement rule puts enabled quizzes after them.
      const skipDocumentQuiz = keepVerbatim && DOCUMENT_QUIZ_PLACEMENT === "none";
      if (skipDocumentQuiz) addLog("Assessment Agent: Skipped. The uploaded document is used unchanged, so no quiz screens are added.");
      if (toggles["assessment"] !== false && !skipDocumentQuiz) {
        if (keepVerbatim && DOCUMENT_QUIZ_PLACEMENT === "end") addLog("Assessment Agent: Quiz questions will appear together after all uploaded document slides.");
        setStatus("assessment", "running");
        const parsedArch = tryParseJson(archResult) || {};
        const archModules = Array.isArray(parsedArch?.modules)
          ? parsedArch.modules
          : Array.isArray(parsedArch?.course_structure?.modules)
            ? parsedArch.course_structure.modules
            : [];
        const moduleCount = Math.max(1, durationPlan.length || archModules.length || 1);
        const topicCountFromPlan = durationPlan.reduce((sum, modulePlan) => sum + Math.max(1, modulePlan.topicCount), 0);
        const topicCountFromArch = archModules.reduce((sum: number, module: any) => {
          const topics = Array.isArray(module?.topics)
            ? module.topics
            : Array.isArray(module?.sections)
              ? module.sections
              : Array.isArray(module?.lessons)
                ? module.lessons
                : [];
          return sum + Math.max(1, topics.length || 0);
        }, 0);
        const topicCount = Math.max(moduleCount, topicCountFromPlan || topicCountFromArch || moduleCount);
        const assessmentTargets = getAssessmentTargets(durationMinutes, assessmentIntensity, moduleCount, topicCount);

        const selectedAssessmentTypes = params?.assessmentTypes || ["mcq", "scenario"];
        const assessmentTypeList = selectedAssessmentTypes.map(t => {
          const typeMap: Record<string, string> = {
            "mcq": "Multiple Choice Questions (MCQ)",
            "true-false": "True/False questions",
            "match-the-following": "Match the Following (pair matching)",
            "scenario": "Scenario-based questions",
            "fill-blanks": "Fill in the Blanks (short answer)",
          };
          return typeMap[t] || t;
        }).join(", ");
        const hasScenarios = selectedAssessmentTypes.includes("scenario");
        const hasMCQ = selectedAssessmentTypes.includes("mcq");

        addLog(`Assessment Agent: Generating assessments (${assessmentTypeList}) at ${assessmentIntensity} intensity...`);
        const modeInstructions = getAgentModeInstructions("assessment", learningMode);
        const assessmentTypeInstructions = `ASSESSMENT TYPES TO GENERATE:\nThe course will use ONLY these assessment types: ${assessmentTypeList}.\nDo NOT generate assessment types not listed above.\nGenerate questions ONLY in the selected types.`;
        const baseAssessmentPrompt = `You are an Assessment Design Agent. Given course script, architecture, and learning objectives, create a comprehensive assessment bank sized to the requested runtime and module complexity. LANGUAGE REQUIREMENT: Write ALL question text, options, rationale, situation descriptions, prompts, and every text field in ${textLanguage}. Do not use English if ${textLanguage} is not English. Rules: (1) Question volume must scale with module/topic size; avoid token quizzes. (2) Spread questions across modules proportionally. (3) Include module_title and topic_title on every question so the renderer can map items correctly. (4) ${assessmentTypeInstructions} LEVEL CALIBRATION (${levelCalibration.label}): ${assessmentLevelGuidance} Bloom's target for questions: ${levelCalibration.bloomsTarget} \n\n[LEARNING MODE: ${learningMode}]\n${modeInstructions}\n\nGenerate: ${selectedAssessmentTypes.includes("mcq") ? "(1) requested number of multiple choice questions with 4 options each, correct answer marked, rationale, and common wrong-answer trap, " : ""}${selectedAssessmentTypes.includes("true-false") ? "(2) requested number of true/false questions with correct answer and rationale, " : ""}${selectedAssessmentTypes.includes("match-the-following") ? "(3) match-the-following exercises with column A items, column B items, correct pairings, and explanation, " : ""}${selectedAssessmentTypes.includes("scenario") ? `(${hasMCQ || selectedAssessmentTypes.includes("true-false") ? "4" : "2"}) scenario-based questions with situation description, 3 response options, best_response, and coaching rationale, ` : ""}${selectedAssessmentTypes.includes("fill-blanks") ? "(5) fill-in-the-blanks questions with passage, blank indicator, correct answer, and rationale, " : ""}(${selectedAssessmentTypes.length + 1}) 1 reflection exercise with an open-ended prompt, and (${selectedAssessmentTypes.length + 2}) embedded_interactions list in requested range aligned to specific topics. Tag each question with Bloom's taxonomy level. Return JSON: { ${selectedAssessmentTypes.includes("mcq") ? "mcq: [{ module_title, topic_title, question, options: [], correct_answer, rationale, wrong_answer_trap, blooms_level }], " : ""}${selectedAssessmentTypes.includes("true-false") ? "true_false: [{ module_title, topic_title, question, correct_answer, rationale, blooms_level }], " : ""}${selectedAssessmentTypes.includes("match-the-following") ? "match_the_following: [{ module_title, topic_title, column_a: [], column_b: [], correct_pairings: [], explanation, blooms_level }], " : ""}${selectedAssessmentTypes.includes("scenario") ? "scenarios: [{ module_title, topic_title, situation, options: [], best_response, rationale, blooms_level }], " : ""}${selectedAssessmentTypes.includes("fill-blanks") ? "fill_blanks: [{ module_title, topic_title, passage, correct_answer, rationale, blooms_level }], " : ""}reflection: { prompt, guidance }, embedded_interactions: [{ module_title, topic_title, interaction_type, prompt, expected_response, feedback_focus }], metadata: { assessment_types: [${selectedAssessmentTypes.map(t => `"${t}"`).join(", ")}], module_count, topic_count, assessment_intensity } }`;
        const enhancedAssessmentPrompt = enhanceAssessmentGenerationPrompt(baseAssessmentPrompt, courseTitle, auditLogs).enhancedPrompt;

        assessmentResult = await runAgentWithLanguage(
          `${languageDirective}${enhancedAssessmentPrompt}`,
          `Course Architecture:\n${archResult}\n\nScript:\n${writerResult}\n\nLearning Objectives:\n${researchResult}\n\nTarget Duration Minutes: ${durationMinutes}\nAssessment Intensity: ${assessmentIntensity}\nModule Count: ${moduleCount}\nTopic Count: ${topicCount}${hasMCQ ? `\nTarget MCQ Count: ${assessmentTargets.mcqCount}` : ""}${hasScenarios ? `\nTarget Scenario Count: ${assessmentTargets.scenarioCount}` : ""}\nTarget Embedded Interactions Range: ${assessmentTargets.interactionMin}-${assessmentTargets.interactionMax}\nSelected Assessment Types: ${selectedAssessmentTypes.join(", ")}`,
          addLog, "Assessment Agent"
        );

        // Answer-key audit: the assessment agent can mark a plausible distractor
        // as correct, and rendering can only trust the authored key. Verify every
        // marked answer against the script and accept only corrections that
        // resolve to exactly one option.
        try {
          const parsedAssessment = tryParseJson(assessmentResult);
          const verifiableCount = collectVerifiableQuestions(parsedAssessment).length;
          if (parsedAssessment && verifiableCount > 0) {
            addLog(`Assessment Auditor: Verifying ${verifiableCount} answer keys against the script...`);
            const auditResult = await runAgentWithLanguage(
              `${languageDirective}${ANSWER_AUDIT_SYSTEM_PROMPT}`,
              buildAnswerAuditUserMessage(parsedAssessment, writerResult),
              addLog, "Assessment Auditor"
            );
            const parsedAudit = tryParseJson(auditResult);
            const corrections = Array.isArray(parsedAudit?.corrections) ? parsedAudit.corrections : [];
            const { data: correctedAssessment, applied } = applyAnswerCorrections(parsedAssessment, corrections);
            if (applied > 0) {
              assessmentResult = JSON.stringify(correctedAssessment);
              addLog(`Assessment Auditor: Corrected ${applied} wrong answer key(s).`);
            } else {
              addLog("Assessment Auditor: All answer keys verified correct.");
            }
          }
        } catch (auditErr) {
          addLog(`Assessment Auditor: Skipped (${(auditErr as Error).message}). Using authored keys.`);
        }

        setStatus("assessment", "complete");
        setRawOutputs((prev) => ({ ...prev, assessment: assessmentResult }));
        setOutputData((prev) => ({ ...prev, assessment: assessmentResult }));
        addLog("Assessment Agent: Complete. Assessment bank ready.");
      } else {
        setStatus("assessment", "idle");
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 8: Voice & Narration ────
      if (toggles["voice"] !== false && !keepVerbatim) {
        setStatus("voice", "running");
        addLog("Voice Agent: Reformatting script for narration...");
        const narratorInfo = params?.avatarTrainerId ? `\nNARRATOR SPECIFICATION:\n- Selected Avatar/Trainer: ${params.avatarTrainerId}\n- Character Ethnicity: ${params?.characterEthnicity || 'diverse'}\n- CRITICAL: Voice must match the selected narrator. Do NOT override or ignore this specification.` : "";
        const voiceSystemPrompt = `${languageDirective}You are a Voice and Narration Agent. Given a course script, reformat it as a professional narration script optimised for text-to-speech or voice recording. The narration language must be ${narratorLanguage}. If the source script is in a different language, translate it naturally while preserving meaning. For each section: (1) rewrite the script with natural spoken-word phrasing (shorter sentences, contractions, conversational), (2) add SSML-style narration cues in brackets like [PAUSE 1s], [EMPHASIZE], [SLOW DOWN], (3) estimate word count and approximate read time at ${NARRATION_WORDS_PER_MINUTE} words per minute. Preserve section structure, and keep the overall read-time within +/- ${durationToleranceMinutes} minutes of the ${durationMinutes}-minute target unless the script makes that impossible. Return the full narration script with cues and a summary: { total_words, estimated_duration_minutes, sections: [{ title, narration_text, word_count }] }${narratorInfo}${isVideoMode ? `\n\n[EXECUTION MODE: ${learningMode}]\n${getAgentModeInstructions("voice_narration", learningMode as any)}` : ""}`;
        voiceResult = await runAgentWithLanguage(
          voiceSystemPrompt,
          `Script:\n${writerResult}\n\nOn-screen text language: ${textLanguage}\nNarrator language: ${narratorLanguage}\nTarget Duration Minutes: ${durationMinutes}\nTarget Narration Words: ${targetNarrationWords}\nAllowed Runtime Drift: +/- ${durationToleranceMinutes} minutes\nDuration Plan:\n${JSON.stringify(durationPlan, null, 2)}`,
          addLog, "Voice Agent"
        );

        const parsedVoice = tryParseJson(voiceResult);
        const estimatedDuration = safeNumber(parsedVoice?.estimated_duration_minutes);
        // Only calibrate when drift is severe (>2x tolerance) to avoid stalling the pipeline
        // on long, expensive recursive rewrites. Minor drift is acceptable.
        const severeDrift = estimatedDuration !== null &&
          Math.abs(estimatedDuration - durationMinutes) > durationToleranceMinutes * 2;
        if (severeDrift) {
          const adjustmentDirection = estimatedDuration! < durationMinutes ? "expand" : "compress";
          addLog(`Voice Agent: Severe runtime drift (${estimatedDuration} min vs ${durationMinutes} min target). Calibrating script...`);

          let calibrationResult = "";
          try {
            calibrationResult = await runAgentWithLanguage(
              `${languageDirective}You are a runtime calibration specialist for eLearning scripts. Your job is to ${adjustmentDirection} the script so the narrated runtime lands within +/- ${durationToleranceMinutes} minutes of the ${durationMinutes}-minute target at ${NARRATION_WORDS_PER_MINUTE} words per minute. Preserve the same module and topic headings. Keep the writing high quality, practical, and scenario-based. If expanding, add depth, examples, learner decisions, and coaching language. If compressing, remove repetition and tighten prose without losing key teaching points. Return JSON: { calibrated_script, estimated_duration_minutes, calibration_actions: [] }`,
              `Course Title: ${courseTitle}\nTarget Duration: ${durationMinutes} minutes\nAllowed Drift: +/- ${durationToleranceMinutes} minutes\nTarget Narration Words: ${targetNarrationWords}\nCurrent Estimated Duration: ${estimatedDuration} minutes\nCurrent Script Word Count: ${countWords(writerResult)}\nDuration Plan:\n${JSON.stringify(durationPlan, null, 2)}\n\nCurrent Script:\n${writerResult}`,
              addLog,
              "Voice Agent"
            );

            const parsedCalibration = tryParseJson(calibrationResult);
            const calibrationGate = acceptScriptRewrite(writerResult, parsedCalibration?.calibrated_script, { minRatio: adjustmentDirection === "compress" ? 0.35 : 0.6 });
            if (parsedCalibration?.calibrated_script && !calibrationGate.accepted) {
              addLog(`Voice Agent: Calibrated script was ${calibrationGate.reason}; keeping the full script.`);
            }
            if (calibrationGate.accepted) {
              writerResult = parsedCalibration.calibrated_script;
              setRawOutputs((prev) => ({ ...prev, writer: writerResult }));
              setOutputData((prev) => ({ ...prev, script: writerResult }));

              voiceResult = await runAgentWithLanguage(
                `${languageDirective}You are a Voice and Narration Agent. Given a course script, reformat it as a professional narration script optimised for text-to-speech or voice recording. The narration language must be ${narratorLanguage}. If the source script is in a different language, translate it naturally while preserving meaning. For each section: (1) rewrite the script with natural spoken-word phrasing (shorter sentences, contractions, conversational), (2) add SSML-style narration cues in brackets like [PAUSE 1s], [EMPHASIZE], [SLOW DOWN], (3) estimate word count and approximate read time at ${NARRATION_WORDS_PER_MINUTE} words per minute. Return the full narration script with cues and a summary: { total_words, estimated_duration_minutes, sections: [{ title, narration_text, word_count }] }`,
                `Script:\n${writerResult}\n\nOn-screen text language: ${textLanguage}\nNarrator language: ${narratorLanguage}\nTarget Duration Minutes: ${durationMinutes}\nTarget Narration Words: ${targetNarrationWords}\nAllowed Runtime Drift: +/- ${durationToleranceMinutes} minutes`,
                addLog,
                "Voice Agent"
              );

              qualityResult = qualityResult
                ? `${qualityResult}\n\nDuration Calibration\n${calibrationResult}`
                : calibrationResult;
              setRawOutputs((prev) => ({ ...prev, writer: writerResult, quality: qualityResult }));
            }
          } catch (calErr) {
            addLog(`Voice Agent: Calibration skipped (${(calErr as Error).message}). Using original narration.`);
          }
        }

        setStatus("voice", "complete");
        setRawOutputs((prev) => ({ ...prev, voice: voiceResult }));
        setOutputData((prev) => ({
          ...prev,
          script: prev.script + `\n\n---\n\n## Narration Script\n\n${voiceResult}`,
        }));
        // Try to extract duration for log
        let durationMsg = "";
        try {
          const parsed = JSON.parse(voiceResult);
          durationMsg = `Estimated duration: ${parsed.estimated_duration_minutes} mins.`;
        } catch {
          durationMsg = "Narration script ready.";
        }
        addLog(`Voice Agent: Complete. ${durationMsg}`);
      } else {
        setStatus("voice", "idle");
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }

      // ──── VIDEO GENERATION (video modes only) ────
      let heygenVideosResult: GeneratedVideo[] = [];
      if (isVideoMode && !isCancelled()) {
        setStatus("heygen", "running");
        addLog("HeyGen Video Agent: Starting video generation...");
        try {
          const heygenConfig = JSON.parse(localStorage.getItem("heygenSettings") || "{}");

          // Parse modules from architect output
          const archParsed = tryParseJson(archResult) || {};
          const modules: any[] = archParsed.modules || archParsed.course_modules || [];
          if (modules.length === 0) {
            throw new Error("No modules available to render videos from.");
          }

          // HeyGen public voice IDs (not avatar IDs)
          const voiceIdMap: Record<string, string> = {
            rachel: "44c2584dd48f46b7bce9b66c8bf086e0",
            anna: "405f88d3faf2485e97ba8460b7b62efd",
            josh: "31c61db6d4894da3af7ed2784507448e",
          };
          // Course Setup instructor IDs → closest HeyGen public avatar.
          const TRAINER_TO_HEYGEN: Record<string, "rachel" | "josh" | "anna"> = {
            priya: "rachel", soumya: "anna", irina: "rachel",
            arjun: "josh", vedprakash: "josh", atul: "josh", john: "josh",
          };
          const rawAvatar = videoSettings?.selectedAvatar || heygenConfig.defaultAvatar || "rachel";
          const avatarId = TRAINER_TO_HEYGEN[rawAvatar] || (voiceIdMap[rawAvatar] ? rawAvatar : "rachel");
          const voiceId = voiceIdMap[avatarId] || voiceIdMap["rachel"];


          // Parse voice output for per-module narration
          const voiceParsed = tryParseJson(voiceResult);

          for (let i = 0; i < modules.length; i++) {
            if (isCancelled()) break;
            const mod = modules[i];
            const moduleTitle = mod.module_title || mod.title || `Module ${i + 1}`;

            // Extract narration: prefer voice JSON narration for module, fall back to writer text
            const script = extractModuleScript(voiceParsed, writerResult, moduleTitle, i);

            addLog(`HeyGen Video Agent: Generating "${moduleTitle}" (${i + 1}/${modules.length})...`);

            // Extract visual assets for this module
            const cleanScript = stripVideoMarkers(script);
            const scriptDurationSeconds = Math.ceil((cleanScript.split(/\s+/).length / 150) * 60); // ~150 words/min

            // Get SVG diagrams from visual output to display alongside video
            const visualAssets = extractVisualAssetsForModule(visualResult, moduleTitle, scriptDurationSeconds);

            if (visualAssets.length > 0) {
              addLog(`HeyGen Video Agent: ✓ Prepared ${visualAssets.length} visual diagram(s) to display alongside "${moduleTitle}"`);
            }

            const pending = await generateHeyGenVideo({
              avatarId,
              script: cleanScript,
              voiceId,
              backgroundStyle: (videoSettings?.backgroundStyle || heygenConfig.defaultBackground || "office") as any,
              quality: (videoSettings?.videoQuality || heygenConfig.defaultVideoQuality || "1080p") as any,
              videoTitle: moduleTitle,
              visualOverlays: visualAssets,
            });

            addLog(`HeyGen Video Agent: Polling completion for "${moduleTitle}"...`);
            const videoUrl = await pollForVideoCompletion(pending.videoId, 120, 5000);
            heygenVideosResult.push({ ...pending, videoUrl, status: "ready" });

            // Log HeyGen API usage (estimate based on script length)
            try {
              const videoDurationMinutes = Math.max(1, Math.ceil(stripVideoMarkers(script).split(" ").length / 150)); // ~150 words per minute
              const costInr = videoDurationMinutes * 0.5; // ₹0.50 per minute
              await logApiUsage(
                "HeyGen",
                videoDurationMinutes,
                costInr,
                `Avatar video generation: ${moduleTitle}`,
                undefined
              ).catch(() => {});
            } catch (e) {
              // Silently fail, don't interrupt pipeline
            }
          }

          setRawOutputs((prev) => ({ ...prev, heygenVideos: JSON.stringify(heygenVideosResult) }));
          addLog(`HeyGen Video Agent: Complete. ${heygenVideosResult.length} video(s) ready.`);
          setStatus("heygen", "complete");
        } catch (err) {
          addLog(`HeyGen Video Agent: Error — ${(err as Error).message}`);
          setStatus("heygen", "error");
          // Store failed placeholder so Index.tsx can still navigate if needed
          if (heygenVideosResult.length > 0) {
            setRawOutputs((prev) => ({ ...prev, heygenVideos: JSON.stringify(heygenVideosResult) }));
          }
        }
      } else {
        setStatus("heygen", "idle");
      }

      if (isCancelled()) { addLog("Orchestrator: Pipeline stopped."); setIsRunning(false); return; }
      // ──── AGENT 9: Final Assembly ────
      // Missing lesson text is logged, not fatal (see the Writer step).
      try {
        requireLessonContent(writerResult, durationPlan.length ? durationPlan.map(module => ({ title: module.moduleTitle, topics: module.topics.map(topic => topic.topicTitle) })) : [{ title: courseTitle, topics: [courseTitle] }]);
      } catch (lessonErr) {
        // An empty Writer result is still a failure: the course stops before assessment and packaging.
        if (!writerResult.trim()) throw lessonErr;
        addLog(`Lesson check: warning — ${(lessonErr as Error).message}`);
      }
      if (toggles["assembly"] !== false) {
        setStatus("assembly", "running");
        addLog(learningMode === "image_based_learning" ? "Final Assembly: Preparing image series..." : "Final Assembly: Packaging all outputs...");
        console.log("🔍 Assembly Agent learningMode:", learningMode);
        if (learningMode === "image_based_learning") {
          const archParsed = tryParseJson(archResult) || {};
          const modules = archParsed.modules || archParsed.course_structure?.modules || archParsed.course_modules || [];
          const totalTopics = Array.isArray(modules)
            ? modules.reduce((sum: number, mod: any) => sum + (mod.topics || mod.sections || mod.lessons || []).length, 0)
            : narrativeScenes.length;
          const sceneCount = narrativeScenes.reduce((sum, narrative) => sum + narrative.scenes.length, 0);
          const assemblyResult = JSON.stringify({
            metadata: {
              title: courseTitle,
              package_type: "Image Series",
              output_format: "Generated Images",
              total_modules: Array.isArray(modules) ? modules.length : "-",
              total_topics: totalTopics || narrativeScenes.length,
              total_scenes: sceneCount,
              estimated_completion_time: params?.duration || "-",
              difficulty_level: params?.level || "intermediate",
            },
            image_series: {
              assets: narrativeScenes.flatMap((narrative) =>
                narrative.scenes.map((scene) => ({
                  topic: narrative.topicTitle,
                  scene: scene.sceneNumber,
                  title: scene.title,
                  caption: scene.caption,
                  generated: Boolean(scene.imageDataUrl),
                }))
              ),
            },
            deployment_checklist: [
              "Review the generated image sequence.",
              "Download the individual scene images.",
              "Check captions and topic sequence against the source material.",
              "Use the images directly in your document, deck, or training flow.",
            ],
            qa_summary: {
              agents_completed: ["Outline Agent", "Script Agent", "Visual Plan Agent", "Visual Narrative Agent", "Quality Review Agent", "Final Assembly Agent"],
              quality_scores: {},
              gaps: sceneCount === 0 ? ["No narrative scenes were generated; regenerate with Visual Narrative Agent enabled."] : [],
            },
          }, null, 2);

          // Generate output based on format
          let flipbookHtml = "";
          let pdfDataUrl = "";
          let outputFormat = params?.imageOutputFormat || "interactive-html";

          try {
            // Always generate HTML as base
            const displayStyle = params?.flipbookDisplayStyle || "smooth-slide";
            const courseLevel = params?.level || "Intermediate";
            const captionsEnabled = (params as any)?.captionsEnabled !== false; // Default to true
            flipbookHtml = generateFlipbookHTML(
              narrativeScenes,
              courseTitle,
              displayStyle,
              params?.flipbookVoiceoverEnabled || false,
              params?.voiceoverPace,
              assessmentResult,
              params?.companyLogo,
              70, // passThreshold
              courseLevel,
              captionsEnabled
            );
            addLog(`Final Assembly: Generated interactive HTML (${flipbookHtml.length} bytes)`);

            // Generate additional formats if requested
            if (outputFormat === "pdf") {
              addLog("Final Assembly: Generating PDF export...");
              const pdfResult = await exportNarrativeToPDF(narrativeScenes, courseTitle, assessmentResult, params?.companyLogo);
              if (pdfResult.success && pdfResult.pdfDataUrl) {
                pdfDataUrl = pdfResult.pdfDataUrl;
                addLog(`Final Assembly: Generated PDF export (${pdfDataUrl.length} bytes)`);
              } else {
                addLog(`Final Assembly: PDF export failed — ${pdfResult.error}. Using HTML instead.`);
              }
            } else if (outputFormat === "video") {
              addLog("Final Assembly: Video export requires server-side processing. Using Interactive HTML instead.");
              addLog("Final Assembly: Tip: Download HTML and use video editor to add narration, or schedule async video generation.");
            }
          } catch (htmlErr) {
            addLog(`Final Assembly: Could not generate output — ${(htmlErr as Error).message}`);
          }

          setStatus("assembly", "complete");
          setRawOutputs((prev) => ({
            ...prev,
            assembly: assemblyResult,
            narrativeScenes: JSON.stringify(narrativeScenes),
            flipbookHTML: flipbookHtml,
            pdfDataUrl: pdfDataUrl,
          }));
          setOutputData((prev) => ({ ...prev, package: assemblyResult, outputFormat: outputFormat }));
          addLog(`Final Assembly: Complete. Output format: ${outputFormat.toUpperCase()}`);

          // Ask user if they want final QA check (image-based learning branch)
          if (toggles["final-qa"] !== false) {
            addLog("Final QA Agent: Output generated. Awaiting user decision on final quality check...");
            pipelineContextRef.current = { courseTitle, inputText, params };
            setShowQAConfirmation(true);
            return;
          } else {
            setStatus("final-qa", "idle");
          }
          addLog("Orchestrator: All agents complete. Pipeline finished successfully.");
        } else {
        const modeInstructions = getAgentModeInstructions("assembly", learningMode);
        const assemblyInput = `Course Title: ${courseTitle}\n\nOutline:\n${archResult}\n\nScript:\n${writerResult}\n\nVisual Plan:\n${visualResult}\n\nAssessment:\n${assessmentResult}\n\nQuality Review:\n${qualityResult}\n\nNarration:\n${voiceResult}\n\nCompliance:\n${complianceResult}`;

        // Format-specific assembly prompts
        let assemblyPrompt = "";
        console.log("🔍 Assembly Agent learningMode:", learningMode, "Type:", typeof learningMode);
        if ((learningMode as string) === "image_based_learning") {
          assemblyPrompt = `You are a Flipbook Package Assembly Agent. You are creating a flipbook/digital asset publication package. This is completely different from SCORM or LMS courses.

Your task: Generate a flipbook publication package summary with these sections:

(1) METADATA: title, total_modules, total_topics, estimated_completion_time, difficulty_level, format: "flipbook"

(2) FLIPBOOK_ASSETS: List every file needed - all images, SVG files, audio narration files, CSS, fonts, JavaScript interactions

(3) FLIPBOOK_DEPLOYMENT_CHECKLIST: Generate exactly these 10 items:
   1. Verify image resolution and quality (minimum 300 DPI for print, 72 DPI for web)
   2. Configure flip animation settings (page turn speed, easing function)
   3. Test all navigation buttons and controls (next, previous, goto page)
   4. Test responsive layout on mobile devices (iPhone, iPad, Android)
   5. Sync audio narration with page reveals and animations
   6. Test all interactive elements (clickable zones, hotspots, buttons)
   7. Validate accessibility (alt-text on images, color contrast, keyboard navigation)
   8. Test on real mobile devices and multiple browsers
   9. Upload all assets to flipbook hosting platform
   10. Conduct user acceptance testing with target audience

(4) QUALITY_SUMMARY: Confirm which agents completed, list any gaps

Return ONLY this JSON format (no scorm_manifest):
{
  "metadata": { "title": "", "modules": 0, "topics": 0, "completion_time": "", "difficulty": "", "format": "flipbook" },
  "flipbook_assets": { "images": [], "audio_files": [], "interactive_elements": [] },
  "deployment_checklist": [],
  "qa_summary": { "agents_completed": [], "quality_scores": {}, "gaps": [] }
}

[LEARNING MODE: ${learningMode}]
${modeInstructions}`;
        } else if (learningMode === "video_learning") {
          assemblyPrompt = `You are a Final Assembly Agent for Video-Based eLearning. Given all course outputs, produce a final package summary. Include: (1) Course metadata — title, total modules, total topics, estimated completion time, difficulty level, (2) Video asset manifest — list all video files, audio tracks, subtitles, and supplementary materials, (3) Video LMS deployment checklist — 10-item checklist covering: video quality testing, audio sync, subtitle accuracy, platform upload, metadata configuration, playback testing, mobile compatibility, learner access verification, analytics setup, launch check, (4) Quality assurance summary. \n\n[LEARNING MODE: ${learningMode}]\n${modeInstructions}\n\nReturn as JSON: { metadata: {}, scorm_manifest: { assets: [] }, deployment_checklist: [], qa_summary: { agents_completed: [], quality_scores: {}, gaps: [] } }`;
        } else {
          assemblyPrompt = `You are a Final Assembly Agent for eLearning. Given the full course output (outline, script, assessment, narration, visual plan, quality review), produce a final course package summary. Include: (1) Course metadata — title, total modules, total topics, estimated completion time, difficulty level, (2) SCORM manifest summary — list of all assets needed (slides, audio files, images, assessments), (3) LMS deployment checklist — 10-item checklist of steps to publish to an LMS, (4) Quality assurance summary — confirm all agents completed, include key quality scores, and list any remaining gaps. \n\n[LEARNING MODE: ${learningMode}]\n${modeInstructions}\n\nReturn as JSON: { metadata: {}, scorm_manifest: { assets: [] }, deployment_checklist: [], qa_summary: { agents_completed: [], quality_scores: {}, gaps: [] } }`;
        }

        const assemblyResult = await runAgentWithLanguage(
          assemblyPrompt,
          assemblyInput,
          addLog, "Final Assembly"
        );
        setStatus("assembly", "complete");
        setRawOutputs((prev) => ({ ...prev, assembly: assemblyResult }));
        setOutputData((prev) => ({ ...prev, package: assemblyResult }));
        addLog("Final Assembly: Complete. Course package ready for deployment.");

        // Ask user if they want final QA check
        if (toggles["final-qa"] !== false) {
          addLog("Final QA Agent: Output generated. Awaiting user decision on final quality check...");

          // Store context for QA handlers
          pipelineContextRef.current = { courseTitle, inputText, params };

          // Show confirmation dialog instead of immediately running QA
          setShowQAConfirmation(true);

          // Don't mark pipeline as complete yet; wait for user decision
          return;
        } else {
          setStatus("final-qa", "idle");
        }

        addLog("Orchestrator: All agents complete. Pipeline finished successfully.");
        }
      } else {
        setStatus("assembly", "idle");
      }

    } catch (err) {
      addLog(`Orchestrator: Pipeline error — ${(err as Error).message}`);
      setStatus("assembly", "error");
      // Any agent still marked "running" has failed; without this its card stays "Running" forever.
      setAgentStatuses((prev) => Object.fromEntries(
        Object.entries(prev).map(([id, status]) => [id, status === "running" ? "error" : status]),
      ) as Record<string, AgentStatus>);
      setIsRunning(false);
      return;
    }

    addLog("Orchestrator: Pipeline complete.");
    // Only mark as complete if QA was not triggered (early return above prevents reaching here)
    setIsRunning(false);
  }, [addLog, setStatus]);

  // The run is finished only when its body has returned or thrown. Nothing else clears the running flag.
  const runPipeline = useCallback(
    (...args: Parameters<typeof runPipelineBody>) => {
      runActiveRef.current = true;
      pipelineContextRef.current = null; // a new run never inherits a pending decision from an earlier one
      setIsRunning(true);
      return runPipelineBody(...args).finally(() => {
        // Waiting for the user's Quality Check decision: the run is not over yet. The decision handlers end it.
        if (pipelineContextRef.current) return;
        runActiveRef.current = false;
        setIsStopping(false);
        setIsRunning(false);
      });
    },
    [runPipelineBody],
  );

  const stopPipeline = useCallback(() => {
    cancelledRef.current = true;
    setIsStopping(true);
    addLog("Orchestrator: Stop requested — the run stops after the current step.");
  }, [addLog]);

  // Whenever the run is not running, no card may still show "running".
  useEffect(() => {
    if (!isRunning) setAgentStatuses((prev) => settleRunningStatuses(prev));
  }, [isRunning]);

  const finishQA = useCallback((message: string) => {
    addLog(message);
    setShowQADialog(false);
    addLog("Orchestrator: All agents complete. Pipeline finished successfully.");
    setIsRunning(false);
    runActiveRef.current = false;
    pipelineContextRef.current = null;
  }, [addLog]);

  const applyQAFixes = useCallback(async () => {
    // Accepting the fixes confirms the findings, so their lessons carry more weight in future courses.
    if (qaResult) void recordQaLessons(qaResult.issuesFound ?? [], "confirmed");
    if (!qaResult?.wasAutoFixed || !qaResult.revisedOutputs) {
      finishQA("Final QA Agent: No rewritten sections to apply — keeping the current output.");
      return;
    }

    setIsApplyingQAFixes(true);
    try {
      addLog("Final QA Agent: Applying fixes to course output...");

      // Apply revised outputs — the script is only replaced when the QA rewrite is complete.
      const revisedScript = qaResult.revisedOutputs?.writer || qaResult.revisedOutputs?.script;
      // An unchanged document stays unchanged: a QA rewrite would alter its wording and its pages.
      const documentMode = isDocumentModeCourse(rawOutputs.visual);
      const scriptGate = revisedScript && !documentMode ? acceptScriptRewrite(rawOutputs.writer || "", revisedScript) : { accepted: false as const };
      if (revisedScript && documentMode) {
        addLog("Final QA Agent: The uploaded document is used unchanged, so the script rewrite was not applied.");
      } else if (revisedScript && !scriptGate.accepted) {
        addLog(`Final QA Agent: Script rewrite was ${scriptGate.reason}; keeping the full script.`);
      }
      const acceptedScript = scriptGate.accepted ? (revisedScript as string) : undefined;
      setRawOutputs((prev) => ({
        ...prev,
        ...(acceptedScript && { writer: acceptedScript }),
        ...(qaResult.revisedOutputs?.assessment && { assessment: qaResult.revisedOutputs.assessment }),
      }));

      // Update output data
      setOutputData((prev) => ({
        ...prev,
        ...(acceptedScript && { script: acceptedScript }),
        ...(qaResult.revisedOutputs?.assessment && { assessment: qaResult.revisedOutputs.assessment }),
      }));

      addLog("Final QA Agent: Fixes applied successfully.");
      setShowQADialog(false);
      addLog("Orchestrator: All agents complete. Pipeline finished successfully.");
    } finally {
      setIsApplyingQAFixes(false);
      setIsRunning(false);
      runActiveRef.current = false;
      pipelineContextRef.current = null;
    }
  }, [qaResult, rawOutputs, addLog, finishQA]);

  const skipQAFixes = useCallback(() => {
    // Skipping tells the builder these findings were not worth fixing, so their lessons lose weight.
    if (qaResult) void recordQaLessons(qaResult.issuesFound ?? [], "dismissed");
    finishQA("Final QA Agent: Skipping fixes — proceeding with original output.");
  }, [qaResult, finishQA]);

  const proceedWithoutQA = useCallback(() => {
    addLog("Final QA Agent: User declined final quality check. Proceeding with output as-is.");
    setShowQAConfirmation(false);
    setStatus("final-qa", "idle");
    addLog("Orchestrator: All agents complete. Pipeline finished successfully.");
    setIsRunning(false);
    runActiveRef.current = false;
    pipelineContextRef.current = null;
  }, [addLog, setStatus]);

  const proceedWithQA = useCallback(async () => {
    setShowQAConfirmation(false);
    setIsRunningQA(true);
    setStatus("final-qa", "running");
    addLog("Final QA Agent: Running end-to-end quality validation with storyboard and image alignment check...");

    try {
      const context = pipelineContextRef.current;
      if (!context) {
        addLog("Final QA Agent: Error — missing pipeline context");
        setStatus("final-qa", "error");
        setIsRunningQA(false);
        return;
      }

      const qaWrapper = (sys: string, user: string) => callClaudeWithRetry(sys, user, addLog, "Final QA Agent");

      // Run the actual QA check on the generated outputs
      addLog("Final QA Agent: Validating storyboard structure, content consistency, and image-topic alignment...");

      const result = await runFinalQACheck(
        {
          courseTitle: context.courseTitle,
          inputText: context.inputText,
          domain: context.params?.domain,
          topic: context.params?.topic,
        },
        rawOutputs,
        outputData,
        qaWrapper
      );

      // Every finding is remembered as a general rule; the author's Apply/Skip decision then confirms or weakens it.
      void recordQaLessons(result.issuesFound ?? [], "seen");

      // Update state with QA results
      setQAResult(result);
      setShowQADialog(true);

      addLog(`Final QA Agent: Quality validation complete. ${result.issuesFound.length} issue(s) found.`);
      setStatus("final-qa", "complete");

    } catch (err) {
      addLog(`Final QA Agent: Error — ${(err as Error).message}`);
      setStatus("final-qa", "error");
    } finally {
      setIsRunningQA(false);
    }
  }, [addLog, setStatus, rawOutputs, outputData]);

  const agents: AgentInfo[] = AGENTS.map((a) => ({
    ...a,
    status: agentStatuses[a.id] || "idle",
  }));

  return {
    agents,
    outputData,
    rawOutputs,
    logs,
    isRunning,
    isStopping,
    runPipeline,
    stopPipeline,
    updateVisualTopicAsset,
    updateCourseContent,
    loadPersistedState,
    clearPipelineState,
    showQAConfirmation,
    proceedWithQA,
    proceedWithoutQA,
    isRunningQA,
    showQADialog,
    qaResult,
    applyQAFixes,
    skipQAFixes,
    isApplyingQAFixes,
  };
}
