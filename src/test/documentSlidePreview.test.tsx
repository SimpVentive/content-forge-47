import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { SlidePreview } from "@/components/contentforge/SlidePreview";
import { buildSlides } from "@/components/contentforge/LearnerPreview";
import { isDocumentModeCourse } from "@/lib/documentScreens";

const script = ["[NEW SLIDE]", "# Welcome", "Renvion welcomes you.", "[NEW SLIDE]", "# Ramky Group", "Ramky Group is a diversified group.", "It works in many sectors."].join("\n");
const visual = JSON.stringify({ verbatimScript: true, documentPagination: "slides", documentPictures: [] });
// The AI outline has five topics; the document has two slides.
const architect = JSON.stringify({ modules: [{ module_title: "Induction", topics: ["A", "B", "C", "D", "E"] }] });

describe("slide preview of an unchanged document", () => {
  it("shows the cover plus one slide per document slide, not the outline's topics", () => {
    const { slides } = buildSlides({ writer: script, architect, visual, assessment: "{}" } as any, [], "5 min", 10, "standard" as any);
    render(<SlidePreview archRaw={architect} visualRaw={visual} writerRaw={script} courseTitle="Induction" documentSlides={slides as any} />);
    expect(screen.getByText("3 slides")).toBeInTheDocument();
    expect(screen.getByText("Slide 1 of 3")).toBeInTheDocument();
  });

  it("recognises a document-mode course from the visual step's output", () => {
    expect(isDocumentModeCourse(visual)).toBe(true);
    expect(isDocumentModeCourse(JSON.stringify({ modules: [] }))).toBe(false);
    expect(isDocumentModeCourse(undefined)).toBe(false);
  });
});
