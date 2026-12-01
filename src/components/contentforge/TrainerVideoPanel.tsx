import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/hooks/useAuth";
import { AI_LABEL, canReview, canStartJob, estimateUsd, type JobStatus } from "@/lib/moduleJobs";
import {
  MEMBER_NOTE,
  PROGRESS_STEPS,
  TRAINER_JOB_CAP_USD,
  canManageVideos,
  cleanNarration,
  costLine,
  jobStatusLine,
  overCap,
  progressSteps,
  scriptMinutesLine,
  trainerReadiness,
  type Role,
} from "@/lib/trainerUx";

// The generated database types do not include the team and job tables yet, so these queries use an untyped handle.
const db = supabase as unknown as {
  from: (table: string) => any;
  rpc: (fn: string, args: Record<string, unknown>) => any;
};

type CourseTrainer = {
  id: string;
  name: string;
  team_id: string | null;
  animation_mode?: "video" | "photos";
  /** From trainer_has_consent() (not a column on the trainer). */
  consent: boolean;
  voice_status: string;
  base_clip_count: number;
};

type Job = {
  id: string;
  status: JobStatus;
  progress: string | null;
  error: string | null;
  estimate_usd: number;
  cost_usd: number | null;
  created_at: string;
  trainer_id: string;
  proof_path: string | null;
};

const POLL_MS = 10000;
const RECENT_JOBS = 5;

/** One slide's narration, from the course (the same text the learner preview speaks). */
export type NarrationSlide = { moduleIndex: number; moduleTitle: string; text: string };

async function invokeMessage(error: { message?: string; context?: unknown }): Promise<string> {
  const context = error.context as { json?: () => Promise<unknown> } | undefined;
  if (context && typeof context.json === "function") {
    try {
      const body = (await context.json()) as { error?: { message?: string } };
      if (body?.error?.message) return body.error.message;
    } catch {
      // Not JSON: fall through.
    }
  }
  return error.message || "The request failed.";
}

/**
 * The Package tab's trainer video box. It shows only when the course's trainer is a team trainer that makes videos
 * (animation_mode "video"). Predefined avatars, custom trainers without a team, and photo trainers show nothing here.
 * The trainer itself is chosen in the course's trainer grid, not here.
 */
