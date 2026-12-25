import { describe, expect, it } from "vitest";
import { draftHasContent, draftToImportedCourse } from "@/lib/scormDraftSource";
import type { CourseDraft } from "@/lib/courseDrafts";

const base = {
  id: "d1",
  title: "Fire safety",
  inputText: "",
  courseParams: { avatarTrainerId: "t1", duration: "10 minutes", assessmentIntensity: "standard", slideLayout: { maxLines: 8 } },
  workflowClips: [{ id: "c1", videoId: "v1", title: "Clip", startTime: "0:10", endTime: "0:40", insertAfterModule: "Intro", afterSlide: 2 }],
  rawOutputs: { writer: "Slide 1: Exits\nKnow the exits." },
  outputData: { outline: "", script: "Slide 1: Exits", assessment: "{}", package: "" },
  savedAt: "2026-01-01T00:00:00Z",
} as unknown as CourseDraft;

describe("draftToImportedCourse", () => {
  it("maps a generated course into the package shape the editor reads", () => {
    const imported = draftToImportedCourse(base);
    expect(imported.courseTitle).toBe("Fire safety");
    expect(imported.props.rawOutputs.writer).toBe("Slide 1: Exits\nKnow the exits.");
    expect(imported.props.avatarTrainerId).toBe("t1");
    expect(imported.props.courseDuration).toBe("10 minutes");
    expect(imported.props.slideLayout).toEqual({ maxLines: 8 });
    expect(imported.props.insertedVideos[0]).toMatchObject({ videoId: "v1", moduleTitle: "Intro", afterSlide: 2 });
  });

  it("keeps screens saved from the editor so reopening shows the edits", () => {
    const edited = { ...base, rawOutputs: { ...base.rawOutputs, slidesOverride: [{ type: "content", content: "Edited" }] } } as unknown as CourseDraft;
    expect(draftToImportedCourse(edited).props.rawOutputs.slidesOverride).toEqual([{ type: "content", content: "Edited" }]);
  });

  it("falls back to the output data when raw outputs are missing", () => {
    const sparse = { ...base, rawOutputs: undefined } as unknown as CourseDraft;
    const imported = draftToImportedCourse(sparse);
    expect(imported.props.rawOutputs.writer).toBe("Slide 1: Exits");
    expect(imported.courseTitle).toBe("Fire safety");
  });

  it("only lists courses that have a script to edit", () => {
    expect(draftHasContent(base)).toBe(true);
    expect(draftHasContent({ ...base, rawOutputs: {}, outputData: { script: "" } } as unknown as CourseDraft)).toBe(false);
  });
});
