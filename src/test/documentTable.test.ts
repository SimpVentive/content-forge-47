import { describe, expect, it } from "vitest";
import { docxContent } from "../../supabase/functions/extract-document/documentText";
import { prepareVerbatimScript } from "@/lib/verbatimScript";
import { parseDocumentScreens, spokenTableRow, verbatimBlocks } from "@/lib/documentScreens";
import { buildSlideNarration } from "@/components/contentforge/LearnerPreview";

// A Word table is read one row per line, so the learner screen can draw it as a table.
const p = (inner: string) => `<w:p>${inner}</w:p>`;
const t = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const cell = (...paragraphs: string[]) => `<w:tc><w:tcPr><w:tcW w:w="2000"/></w:tcPr>${paragraphs.map((x) => p(t(x))).join("")}</w:tc>`;
const row = (...cells: string[]) => `<w:tr><w:trPr/>${cells.join("")}</w:tr>`;
const table = (...rows: string[]) => `<w:tbl><w:tblPr><w:tblStyle w:val="Table"/></w:tblPr><w:tblGrid/>${rows.join("")}</w:tbl>`;

const xml = `<w:document><w:body>${[
  p(t("Slide 1 · Defects")),
  p(t("A packaging line inspected 100 cartons.")),
  table(
    row(cell("Defect"), cell("Count"), cell("Share of 40")),
    row(cell("Damaged seal"), cell("16"), cell("40%")),
    row(cell("Wrong label"), cell("10"), cell("25%")),
    row(cell("Other"), cell(""), cell("5%")),
  ),
  p(t("Ends with the total.")),
].join("")}</w:body></w:document>`;

describe("Word tables in an uploaded document", () => {
  it("reads each table row as one line with its cells in order", () => {
    const { text } = docxContent(xml, "");
    expect(text.split("\n")).toEqual([
      "Slide 1 · Defects",
      "A packaging line inspected 100 cartons.",
      "| Defect | Count | Share of 40 |",
      "| Damaged seal | 16 | 40% |",
      "| Wrong label | 10 | 25% |",
      "| Other | | 5% |",
      "Ends with the total.",
    ]);
  });

  it("joins the paragraphs of one cell, and keeps an empty cell so the columns line up", () => {
    const { text } = docxContent(
      xml.replace("<w:t xml:space=\"preserve\">Wrong label</w:t>", "<w:t xml:space=\"preserve\">Wrong</w:t></w:r></w:p><w:p><w:r><w:t xml:space=\"preserve\">label</w:t>"),
      "",
    );
    expect(text).toContain("| Wrong label | 10 | 25% |");
  });

  it("keeps a picture inside a table on the table's first row", () => {
    const pictureCell = '<w:tc><w:p><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p></w:tc>';
    const withPicture = xml.replace("<w:tblGrid/>", `<w:tblGrid/>${row(pictureCell, cell("Count"), cell("Share of 40"))}`);
    const rels = '<Relationship Id="rId1" Type="x/image" Target="media/image1.png"/>';
    const content = docxContent(withPicture, rels);
    expect(content.pictures).toHaveLength(1);
    expect(content.pictures[0].path).toBe("word/media/image1.png");
    expect(content.pictures[0].line).toBe(2);
    expect(content.pictures[0].position).toBe("in");
  });

  it("groups consecutive table rows into one table block and reads each row as a sentence", () => {
    const script = prepareVerbatimScript(docxContent(xml, "").text);
    const screens = parseDocumentScreens(script);
    expect(screens).toHaveLength(1);
    const blocks = verbatimBlocks(screens[0].paragraphs.join("\n\n"));
    expect(blocks.map((b) => b.text)).toEqual(["A packaging line inspected 100 cartons.", "", "Ends with the total."]);
    expect(blocks[1].table).toEqual([
      ["Defect", "Count", "Share of 40"],
      ["Damaged seal", "16", "40%"],
      ["Wrong label", "10", "25%"],
      ["Other", "", "5%"],
    ]);
    expect(spokenTableRow(["Damaged seal", "16", "40%"])).toBe("Damaged seal, 16, 40%.");
    expect(spokenTableRow(["Other", "", "5%"])).toBe("Other, 5%.");
  });

  it("narrates a table screen row by row, never reading the pipes aloud", () => {
    const script = prepareVerbatimScript(docxContent(xml, "").text);
    const [screen] = parseDocumentScreens(script);
    const narration = buildSlideNarration({
      type: "content",
      verbatim: true,
      content: screen.paragraphs.join("\n\n"),
    } as any);
    expect(narration).not.toContain("|");
    expect(narration).toContain("Damaged seal, 16, 40%.");
    expect(narration).toContain("Ends with the total.");
  });
});
