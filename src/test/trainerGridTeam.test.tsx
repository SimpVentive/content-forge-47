import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { TrainerGrid } from "@/components/contentforge/TrainerGrid";
import { AVATAR_TRAINERS } from "@/lib/avatarTrainers";
import type { CustomTrainer } from "@/lib/customTrainers";

afterEach(() => cleanup());

const base = { owner_user_id: "u", owner_org_id: null, photo_path: "p", voice_sample_path: "v", voice_error: null, created_at: "", deleted_at: null };
const OPTION_VIDEO = "Option 1 · video · AI-generated";

function grid(customTrainers: CustomTrainer[], onSelect = vi.fn()) {
  render(
    <TrainerGrid
      selectedId=""
      onSelect={onSelect}
      customTrainers={customTrainers}
      customPhotoUrls={{}}
      onCreateCustom={() => {}}
      onRetryVoice={() => {}}
      avatarEnv={{}}
    />,
  );
  return onSelect;
}

describe("predefined avatars are unchanged", () => {
  it("shows every built-in trainer as before and each can be picked", () => {
    const onSelect = grid([]);
    expect(screen.getAllByText("India trainer").length + screen.getAllByText("Global trainer").length).toBe(AVATAR_TRAINERS.length);
    fireEvent.click(screen.getByText(AVATAR_TRAINERS[0].name));
    expect(onSelect).toHaveBeenCalledWith(AVATAR_TRAINERS[0].id);
  });
});

describe("custom trainers without a team keep the voice-only rule", () => {
  it("a ready voice with no clips is still selectable with the Option label", () => {
    const onSelect = grid([{ ...base, id: "a1", name: "Solo", voice_id: "vx", voice_status: "ready", base_clip_count: 0, team_id: null }]);
    expect(screen.getByText(OPTION_VIDEO)).toBeTruthy();
    fireEvent.click(screen.getByText("Solo"));
    expect(onSelect).toHaveBeenCalledWith("a1");
  });

  it("a voice that is not ready is still selectable, with 'Voice not created'", () => {
    const onSelect = grid([{ ...base, id: "a2", name: "Waiting", voice_id: null, voice_status: "failed", team_id: null }]);
    expect(screen.getByText("Voice not created")).toBeTruthy();
    fireEvent.click(screen.getByText("Waiting"));
    expect(onSelect).toHaveBeenCalledWith("a2");
  });

  it("ignores consent for a trainer without a team", () => {
    grid([{ ...base, id: "a3", name: "NoTeamNoConsent", voice_id: "vx", voice_status: "ready", base_clip_count: 0, team_id: null, consent: false }]);
    expect(screen.getByText(OPTION_VIDEO)).toBeTruthy();
    expect(screen.queryByText(/Needs/)).toBeNull();
  });
});

describe("team trainers use the full readiness rule", () => {
  it("consent and a ready voice but no clips: not selectable, 'Needs a base clip'", () => {
    const onSelect = grid([{ ...base, id: "t1", name: "Harish", voice_id: "vx", voice_status: "ready", base_clip_count: 0, team_id: "team-1", consent: true }]);
    expect(screen.getByText("Needs a base clip. Ask your admin to upload one.")).toBeTruthy();
    fireEvent.click(screen.getByText("Harish"));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("no consent: not selectable, asks the owner to record it", () => {
    const onSelect = grid([{ ...base, id: "t2", name: "Ravi", voice_id: "vx", voice_status: "ready", base_clip_count: 3, team_id: "team-1", consent: false }]);
    expect(screen.getByText("Needs consent. Ask the trainer's owner to record it.")).toBeTruthy();
    fireEvent.click(screen.getByText("Ravi"));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("voice not ready: not selectable, asks an admin to check the voice", () => {
    grid([{ ...base, id: "t3", name: "Asha", voice_id: null, voice_status: "failed", base_clip_count: 3, team_id: "team-1", consent: true }]);
    expect(screen.getByText("Needs a voice. Ask your admin to check it.")).toBeTruthy();
  });

  it("consent, voice and clips in place: selectable with the Option label", () => {
    const onSelect = grid([{ ...base, id: "t4", name: "Ready Trainer", voice_id: "vx", voice_status: "ready", base_clip_count: 4, team_id: "team-1", consent: true }]);
    expect(screen.getByText(OPTION_VIDEO)).toBeTruthy();
    fireEvent.click(screen.getByText("Ready Trainer"));
    expect(onSelect).toHaveBeenCalledWith("t4");
  });
});

describe("team photo trainers keep the voice-only rule", () => {
  it("a team photo trainer with a ready voice, no clips and no consent is selectable", () => {
    const onSelect = grid([{ ...base, id: "p1", name: "Photo Team", voice_id: "vx", voice_status: "ready", base_clip_count: 0, team_id: "team-1", consent: false, animation_mode: "photos" }]);
    expect(screen.getByText("Option 2 · photos · AI-generated")).toBeTruthy();
    fireEvent.click(screen.getByText("Photo Team"));
    expect(onSelect).toHaveBeenCalledWith("p1");
  });

  it("a team video trainer with the same facts is not selectable", () => {
    const onSelect = grid([{ ...base, id: "v1", name: "Video Team", voice_id: "vx", voice_status: "ready", base_clip_count: 0, team_id: "team-1", consent: false, animation_mode: "video" }]);
    expect(screen.getByText("Needs consent. Ask the trainer's owner to record it.")).toBeTruthy();
    fireEvent.click(screen.getByText("Video Team"));
    expect(onSelect).not.toHaveBeenCalled();
  });
});
