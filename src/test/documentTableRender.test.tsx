import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { SlidePreview } from "@/components/contentforge/SlidePreview";
import { buildSlides } from "@/components/contentforge/LearnerPreview";

// The document's table, as the reader writes it: one row per line.
const script = [
  "[NEW SLIDE]",
  "# Defects",
  "A packaging line inspected 100 cartons.",
  "| Defect | Count | Share of 40 |",
  "| Damaged seal | 16 | 40% |",
  "| Wrong label | 10 | 25% |",
  "| Total | 40 | 100% |",
  "Ends with the total.",
].join("\n");
const visual = JSON.stringify({ verbatimScript: true, documentPagination: "slides", documentPictures: [] });
const architect = JSON.stringify({ modules: [{ module_title: "Induction", topics: ["A"] }] });

describe("a table in an unchanged document", () => {
  it("shows the output-panel screen's table as a table, not as pipe-separated lines", () => {
    const { slides } = buildSlides({ writer: script, architect, visual, assessment: "{}" } as any, [], "5 min", 10, "standard" as any);
    render(<SlidePreview archRaw={architect} visualRaw={visual} writerRaw={script} courseTitle="Induction" documentSlides={slides as any} />);
    // The preview opens on the cover; select the "Defects" screen from the list.
    fireEvent.click(screen.getAllByText("Defects")[0].closest("button")!);
    const table = screen.getByRole("table");
    expect(table.querySelectorAll("th")).toHaveLength(3);
    expect(table.querySelectorAll("tbody tr")).toHaveLength(3);
    expect(screen.getByText("Damaged seal").tagName).toBe("TD");
    expect(screen.getByText("Ends with the total.").tagName).toBe("P");
    expect(screen.queryByText(/\|/)).toBeNull();
  });
});
