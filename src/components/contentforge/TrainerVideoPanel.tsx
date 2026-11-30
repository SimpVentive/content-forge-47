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

type Trainer = {
  id: string;
  name: string;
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

/** One slide's narration, from the course (the same text the learner preview speaks). */
export type NarrationSlide = { moduleIndex: number; moduleTitle: string; text: string };
const RECENT_JOBS = 5;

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

/** Module page panel, in three steps: pick a trainer, check the script, review the video. */
export function TrainerVideoPanel({ moduleTitle, narrationSlides = [] }: { moduleTitle: string; narrationSlides?: NarrationSlide[] }) {
  const { user } = useAuth();
  const [loaded, setLoaded] = useState(false);
  const [teamId, setTeamId] = useState<string | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [trainers, setTrainers] = useState<Trainer[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [trainerId, setTrainerId] = useState("");
  // What to narrate: one module (the first by default) or the whole course. The text is read-only until "Edit text".
  const modules = useMemo(() => {
    const seen = new Map<number, string>();
    for (const s of narrationSlides) if (s.text.trim() && !seen.has(s.moduleIndex)) seen.set(s.moduleIndex, s.moduleTitle);
    return [...seen.entries()].map(([index, title]) => ({ index, title }));
  }, [narrationSlides]);
  const [scope, setScope] = useState<"module" | "course">("module");
  const [moduleIndex, setModuleIndex] = useState<number | null>(null);
  const chosenModule = moduleIndex ?? modules[0]?.index ?? null;
  const generatedText = useMemo(
    () => narrationSlides
      .filter((s) => (scope === "course" || s.moduleIndex === chosenModule) && s.text.trim())
      .map((s) => s.text.trim())
      .join(" "),
    [narrationSlides, scope, chosenModule],
  );
  const [editing, setEditing] = useState(false);
  const [edited, setEdited] = useState<string | null>(null);
  const script = edited ?? generatedText;
  function changeScope(next: "module" | "course", nextModule?: number) {
    setScope(next);
    if (nextModule !== undefined) setModuleIndex(nextModule);
    setEdited(null);
    setEditing(false);
  }
  const [busy, setBusy] = useState(false);
  const [proof, setProof] = useState<{ jobId: string; url: string } | null>(null);

  const manage = canManageVideos(role);
  const estimate = useMemo(() => estimateUsd(script), [script]);
  const activeJobs = jobs.filter((j) => j.status === "queued" || j.status === "generating").length;
  const selected = trainers.find((t) => t.id === trainerId) ?? null;
  const trainerName = (id: string) => trainers.find((t) => t.id === id)?.name ?? "Trainer";

  const loadTeam = useCallback(async () => {
    if (!user) return;
    const { data } = await db.from("team_members").select("team_id, role").eq("user_id", user.id).limit(1);
    const first = data?.[0];
    setTeamId(first?.team_id ?? null);
    setRole((first?.role as Role) ?? null);
    setLoaded(true);
  }, [user]);

  const loadTrainersAndJobs = useCallback(async () => {
    if (!teamId) return;
    const [{ data: t }, { data: j }] = await Promise.all([
      db.from("custom_trainers").select("id, name, voice_status, base_clip_count")
        .eq("team_id", teamId).is("deleted_at", null).order("name"),
      db.from("module_jobs")
        .select("id, status, progress, error, estimate_usd, cost_usd, created_at, trainer_id, proof_path")
        .eq("team_id", teamId).order("created_at", { ascending: false }).limit(RECENT_JOBS),
    ]);
    const rows = (t as Omit<Trainer, "consent">[]) ?? [];
    const withConsent: Trainer[] = await Promise.all(rows.map(async (row) => {
      const { data: has } = await db.rpc("trainer_has_consent", { p_trainer_id: row.id });
      return { ...row, consent: has === true };
    }));
    setTrainers(withConsent);
    setJobs((j as Job[]) ?? []);
  }, [teamId]);

  useEffect(() => { void loadTeam(); }, [loadTeam]);
  useEffect(() => { void loadTrainersAndJobs(); }, [loadTrainersAndJobs]);

  // Poll while any job is running, so its steps move on without a reload.
  useEffect(() => {
    if (activeJobs === 0) return;
    const timer = setInterval(() => { void loadTrainersAndJobs(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [activeJobs, loadTrainersAndJobs]);

  async function startVideo(trainerToUse: Trainer, scriptText: string) {
    if (!teamId) return;
    const check = canStartJob({
      estimateUsd: estimateUsd(scriptText),
      capUsd: TRAINER_JOB_CAP_USD,
      activeJobsForUser: activeJobs,
      consentRecorded: trainerToUse.consent,
      hasBaseClips: trainerToUse.base_clip_count > 0,
      trainerInTeam: true,
      userRole: role,
    });
    if (check.ok === false) return toast.error(check.reason);
    if (!scriptText.trim()) return toast.error("Add the script for the video first.");
    setBusy(true);
    try {
      const { error } = await supabase.functions.invoke("module-job-create", {
        body: { team_id: teamId, trainer_id: trainerToUse.id, script_text: scriptText },
      });
      if (error) return toast.error(await invokeMessage(error));
      toast.success("Started. The steps below will update.");
      await loadTrainersAndJobs();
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
      await loadTrainersAndJobs();
    } finally {
      setBusy(false);
    }
  }

  // Not signed in, or the team is still loading: nothing yet.
  if (!user || !loaded) return null;

  // Not in a team: say so, once, instead of showing nothing.
  if (!teamId) {
    return (
      <section className="rounded-xl border p-4">
        <p className="text-[14px] font-semibold">Trainer video</p>
        <p className="mt-1 text-[12px] text-muted-foreground">
          You are not in a team yet, so trainer videos are not available. Ask your admin to add you to a team.
        </p>
      </section>
    );
  }

  const noTrainerReady = trainers.every((t) => !trainerReadiness(t).ready);

  return (
    <section className="space-y-5 rounded-xl border p-4">
      <div>
        <p className="text-[14px] font-semibold">Trainer video</p>
        <p className="text-[12px] text-muted-foreground">
          A video of your trainer for "{moduleTitle}". Every video is labelled "{AI_LABEL}".
        </p>
      </div>

      {/* Step 1: pick a trainer */}
      <div className="space-y-2">
        <p className="text-[13px] font-semibold">1. Pick a trainer</p>
        {trainers.length === 0 && (
          <p className="rounded-md bg-muted px-3 py-2 text-[12px]">
            No trainer is in your team yet.{" "}
            {manage ? "Add one on the Manage trainers page." : "Ask your admin to add one."}
          </p>
        )}
        <div className="grid gap-2 sm:grid-cols-2">
          {trainers.map((t) => {
            const r = trainerReadiness(t);
            const chosen = t.id === trainerId;
            return (
              <button
                key={t.id}
                type="button"
                disabled={!r.ready}
                onClick={() => setTrainerId(t.id)}
                className={`rounded-md border p-3 text-left ${chosen ? "border-indigo-600" : ""} ${r.ready ? "" : "opacity-70"}`}
              >
                <p className="text-[13px] font-semibold">{t.name}</p>
                <p className={`text-[12px] ${r.ready ? "text-emerald-700" : "text-amber-800"}`}>{r.text}</p>
              </button>
            );
          })}
        </div>
        {trainers.length > 0 && noTrainerReady && (
          <p className="text-[12px] text-muted-foreground">No trainer is ready yet. See what each one needs above.</p>
        )}
      </div>

      {/* Step 2: what the trainer says */}
      <div className="space-y-2">
        <p className="text-[13px] font-semibold">2. What the trainer says</p>
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <label className="font-semibold" htmlFor="narration-scope">Narrate</label>
          <select
            id="narration-scope"
            value={scope === "course" ? "course" : String(chosenModule ?? "")}
            onChange={(e) => e.target.value === "course" ? changeScope("course") : changeScope("module", Number(e.target.value))}
            className="rounded-md border px-2 py-1 text-[12px]"
          >
            {modules.map((m) => <option key={m.index} value={m.index}>This module: {m.title}</option>)}
            {modules.length > 1 && <option value="course">The whole course</option>}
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
            <p className="text-[12px] text-muted-foreground">No narration text found for this choice.</p>
          )}
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="mt-2 text-[11px] underline text-muted-foreground"
          >
            {editing ? "Done editing" : "Edit text"}
          </button>
        </div>

        <p className="text-[12px] text-muted-foreground">
          {scriptMinutesLine(script)}. {costLine(estimate)}.
        </p>
        {overCap(estimate) && (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
            This narration costs more than ${TRAINER_JOB_CAP_USD}, the most one video can cost. Choose one module, or shorten the text.
          </p>
        )}
        {manage ? (
          <button
            type="button"
            onClick={() => selected && startVideo(selected, script)}
            disabled={busy || !selected || overCap(estimate) || !script.trim()}
            className="rounded-md bg-indigo-600 px-3 py-2 text-[13px] font-semibold text-white disabled:opacity-50"
          >
            {busy ? "Starting..." : "Generate trainer video"}
          </button>
        ) : (
          <p className="text-[12px] text-muted-foreground">{MEMBER_NOTE}</p>
        )}
      </div>

      {/* Step 3: review and publish */}
      <div className="space-y-2">
        <p className="text-[13px] font-semibold">3. Review and publish</p>
        {jobs.length === 0 && <p className="text-[12px] text-muted-foreground">No videos yet for this team.</p>}
        {jobs.map((job) => {
          const active = job.status === "queued" || job.status === "generating";
          return (
            <div key={job.id} className="space-y-2 rounded-md border p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[13px] font-semibold">{trainerName(job.trainer_id)}</p>
                <p className="text-[12px]">{jobStatusLine(job.status, job.error)}</p>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Started {new Date(job.created_at).toLocaleString()} · Estimate ${Number(job.estimate_usd).toFixed(2)}
              </p>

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
                  disabled={busy || !selected}
                  onClick={() => selected && startVideo(selected, script)}
                  className="rounded-md border px-3 py-2 text-[12px]"
                >
                  Retry with the script above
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
