import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

// The trainer panel reads team_members, custom_trainers and module_jobs, and asks trainer_has_consent() per trainer.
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

function renderPanel() {
  return render(
    <MemoryRouter>
      <TrainerVideoPanel moduleTitle="Module 1" />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  cleanup();
  for (const k of Object.keys(hoisted.rows)) delete hoisted.rows[k];
  hoisted.consent = false;
});

describe("TrainerVideoPanel", () => {
  it("says so, once, for a user who is not in a team", async () => {
    hoisted.rows.team_members = [];
    renderPanel();
    await waitFor(() => expect(screen.getByText(/You are not in a team yet/)).toBeTruthy());
    expect(screen.queryByText("1. Pick a trainer")).toBeNull();
  });

  it("shows a trainer with consent and a ready voice but no clips as 'Needs a base clip'", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [{ id: "t-1", name: "Harish", voice_status: "ready", base_clip_count: 0 }];
    hoisted.consent = true;
    renderPanel();
    await waitFor(() => expect(screen.getByText("Harish")).toBeTruthy());
    expect(screen.getByText(/Needs a base clip/)).toBeTruthy();
    expect(screen.getByText(/Ask your admin to upload one/)).toBeTruthy();
  });

  it("gives a member the explanation instead of the buttons", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "member" }];
    hoisted.rows.custom_trainers = [{ id: "t-1", name: "Harish", voice_status: "ready", base_clip_count: 2 }];
    hoisted.consent = true;
    renderPanel();
    await waitFor(() => expect(screen.getByText("Harish")).toBeTruthy());
    expect(screen.getByText("Only creators and admins can start or approve a video.")).toBeTruthy();
    expect(screen.queryByText("Generate trainer video")).toBeNull();
    expect(screen.queryByText("Manage trainers")).toBeNull();
  });

  it("shows the cost against the $5 maximum, not $10", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [{ id: "t-1", name: "Harish", voice_status: "ready", base_clip_count: 2 }];
    hoisted.consent = true;
    renderPanel();
    await waitFor(() => expect(screen.getByText("Generate trainer video")).toBeTruthy());
    expect(screen.getByText(/up to \$5 maximum/)).toBeTruthy();
    expect(screen.queryByText(/\$10/)).toBeNull();
  });

  it("lets a creator start a video for a ready trainer", async () => {
    hoisted.rows.team_members = [{ team_id: "team-1", role: "creator" }];
    hoisted.rows.custom_trainers = [{ id: "t-1", name: "Harish", voice_status: "ready", base_clip_count: 2 }];
    hoisted.consent = true;
    renderPanel();
    await waitFor(() => expect(screen.getByText("Harish")).toBeTruthy());
    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.getByText("Manage trainers")).toBeTruthy();
  });
});
