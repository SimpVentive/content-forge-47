// SCORM editor: upload a ContentForge SCORM package, change its screens, save them to My Courses,
// or download the edited package. Only the platform admin and the team creator can open it.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { canEditScormPackages, fetchTeamRole } from "@/lib/scormEditAccess";
import { readContentForgePackage, type ImportedCourse } from "@/lib/scormImport";
import { deleteScreen, insertTextScreenAfter, removeScreenImage, setScreenImage, setScreenText, type EditableSlide } from "@/lib/slideEdits";
import { createDraftId, listCourseDraftsCloudFirst, saveCourseDraftCloudFirst, type CourseDraft } from "@/lib/courseDrafts";
import { draftHasContent, draftToImportedCourse } from "@/lib/scormDraftSource";
import { downloadBlob } from "@/lib/scormExportOrchestrator";
import { buildSlides } from "@/components/contentforge/LearnerPreview";
import type { PortableLearnerProps } from "@/lib/learnerScormPackage";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function screenLabel(slide: EditableSlide, index: number): string {
  if (slide.type === "title") return `Screen ${index + 1}: title`;
  if (slide.type === "assessment") return `Screen ${index + 1}: question`;
  if (slide.type === "summary") return `Screen ${index + 1}: summary`;
  return `Screen ${index + 1}: ${slide.slideHeading || slide.topicTitle || "text"}`;
}

