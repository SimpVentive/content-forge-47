import { describe, expect, it } from "vitest";
import {
  MEMBER_NOTE,
  cleanNarration,
  cleanNarrationLine,
  TRAINER_JOB_CAP_USD,
  canManageVideos,
  costLine,
  failureReason,
  jobStatusLine,
  overCap,
  progressSteps,
  scriptMinutesLine,
  trainerReadiness,
} from "@/lib/trainerUx";

describe("trainer readiness", () => {
  it("names what is missing and who fixes it, in order", () => {
    expect(trainerReadiness({ consent: false, voice_status: "ready", base_clip_count: 3 }).text)
      .toBe("Needs consent. Ask the trainer's owner to record it.");
    expect(trainerReadiness({ consent: true, voice_status: "new", base_clip_count: 3 }).text)
      .toBe("Needs a voice. Ask your admin to check it.");
    expect(trainerReadiness({ consent: true, voice_status: "ready", base_clip_count: 0 }).text)
      .toBe("Needs a base clip. Ask your admin to upload one.");
  });

  it("is ready only when consent, voice and clips are all in place", () => {
    expect(trainerReadiness({ consent: true, voice_status: "ready", base_clip_count: 1 })).toEqual({ ready: true, text: "Ready" });
  });
});

describe("cost and cap", () => {
  it("the cap is $5", () => {
    expect(TRAINER_JOB_CAP_USD).toBe(5);
  });

  it("reads 'About $X, up to $5 maximum'", () => {
    expect(costLine(1.2)).toBe("About $1.20, up to $5 maximum");
  });

  it("is over the cap only above $5", () => {
    expect(overCap(5)).toBe(false);
    expect(overCap(5.01)).toBe(true);
  });
});

describe("minutes", () => {
  it("gives the length in minutes", () => {
    expect(scriptMinutesLine("")).toBe("No script yet");
    // 150 words is one minute at the estimate's pace.
    expect(scriptMinutesLine(Array(150).fill("word").join(" "))).toBe("About 1.0 minutes");
  });
});

describe("progress steps", () => {
  it("shows Voice, Lip-sync, Checking and Ready for review", () => {
    expect(progressSteps("queued").map((s) => s.label)).toEqual(["Voice", "Lip-sync", "Checking", "Ready for review"]);
    expect(progressSteps("queued").every((s) => s.state === "todo")).toBe(true);
  });

  it("marks the work in progress and the finished steps", () => {
    expect(progressSteps("generating").map((s) => s.state)).toEqual(["active", "active", "todo", "todo"]);
    expect(progressSteps("ready_for_review").every((s) => s.state === "done")).toBe(true);
  });
});

describe("failure reasons", () => {
  it("gives a short plain reason, never the raw error", () => {
    expect(failureReason("per-job cap exceeded: $7.20")).toMatch(/over the limit/);
    expect(failureReason("no base clips found in storage")).toMatch(/base clip/);
    expect(failureReason("ElevenLabs refused the request (HTTP 401)")).toMatch(/voice/);
    expect(failureReason("worker stopped: no progress for 46 minutes")).toMatch(/stopped part-way/);
    expect(failureReason("Traceback (most recent call last): KeyError")).toMatch(/could not be made/);
    expect(failureReason("KeyError")).not.toMatch(/KeyError/);
  });

  it("job status lines read in plain words", () => {
    expect(jobStatusLine("ready_for_review", null)).toBe("Ready for you to check");
    expect(jobStatusLine("failed", "no base clips")).toMatch(/base clip/);
  });
});

describe("who can act", () => {
  it("only creators and admins can start, approve or reject", () => {
    expect(canManageVideos("creator")).toBe(true);
    expect(canManageVideos("admin")).toBe(true);
    expect(canManageVideos("member")).toBe(false);
    expect(canManageVideos(null)).toBe(false);
    expect(MEMBER_NOTE).toBe("Only creators and admins can start or approve a video.");
  });
});

describe("narration cleaning", () => {
  it("removes a speaker label at the start of a line", () => {
    expect(cleanNarrationLine("Narrator: Welcome to the module.")).toBe("Welcome to the module.");
    expect(cleanNarrationLine("Trainer: Let us begin.")).toBe("Let us begin.");
  });

  it("removes square-bracket stage directions", () => {
    expect(cleanNarrationLine("[pause] Adaptability matters [show chart] here.")).toBe("Adaptability matters here.");
    expect(cleanNarrationLine("Welcome [pause] to the module.")).toBe("Welcome to the module.");
  });

  it("leaves a normal sentence with parentheses exactly as it is", () => {
    const sentence = "The rule (see page 3) applies (always), even (rarely) today.";
    expect(cleanNarrationLine(sentence)).toBe(sentence);
    expect(cleanNarration(sentence)).toBe(sentence);
  });

  it("keeps parentheses next to a stage direction", () => {
    expect(cleanNarrationLine("Keep calm (really) [pause] now.")).toBe("Keep calm (really) now.");
  });

  it("leaves a speaker word in the middle of a sentence alone", () => {
    expect(cleanNarrationLine("She said Narrator: hello.")).toBe("She said Narrator: hello.");
  });

  it("removes the label after a sentence end (the probe example)", () => {
    const probe = "Adaptability matters here. [PAUSE 2s] Stay calm. Visual: a desk with a laptop. [VISUAL: slide one] Narrator: Welcome to the module. (Pause for a moment.) Next point follows.";
    expect(cleanNarrationLine(probe)).toBe("Adaptability matters here. Stay calm. Visual: a desk with a laptop. Welcome to the module. (Pause for a moment.) Next point follows.");
  });

  it("removes a capitalised label after ! or ? too", () => {
    expect(cleanNarrationLine("Ready? Trainer: Yes! Speaker: Go on.")).toBe("Ready? Yes! Go on.");
  });

  it("leaves a lowercase 'narrator:' mid-sentence unchanged", () => {
    expect(cleanNarrationLine("the narrator: he said, and left.")).toBe("the narrator: he said, and left.");
    expect(cleanNarrationLine("It was clear. the narrator: he said.")).toBe("It was clear. the narrator: he said.");
  });

  it("leaves a capitalised label mid-sentence (no sentence end before it) unchanged", () => {
    expect(cleanNarrationLine("The narrator: he said, and left.")).toBe("The narrator: he said, and left.");
  });

  it("cleans line by line and drops lines that become empty", () => {
    expect(cleanNarration("Narrator: One.\n[pause]\nTrainer: Two (really).")).toBe("One.\nTwo (really).");
  });
});
