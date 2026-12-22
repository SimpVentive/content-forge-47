import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CourseParametersDialog } from "@/components/contentforge/CourseParametersDialog";

afterEach(cleanup);

function openSettings(sourceText: string) {
  render(<CourseParametersDialog open courseTitle="Document settings" sourceText={sourceText} onConfirm={vi.fn()} onCancel={vi.fn()} />);
  return screen.getByRole("checkbox", { name: /Use uploaded document without change/ });
}

describe("document slide line-limit setting", () => {
  it("disables only the line limit for unchanged documents with authored slides and re-enables it when unchecked", () => {
    const unchanged = openSettings("Slide 1: Safety\nWear protective equipment.\nSlide 2 · Cleaning\nClean the equipment.");
    const lineLimit = screen.getByRole("button", { name: "8 lines" });
    expect(lineLimit).toBeEnabled();
    fireEvent.click(unchanged);
    for (const lines of [8, 9, 10]) expect(screen.getByRole("button", { name: `${lines} lines` })).toBeDisabled();
    expect(screen.getByRole("spinbutton", { name: "" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "2x" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Bound Flipchart" })).toBeEnabled();
    fireEvent.click(unchanged);
    expect(lineLimit).toBeEnabled();
  });

  it("keeps the line limit available for unchanged continuous text", () => {
    fireEvent.click(openSettings("Wear protective equipment. Clean the equipment after use."));
    expect(screen.getByRole("button", { name: "8 lines" })).toBeEnabled();
  });
});