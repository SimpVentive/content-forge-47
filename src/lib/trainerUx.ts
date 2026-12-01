// Plain-language rules for the trainer video screens. Pure functions: no network, no storage.
import { estimateSeconds, type JobStatus } from "@/lib/moduleJobs";

/** The most one trainer video may cost. The server reads its real cap from MODULE_JOB_MAX_USD; this is what the screens say. */
export const TRAINER_JOB_CAP_USD = 5;

export type Role = "creator" | "admin" | "member";

/** Creators and admins can start, approve and reject. Members can only look. */
export function canManageVideos(role: Role | string | null): boolean {
  return role === "creator" || role === "admin";
}

export const MEMBER_NOTE = "Only creators and admins can start or approve a video.";

export type TrainerFacts = { consent: boolean; voice_status: string; base_clip_count: number };

/** Whether a trainer can be used now, and if not, what is missing and who fixes it. */
export function trainerReadiness(t: TrainerFacts): { ready: boolean; text: string } {
  if (!t.consent) return { ready: false, text: "Needs consent. Ask the trainer's owner to record it." };
  if (t.voice_status !== "ready") return { ready: false, text: "Needs a voice. Ask your admin to check it." };
  if (t.base_clip_count <= 0) return { ready: false, text: "Needs a base clip. Ask your admin to upload one." };
  return { ready: true, text: "Ready" };
}

/** The cost line: "About $1.20, up to $5 maximum". */
export function costLine(estimate: number): string {
  return `About $${estimate.toFixed(2)}, up to $${TRAINER_JOB_CAP_USD} maximum`;
}

/** True when the estimate is over the cap, so the video cannot be started. */
export function overCap(estimate: number): boolean {
  return estimate > TRAINER_JOB_CAP_USD;
}

/** Length of the script in minutes, for the Script step ("About 2.1 minutes"). */
export function scriptMinutesLine(script: string): string {
  const minutes = estimateSeconds(script) / 60;
  if (minutes <= 0) return "No script yet";
  return `About ${minutes.toFixed(1)} minutes`;
}

/**
 * Cleans one line of narration for the voice. It removes only:
 * (a) a speaker label at the start of the line ("Narrator:", "Trainer:", "Speaker:"), and
 * (b) the same label straight after a sentence end (". ", "! ", "? "), e.g. "Stay calm. Narrator: Welcome".
 * The mid-text label must be capitalised, so "the narrator: he said" is left alone. Square-bracket stage directions
 * such as [pause] are removed too. Parentheses and all other text are never touched.
 */
const MID_TEXT_LABEL_TEST = /[.!?]\s+(Narrator|Trainer|Speaker)\s*:/;
const MID_TEXT_LABEL = /([.!?])(\s+)(Narrator|Trainer|Speaker)\s*:\s*/g;

export function cleanNarrationLine(line: string): string {
  const hadBrackets = /\[[^\]]*\]/.test(line);
  const hadLabel = /^\s*(narrator|trainer|speaker)\s*:/i.test(line) || MID_TEXT_LABEL_TEST.test(line);
  if (!hadBrackets && !hadLabel) return line;
  let out = line.replace(/\[[^\]]*\]/g, "");
  out = out.replace(/^\s*(narrator|trainer|speaker)\s*:\s*/i, "");
  out = out.replace(MID_TEXT_LABEL, "$1$2");
  return (hadBrackets ? out.replace(/[ \t]{2,}/g, " ") : out).trim();
}

/** The narration text for the voice: each line cleaned, empty lines dropped. */
export function cleanNarration(text: string): string {
  return text
    .split("\n")
    .map(cleanNarrationLine)
    .filter((line) => line.trim().length > 0)
    .join("\n");
}

export const PROGRESS_STEPS = ["Voice", "Lip-sync", "Checking", "Ready for review"] as const;

export type StepState = "done" | "active" | "todo";

/** The plain steps for a job, from its status. The worker reports only "generating", so the steps inside it are not separate. */
export function progressSteps(status: JobStatus): { label: string; state: StepState }[] {
  const all = (state: StepState) => PROGRESS_STEPS.map((label) => ({ label, state }));
  switch (status) {
    case "queued":
      return all("todo");
    case "generating":
      return PROGRESS_STEPS.map((label, i) => ({ label, state: i < 2 ? "active" : "todo" }));
    case "ready_for_review":
    case "published":
    case "rejected":
      return all("done");
    case "failed":
      return all("todo");
  }
}

/** A short plain reason for a failed job. The raw error text is never shown. */
export function failureReason(error: string | null): string {
  const text = (error ?? "").toLowerCase();
  if (/cap|over the|maximum|too expensive/.test(text)) return "The estimate is over the limit. Shorten the script and try again.";
  if (/clip|no base|footage/.test(text)) return "The trainer has no usable base clip. Ask your admin to check the clips.";
  if (/voice|eleven/.test(text)) return "The voice could not be made. Ask your admin to check the voice.";
  if (/stale|stopped|no progress|worker/.test(text)) return "The video stopped part-way. Retry to start it again.";
  return "The video could not be made. Retry. If it fails again, tell your admin.";
}

/** The status shown for a job in the list. */
export function jobStatusLine(status: JobStatus, error: string | null): string {
  switch (status) {
    case "queued": return "Waiting to start";
    case "generating": return "Making the video";
    case "ready_for_review": return "Ready for you to check";
    case "failed": return failureReason(error);
    case "published": return "Published";
    case "rejected": return "Rejected";
  }
}
