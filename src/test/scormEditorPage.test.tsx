import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const auth = { user: { id: "u1" }, profile: { role: "user" } as any };
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => auth }));
const teamRole = vi.fn();
vi.mock("@/lib/scormEditAccess", async (importOriginal) => {
  const actual: any = await importOriginal();
  return { ...actual, fetchTeamRole: (...args: any[]) => teamRole(...args) };
});

import ScormEditor from "@/pages/ScormEditor";

const renderPage = () => render(<MemoryRouter><ScormEditor /></MemoryRouter>);

describe("SCORM editor page access", () => {
  beforeEach(() => { teamRole.mockReset(); });

  it("refuses a team member who is not the creator", async () => {
    auth.profile = { role: "user" };
    teamRole.mockResolvedValue("member");
    renderPage();
    expect(await screen.findByText(/Only the platform admin and the team's creator/)).toBeTruthy();
  });

  it("opens for the team creator", async () => {
    auth.profile = { role: "user" };
    teamRole.mockResolvedValue("creator");
    renderPage();
    await waitFor(() => expect(screen.getByText("Upload package (.zip)")).toBeTruthy());
  });

  it("opens for the platform admin", async () => {
    auth.profile = { role: "admin" };
    teamRole.mockResolvedValue(null);
    renderPage();
    await waitFor(() => expect(screen.getByText("Upload package (.zip)")).toBeTruthy());
  });
});
