// Turns a saved course (course draft) into the same shape the Edit SCORM page gets from an uploaded
// package, so a generated course can be opened and edited without first exporting a zip.
import type { CourseDraft } from "@/lib/courseDrafts";
import type { ImportedCourse } from "@/lib/scormImport";

/** A course has content to edit when the writer produced a script. */
export function draftHasContent(draft: CourseDraft): boolean {
  return Boolean(draft.rawOutputs?.writer || draft.outputData?.script);
}

/** Same field mapping as the course library's SCORM export, so both paths build the same learner props. */
export function draftToImportedCourse(draft: CourseDraft): ImportedCourse {
  const raw = draft.rawOutputs ?? ({} as CourseDraft["rawOutputs"]);
  const out = draft.outputData;
  const rawOutputs = {
    research: raw.research || "",
    architect: raw.architect || out?.outline || "{}",
    writer: raw.writer || out?.script || "",
    assessment: out?.assessment || "{}",
    visual: raw.visual || "{}",
    animation: raw.animation || "",
    youtube: raw.youtube || "",
    compliance: raw.compliance || "",
    quality: raw.quality || "",
    voice: raw.voice || "",
    assembly: raw.assembly || out?.package || "",
    "final-qa": raw["final-qa"] || "",
    avatar: raw.avatar || "",
    heygenVideos: raw.heygenVideos || "",
    narrativeScenes: raw.narrativeScenes || "",
    flipbookHTML: raw.flipbookHTML || "",
    // Edits saved from the editor are stored here and take precedence over the generated screens.
    ...(raw.slidesOverride ? { slidesOverride: raw.slidesOverride } : {}),
  } as CourseDraft["rawOutputs"];

  const params = draft.courseParams;
  const title = draft.title || "Untitled Course";
  return {
    courseTitle: title,
    props: {
      courseTitle: title,
      rawOutputs,
      avatarTrainerId: params?.avatarTrainerId,
      courseDuration: params?.duration,
      assessmentIntensity: params?.assessmentIntensity,
      slideLayout: params?.slideLayout,
      insertedVideos: (draft.workflowClips ?? []).map((clip: any) => ({
        videoId: clip.videoId || clip.id,
        title: clip.title || clip.customName || "Video resource",
        channelTitle: clip.channelTitle || "",
        thumbnail: clip.thumbnail || "",
        duration: clip.duration || "",
        startTime: clip.startTime || "0:00",
        endTime: clip.endTime || "0:00",
        moduleTitle: clip.insertAfterModule || clip.moduleTitle || "",
        afterSlide: clip.afterSlide ?? -1,
      })),
    },
  };
}