export function TrainerVideoPanel({
  moduleTitle,
  trainerId,
  narrationSlides = [],
}: {
  moduleTitle: string;
  trainerId?: string | null;
  narrationSlides?: NarrationSlide[];
}) {
  const { user } = useAuth();
  const [loaded, setLoaded] = useState(false);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [trainer, setTrainer] = useState<CourseTrainer | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState<{ jobId: string; url: string } | null>(null);

  // What to narrate: one module (the first by default). The text is read-only until "Edit text".
  const modules = useMemo(() => {
    const seen = new Map<number, string>();
    for (const s of narrationSlides) if (s.text.trim() && !seen.has(s.moduleIndex)) seen.set(s.moduleIndex, s.moduleTitle);
    return [...seen.entries()].map(([index, title]) => ({ index, title }));
  }, [narrationSlides]);
  const [moduleIndex, setModuleIndex] = useState<number | null>(null);
  const chosenModule = moduleIndex ?? modules[0]?.index ?? null;
  const generatedText = useMemo(
    () => narrationSlides
      .filter((s) => s.moduleIndex === chosenModule)
      .map((s) => cleanNarration(s.text).trim())
      .filter((text) => text.length > 0)
      .join(" "),
    [narrationSlides, chosenModule],
  );
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState<string | null>(null);
  const script = edited ?? generatedText;
  function changeModule(next: number) {
    setModuleIndex(next);
    setEdited(null);
    setEditing(false);
  }

  const manage = canManageVideos(role);
  const estimate = useMemo(() => estimateUsd(script), [script]);
  const activeJobs = jobs.filter((j) => j.status === "queued" || j.status === "generating").length;
  const readiness = trainer ? trainerReadiness(trainer) : null;

  const loadTeam = useCallback(async () => {
    if (!user) return;
    const { data } = await db.from("team_members").select("team_id, role").eq("user_id", user.id).limit(1);
    const first = data?.[0];
    setTeamId(first?.team_id ?? null);
    setRole((first?.role as Role) ?? null);
    setLoaded(true);
  }, [user]);

  const loadTrainerAndJobs = useCallback(async () => {
    if (!trainerId) return;
    const { data: rows } = await db.from("custom_trainers")
      .select("id, name, team_id, animation_mode, voice_status, base_clip_count")
      .eq("id", trainerId).is("deleted_at", null).limit(1);
    const row = (rows as Omit<CourseTrainer, "consent">[] | null)?.[0] ?? null;
    if (!row) {
      setTrainer(null);
      return;
    }
    const { data: has } = await db.rpc("trainer_has_consent", { p_trainer_id: row.id });
    setTrainer({ ...row, consent: has === true });
    if (!row.team_id) return;
    const { data: j } = await db.from("module_jobs")
      .select("id, status, progress, error, estimate_usd, cost_usd, created_at, trainer_id, proof_path")
      .eq("team_id", row.team_id).eq("trainer_id", row.id)
      .order("created_at", { ascending: false }).limit(RECENT_JOBS);
    setJobs((j as Job[]) ?? []);
  }, [trainerId]);

  useEffect(() => { void loadTeam(); }, [loadTeam]);
  useEffect(() => { void loadTrainerAndJobs(); }, [loadTrainerAndJobs]);

  // Poll while a job is running, so its steps move on without a reload.
  useEffect(() => {
    if (activeJobs === 0) return;
    const timer = setInterval(() => { void loadTrainerAndJobs(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [activeJobs, loadTrainerAndJobs]);

  async function startVideo(scriptText: string) {
    if (!trainer || !trainer.team_id) return;
    const check = canStartJob({
      estimateUsd: estimateUsd(scriptText),
      capUsd: TRAINER_JOB_CAP_USD,
      activeJobsForUser: activeJobs,
      consentRecorded: trainer.consent,
      hasBaseClips: trainer.base_clip_count > 0,
      trainerInTeam: true,
      userRole: role,
    });
    if (check.ok === false) return toast.error(check.reason);
    if (!scriptText.trim()) return toast.error("There is no narration text for this choice.");
    setBusy(true);
    try {
      const { error } = await supabase.functions.invoke("module-job-create", {
        body: { team_id: trainer.team_id, trainer_id: trainer.id, script_text: scriptText },
      });
      if (error) return toast.error(await invokeMessage(error));
      toast.success("Started. The steps below will update.");
      await loadTrainerAndJobs();
    } finally {
      setBusy(false);
    }
  }

  async function reviewAction(action: "sign" | "approve" | "reject", job: Job) {
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("module-job-review", {
        body: { job_id: job.id, action },
      });
      if (error) return toast.error(await invokeMessage(error));
      if (action === "sign") {
        const url = (data as { data?: { url?: string } })?.data?.url;
        if (url) setProof({ jobId: job.id, url });
        return;
      }
      toast.success(action === "approve" ? "Published." : "Rejected.");
      setProof(null);
      await loadTrainerAndJobs();
    } finally {
      setBusy(false);
    }
  }

  // Nothing until the team and the course's trainer are known.
  if (!user || !loaded || !trainer) return null;
  // Only a team trainer that makes videos gets this box. Everything else on the Package tab is unchanged.
  if (!trainer.team_id || trainer.animation_mode !== "video") return null;
  // The box belongs to the trainer's team. Someone outside it is told why, instead of seeing nothing.
  if (teamId !== trainer.team_id) {
    return (
      <section className="rounded-xl border p-4">
        <p className="text-[14px] font-semibold">Trainer video: {trainer.name}</p>
        <p className="mt-1 text-[12px] text-muted-foreground">
          You are not in this trainer's team, so its videos are not available to you.
        </p>
      </section>
    );
  }

  return (
    <section className="space-y-4 rounded-xl border p-4">
      <div>
        <p className="text-[14px] font-semibold">Trainer video: {trainer.name}</p>
        <p className="text-[12px] text-muted-foreground">
          A video of {trainer.name} for "{moduleTitle}". Every video is labelled "{AI_LABEL}".
        </p>
        {readiness && !readiness.ready && (
          <p className="mt-1 rounded-md bg-amber-50 px-3 py-2 text-[12px] text-amber-900">{readiness.text}</p>
        )}
      </div>

      {/* Narration: pick the module, read the text, make the video */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <label className="font-semibold" htmlFor="narration-module">Module</label>
          <select
            id="narration-module"
            value={String(chosenModule ?? "")}
            onChange={(e) => changeModule(Number(e.target.value))}
            className="rounded-md border px-2 py-1 text-[12px]"
          >
            {modules.map((m) => <option key={m.index} value={m.index}>{m.title}</option>)}
          </select>
        </div>

        <div className="rounded-md border bg-muted/30 p-3">
          {editing ? (
            <textarea
              aria-label="Narration text"
              value={script}
              onChange={(e) => setEdited(e.target.value)}
              rows={8}
              className="w-full rounded-md border px-2 py-2 text-sm"
            />
          ) : script.trim() ? (
            <p className="whitespace-pre-wrap text-[13px] leading-relaxed">{script}</p>
          ) : (
            <p className="text-[12px] text-muted-foreground">This module has no narration text.</p>
          )}
          <button type="button" onClick={() => setEditing((v) => !v)} className="mt-2 text-[11px] underline text-muted-foreground">
            {editing ? "Done editing" : "Edit text"}
          </button>
        </div>

        <p className="text-[12px] text-muted-foreground">
          {scriptMinutesLine(script)}. {costLine(estimate)}.
        </p>
        {overCap(estimate) && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
            This narration costs more than ${TRAINER_JOB_CAP_USD}, the most one video can cost. Shorten the text or choose a shorter module.
          </p>
        )}
        {manage ? (
          <button
            type="button"
            onClick={() => startVideo(script)}
            disabled={busy || !readiness?.ready || overCap(estimate) || !script.trim()}
            className="rounded-md bg-indigo-600 px-3 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Starting..." : "Generate trainer video"}
          </button>
        ) : (
          <p className="text-[12px] text-muted-foreground">{MEMBER_NOTE}</p>
        )}
      </div>

      {/* Progress, review and publish: the last five videos for this trainer */}
      <div className="space-y-2">
        {jobs.length === 0 && <p className="text-[12px] text-muted-foreground">No videos made for {trainer.name} yet.</p>}
        {jobs.map((job) => {
          const active = job.status === "queued" || job.status === "generating";
          return (
            <div key={job.id} className="space-y-2 rounded-md border p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[13px] font-semibold">{new Date(job.created_at).toLocaleString()}</p>
                <p className="text-[12px]">{jobStatusLine(job.status, job.error)}</p>
              </div>
              <p className="text-[11px] text-muted-foreground">Estimate ${Number(job.estimate_usd).toFixed(2)}</p>

              {active && (
                <ol className="space-y-1 text-[12px]">
                  {progressSteps(job.status).map((step, i) => (
                    <li key={step.label} className={step.state === "active" ? "font-semibold" : step.state === "done" ? "text-emerald-700" : "text-muted-foreground"}>
                      {step.state === "done" ? "✓ " : step.state === "active" ? "… " : "· "}{PROGRESS_STEPS[i]}
                    </li>
                  ))}
                  <li className="text-muted-foreground">This takes several minutes. You can leave this page.</li>
                </ol>
              )}

              {job.status === "failed" && manage && (
                <button
                  type="button"
                  disabled={busy || !readiness?.ready || !script.trim()}
                  onClick={() => startVideo(script)}
                  className="rounded-md border px-3 py-2 text-[12px]"
                >
                  Retry with the text above
                </button>
              )}

              {canReview(job.status) && (
                <div className="space-y-2">
                  {proof?.jobId === job.id ? (
                    <video src={proof.url} controls className="w-full rounded-md" />
                  ) : (
                    <button type="button" onClick={() => reviewAction("sign", job)} disabled={busy} className="rounded-md border px-3 py-2 text-[12px]">
                      Watch the video
                    </button>
                  )}
                  {manage ? (
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => reviewAction("approve", job)}
                        disabled={busy}
                        className="rounded-md bg-emerald-600 px-3 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
                      >
                        Approve and publish
                      </button>
                      <button type="button" onClick={() => reviewAction("reject", job)} disabled={busy} className="rounded-md border px-3 py-2 text-[13px] disabled:opacity-50">
                        Reject
                      </button>
                    </div>
                  ) : (
                    <p className="text-[12px] text-muted-foreground">{MEMBER_NOTE}</p>
                  )}
                  <p className="text-[11px] text-muted-foreground">Nothing is published until it is approved.</p>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {manage && (
        <p className="text-[11px] text-muted-foreground">
          <Link to="/trainers" className="underline">Manage trainers</Link>
        </p>
      )}
    </section>
  );
}
