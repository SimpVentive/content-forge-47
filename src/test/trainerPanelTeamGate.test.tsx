import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { supabase } from "@/lib/supabase";

// The panel reads team_members, custom_trainers and module_jobs, and asks trainer_has_consent() for the course trainer.
const hoisted = vi.hoisted(() => ({
  rows: {} as Record<string, unknown[]>,
  consent: false,
}));

function chain(data: unknown[]) {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "in", "order", "limit"]) c[m] = () => c;
  c.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve);
  return c;
}

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: vi.fn((table: string) => chain(hoisted.rows[table] ?? [])),
    rpc: vi.fn(async () => ({ data: hoisted.consent, error: null })),
    functions: { invoke: vi.fn(async () => ({ data: null, error: null })) },
  },
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "user-1" } }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { TrainerVideoPanel } from "@/components/contentforge/TrainerVideoPanel";

const NARRATION = [
  { moduleIndex: 0, moduleTitle: "Module one", text: "Welcome to module one." },
  { moduleIndex: 0, moduleTitle: "Module one", text: "Here is the first point." },
  { moduleIndex: 1, moduleTitle: "Module two", text: "Now module two begins." },
];

const VIDEO_TRAINER = { id: "t-1", name: "Harish", team_id: "team-1", animation_mode: "video", voice_status: "ready", base_clip_count: 2 };

function renderPanel(trainerId: string | null, narrationSlides = NARRATION) {
  return render(
    <MemoryRouter>
      <TrainerVideoPanel moduleTitle="Course" trainerId={trainerId} narrationSlides={narrationSlides} />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  cleanup();
  for (const k of Object.keys(hoisted.rows)) delete hoisted.rows[k];
  hoisted.consent = false;
});

describe("the Package tab box is only for team video trainers", () => {
  it("shows nothing for a predefined avatar", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    const { container } = renderPanel("priya");
    await new Promise((r) => setTimeout(r, 0));
    expect(container.innerHTML).toBe("");
  });

  it("shows nothing for a custom trainer that is not in a team", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [{ ...VIDEO_TRAINER, team_id: null }];
    hoisted.consent = true;
    const { container } = renderPanel("t-1");
    await new Promise((r) => setTimeout(r, 0));
    expect(container.innerHTML).toBe("");
  });

  it("shows nothing for a team trainer that uses photos", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [{ ...VIDEO_TRAINER, animation_mode: "photos" }];
    hoisted.consent = true;
    const { container } = renderPanel("t-1");
    await new Promise((r) => setTimeout(r, 0));
    expect(container.innerHTML).toBe("");
  });

  it("tells someone outside the trainer's team why the box is not there", async () => {
    hoisted.rows.team_members = [{ team_id: "team-2", role: "creator" }];
    hoisted.rows.custom_trainers = [VIDEO_TRAINER];
    hoisted.consent = true;
    renderPanel("t-1");
    await waitFor(() => expect(screen.getByText(/You are not in this trainer's team/)).toBeTruthy());
    expect(screen.queryByText("Generate trainer video")).toBeNull();
  });

  it("tells a user with no team the same thing", async () => {
    hoisted.rows.team_members = [];
    hoisted.rows.custom_trainers = [VIDEO_TRAINER];
    hoisted.consent = true;
    renderPanel("t-1");
    await waitFor(() => expect(screen.getByText(/You are not in this trainer's team/)).toBeTruthy());
  });
});

describe("the box for a team video trainer", () => {
  it("says what is missing when the trainer has no base clip", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [{ ...VIDEO_TRAINER, base_clip_count: 0 }];
    hoisted.consent = true;
    renderPanel("t-1");
    await waitFor(() => expect(screen.getByText("Needs a base clip. Ask your admin to upload one.")).toBeTruthy());
    expect(screen.getByText("Generate trainer video").closest("button")?.disabled).toBe(true);
  });

  it("gives a member the explanation instead of the buttons", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "member" }];
    hoisted.rows.custom_trainers = [VIDEO_TRAINER];
    hoisted.consent = true;
    renderPanel("t-1");
    await waitFor(() => expect(screen.getByText("Trainer video: Harish")).toBeTruthy());
    expect(screen.getByText("Only creators and admins can start or approve a video.")).toBeTruthy();
    expect(screen.queryByText("Generate trainer video")).toBeNull();
    expect(screen.queryByText("Manage trainers")).toBeNull();
  });

  it("narrates the first module by default, read-only, with minutes and the $5 cap", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [VIDEO_TRAINER];
    hoisted.consent = true;
    renderPanel("t-1");
    await waitFor(() => expect(screen.getByText(/Welcome to module one/)).toBeTruthy());
    expect(screen.getByText(/Here is the first point/)).toBeTruthy();
    expect(screen.queryByText(/Now module two begins/)).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Narration text" })).toBeNull();
    expect(screen.getByText(/About .* minutes/)).toBeTruthy();
    expect(screen.getByText(/up to \$5 maximum/)).toBeTruthy();
    expect(screen.queryByText(/\$10/)).toBeNull();
    expect(screen.getByText("Generate trainer video").closest("button")?.disabled).toBe(false);
  });

  it("changes to another module's text", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [VIDEO_TRAINER];
    hoisted.consent = true;
    renderPanel("t-1");
    await waitFor(() => expect(screen.getByText(/Welcome to module one/)).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Module"), { target: { value: "1" } });
    await waitFor(() => expect(screen.getByText(/Now module two begins/)).toBeTruthy());
    expect(screen.queryByText(/Welcome to module one/)).toBeNull();
  });

  it("makes the text editable only after Edit text", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [VIDEO_TRAINER];
    hoisted.consent = true;
    renderPanel("t-1");
    await waitFor(() => expect(screen.getByText("Edit text")).toBeTruthy());
    fireEvent.click(screen.getByText("Edit text"));
    const box = screen.getByRole("textbox", { name: "Narration text" }) as HTMLTextAreaElement;
    expect(box.value).toBe("Welcome to module one. Here is the first point.");
  });

  it("refuses a narration over the $5 cap", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [VIDEO_TRAINER];
    hoisted.consent = true;
    const long = Array.from({ length: 3000 }, () => "word").join(" ");
    renderPanel("t-1", [{ moduleIndex: 0, moduleTitle: "Module one", text: long }]);
    await waitFor(() => expect(screen.getByText(/costs more than \$5/)).toBeTruthy());
    expect(screen.getByText("Generate trainer video").closest("button")?.disabled).toBe(true);
  });

  it("shows the Manage trainers link to a creator", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [VIDEO_TRAINER];
    hoisted.consent = true;
    renderPanel("t-1");
    await waitFor(() => expect(screen.getByText("Manage trainers")).toBeTruthy());
    expect(screen.getByText("Manage trainers").closest("a")?.getAttribute("href")).toBe("/trainers");
  });
});

describe("the preview is exactly the text that is sent", () => {
  it("cleans the narration and sends the same text to the job", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [{ id: "t-1", name: "Harish", team_id: "team-1", animation_mode: "video", voice_status: "ready", base_clip_count: 2 }];
    hoisted.consent = true;
    renderPanel("t-1", [{ moduleIndex: 0, moduleTitle: "Module one", text: "Narrator: Welcome [pause] here (and there)." }]);
    await waitFor(() => expect(screen.getByText("Welcome here (and there).")).toBeTruthy());
    fireEvent.click(screen.getByText("Generate trainer video"));
    await waitFor(() => expect(supabase.functions.invoke).toHaveBeenCalledWith("module-job-create", {
      body: { team_id: "team-1", trainer_id: "t-1", script_text: "Welcome here (and there)." },
    }));
  });
});
