import type { TrainerMedia } from "@/lib/avatarTrainers";

export interface LearnerExportMedia {
  trainerMedia?: TrainerMedia;
  audioBySlide?: Record<number, string>;
  /** Exact text each cached audio clip speaks; clips whose text no longer matches are discarded. */
  audioTextBySlide?: Record<number, string>;
  /** Voice ID that generated each cached audio clip; prevents reusing another voice's audio or mouth track. */
  audioVoiceBySlide?: Record<number, string>;
  /** Precomputed 50 fps mouth tracks keyed by slide index, so preview and offline SCORM stay synced from frame 0. */
  mouthTracksBySlide?: Record<number, string>;
  introImages?: Record<number, string>;
  /** A custom trainer packaged with the course: its own name, photo and voice. */
  customTrainer?: { name: string; photoUrl: string; voiceId: string; voiceStatus: string; voiceError: string | null; photoSprites?: { slight: string; open: string; blink: string } | null };
  /** Saved talking videos keyed by the screen's narration text, with the file path inside the package. */
  talkingClips?: Record<string, { status: string; video_url: string | null }>;
}

// Session-only authored media; no credentials or learner answers are retained.
export const learnerExportMedia = new Map<string, LearnerExportMedia>();