const ScormEditor = () => {
  const { user, profile } = useAuth();
  const [teamRole, setTeamRole] = useState<string | null>(null);
  const [teamChecked, setTeamChecked] = useState(false);
  const [course, setCourse] = useState<ImportedCourse | null>(null);
  const [slides, setSlides] = useState<EditableSlide[]>([]);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [drafts, setDrafts] = useState<CourseDraft[] | null>(null);

  // Saved courses (generated or saved from this editor) that the user can open here.
  const loadDrafts = () => {
    listCourseDraftsCloudFirst()
      .then((list) => setDrafts(list.filter(draftHasContent)))
      .catch(() => setDrafts([]));
  };

  useEffect(() => { loadDrafts(); }, []);

  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;
    fetchTeamRole(user.id)
      .then((role) => { if (!cancelled) setTeamRole(role); })
      .catch(() => { if (!cancelled) setTeamRole(null); })
      .finally(() => { if (!cancelled) setTeamChecked(true); });
    return () => { cancelled = true; };
  }, [user?.id]);

  const allowed = canEditScormPackages(profile?.role, teamRole);

  const screenCount = useMemo(() => slides.length, [slides]);

  if (!teamChecked && !allowed) {
    return <div className="p-8 text-sm text-slate-600">Checking access…</div>;
  }
  if (!allowed) {
    return (
      <div className="mx-auto max-w-2xl p-8">
        <h1 className="text-xl font-semibold text-slate-900">Edit SCORM</h1>
        <p className="mt-3 text-sm text-slate-600">Only the platform admin and the team's creator can edit SCORM packages.</p>
        <Link to="/dashboard" className="mt-4 inline-block text-sm underline">Back to My Courses</Link>
      </div>
    );
  }

  const showCourse = (imported: ImportedCourse) => {
    const built = buildSlides(imported.props.rawOutputs, imported.props.insertedVideos ?? [], imported.props.courseDuration, imported.props.slideLayout?.maxLines, imported.props.assessmentIntensity);
    setCourse(imported);
    setSlides(built.slides as EditableSlide[]);
    setDirty(false);
    toast.success(`Loaded "${imported.courseTitle}" (${built.slides.length} screens).`);
  };

  const openDraft = (draft: CourseDraft) => {
    try {
      showCourse(draftToImportedCourse(draft));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "This course could not be opened.");
    }
  };

  const loadPackage = async (file: File) => {
    setBusy(true);
    try {
      showCourse(await readContentForgePackage(file));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "This package could not be read.");
    } finally {
      setBusy(false);
    }
  };

  const edit = (next: EditableSlide[]) => { setSlides(next); setDirty(true); };

  const addImage = (index: number, file: File) => {
    if (file.size > MAX_IMAGE_BYTES) { toast.error("Choose an image smaller than 5 MB."); return; }
    if (!/^image\/(png|jpe?g|gif|webp)$/i.test(file.type)) { toast.error("Choose a PNG, JPEG, GIF or WebP image."); return; }
    const reader = new FileReader();
    reader.onload = () => edit(setScreenImage(slides, index, String(reader.result)));
    reader.onerror = () => toast.error("The image could not be read.");
    reader.readAsDataURL(file);
  };

  const courseWithEdits = (): PortableLearnerProps | null => {
    if (!course) return null;
    const raw = course.props.rawOutputs;
    return {
      ...course.props,
      courseTitle: course.courseTitle,
      rawOutputs: { ...raw, slidesOverride: slides },
    } as PortableLearnerProps;
  };

  const saveToCourses = async () => {
    const props = courseWithEdits();
    if (!props || !user?.id) return;
    setBusy(true);
    try {
      await saveCourseDraftCloudFirst({
        id: createDraftId(),
        title: course!.courseTitle,
        inputText: "",
        courseParams: null,
        workflowClips: [],
        rawOutputs: props.rawOutputs as any,
        outputData: { outline: "", script: String(props.rawOutputs.writer || ""), assessment: "", package: "" },
        ownerUserId: user.id,
      });
      setDirty(false);
      loadDrafts();
      toast.success("Saved to My Courses.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The course could not be saved.");
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    const props = courseWithEdits();
    if (!props || !course) return;
    // Rebuilding a package makes narration audio again for each screen, which uses ElevenLabs credits.
    const ok = window.confirm(`Rebuilding this package makes narration audio again for its ${slides.length} screens, which uses ElevenLabs credits. Continue?`);
    if (!ok) return;
    setBusy(true);
    try {
      const { createLearnerScormPackage } = await import("@/lib/learnerScormPackage");
      const { zip } = await createLearnerScormPackage(props, 70, (message) => toast.info(message, { duration: 2000 }));
      const blob = await zip.generateAsync({ type: "blob" });
      downloadBlob(blob, `${course.courseTitle.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "") || "course"}_edited_SCORM.zip`);
      toast.success("Edited SCORM package downloaded.");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "The package could not be built.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Edit SCORM</h1>
          <p className="text-sm text-slate-600">Open one of your courses, or upload a ContentForge SCORM package (.zip). Change its screens, then save or download it.</p>
        </div>
        <label className="cursor-pointer rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">
          Upload package (.zip)
          <input
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            disabled={busy}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void loadPackage(f); e.target.value = ""; }}
          />
        </label>
      </header>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Your courses</h2>
        {drafts === null && <p className="text-sm text-slate-500">Loading your courses…</p>}
        {drafts !== null && drafts.length === 0 && <p className="text-sm text-slate-500">No saved courses yet. Generate a course, or upload a package.</p>}
        {drafts !== null && drafts.length > 0 && (
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
            {drafts.map((draft) => (
              <li key={draft.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <div className="text-sm font-medium text-slate-900">{draft.title || "Untitled course"}</div>
                  <div className="text-xs text-slate-500">Saved {new Date(draft.savedAt).toLocaleString()}</div>
                </div>
                <button className="rounded-lg border px-3 py-1.5 text-sm" disabled={busy} onClick={() => openDraft(draft)}>Open in editor</button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!course && <p className="text-sm text-slate-500">No course open yet.</p>}

      {course && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-slate-700">{course.courseTitle} · {screenCount} screens{dirty ? " · unsaved changes" : ""}</span>
            <button className="rounded-lg border px-3 py-1.5 text-sm" disabled={busy} onClick={() => edit(insertTextScreenAfter(slides, slides.length - 1))}>Add screen at end</button>
            <button className="rounded-lg border px-3 py-1.5 text-sm" disabled={busy} onClick={() => void saveToCourses()}>Save to My Courses</button>
            <button className="rounded-lg bg-[#0E7C9A] px-3 py-1.5 text-sm text-white" disabled={busy} onClick={() => void download()}>Download SCORM package</button>
          </div>

          <ol className="space-y-4">
            {slides.map((slide, index) => (
              <li key={index} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-sm text-slate-900">{screenLabel(slide, index)}</strong>
                  <div className="flex flex-wrap gap-2 text-sm">
                    <button className="rounded border px-2 py-1" disabled={busy} onClick={() => edit(insertTextScreenAfter(slides, index))}>Insert screen after</button>
                    <button className="rounded border px-2 py-1" disabled={busy || slides.length <= 1} onClick={() => edit(deleteScreen(slides, index))}>Delete</button>
                    {slide.type === "content" && (
                      <>
                        <label className="cursor-pointer rounded border px-2 py-1">
                          {slide.visualImageDataUrl ? "Replace image" : "Add image"}
                          <input type="file" accept="image/*" className="hidden" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) addImage(index, f); e.target.value = ""; }} />
                        </label>
                        {slide.visualImageDataUrl && (
                          <button className="rounded border px-2 py-1" disabled={busy} onClick={() => edit(removeScreenImage(slides, index))}>Remove image</button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {slide.type === "content" && (
                  <>
                    {slide.visualImageDataUrl && (
                      <img src={slide.visualImageDataUrl} alt="" className="mb-3 max-h-48 rounded-lg border object-contain" />
                    )}
                    <textarea
                      className="min-h-[90px] w-full rounded-lg border border-slate-200 p-2 text-sm"
                      value={String(slide.content ?? "")}
                      disabled={busy}
                      onChange={(e) => edit(setScreenText(slides, index, e.target.value))}
                    />
                  </>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
};

export default ScormEditor;
