import { describe, expect, it } from "vitest";
import { applyDocumentPictures, type DocumentPicture, type ModuleVisualLike } from "@/lib/documentImageAssignment";
import {
  imagesInPartOrder,
  relsPathFor,
  resolveZipPath,
} from "../../supabase/functions/extract-document/documentImages";

const pic = (n: number): DocumentPicture => ({ name: `image${n}.png`, mimeType: "image/png", dataUrl: `data:image/png;base64,${n}` });

const topics = () => [
  { topic_title: "A", image_needed: true },
  { topic_title: "B", image_needed: false },
  { topic_title: "C", image_needed: true },
];

describe("applyDocumentPictures", () => {
  it("places pictures on topics in order and leaves the rest to AI when allowed", () => {
    const modules: ModuleVisualLike[] = [{ topic_visuals: topics() }];
    const result = applyDocumentPictures(modules, [pic(1)], { useDocumentImages: true, useAiImages: true });
    const [a, b, c] = modules[0].topic_visuals!;
    expect(a.generated_image_data_url).toBe("data:image/png;base64,1");
    expect(a.image_source).toBe("document");
    expect(a.image_approved).toBe(true);
    expect(a.image_needed).toBe(false);
    expect(b.image_needed).toBe(false); // was never planned, stays as planned
    expect(c.image_needed).toBe(true);  // no picture left, so AI keeps it
    expect(result).toEqual({ placed: 1, unused: 0, withoutPicture: 0, assignments: [{ topic: "A", picture: "image1.png" }] });
  });

  it("turns AI pictures off for topics without a document picture", () => {
    const modules: ModuleVisualLike[] = [{ topic_visuals: topics() }];
    const result = applyDocumentPictures(modules, [pic(1)], { useDocumentImages: true, useAiImages: false });
    const [, , c] = modules[0].topic_visuals!;
    expect(c.image_needed).toBe(false);
    expect(c.generated_image_data_url).toBeUndefined();
    expect(result.withoutPicture).toBe(2);
  });

  it("with no document pictures, AI-only policy keeps the planned images", () => {
    const modules: ModuleVisualLike[] = [{ topic_visuals: topics() }];
    applyDocumentPictures(modules, [], { useDocumentImages: true, useAiImages: true });
    expect(modules[0].topic_visuals!.map((t) => t.image_needed)).toEqual([true, false, true]);
  });

  it("with AI off and no document pictures, no topic gets a picture", () => {
    const modules: ModuleVisualLike[] = [{ topic_visuals: topics() }];
    applyDocumentPictures(modules, [], { useDocumentImages: false, useAiImages: false });
    expect(modules[0].topic_visuals!.every((t) => t.image_needed === false)).toBe(true);
  });

  it("ignores document pictures when that option is off", () => {
    const modules: ModuleVisualLike[] = [{ topic_visuals: topics() }];
    const result = applyDocumentPictures(modules, [pic(1)], { useDocumentImages: false, useAiImages: true });
    expect(modules[0].topic_visuals![0].generated_image_data_url).toBeUndefined();
    expect(result.placed).toBe(0);
  });

  it("counts pictures that have no topic to go on", () => {
    const modules: ModuleVisualLike[] = [{ topic_visuals: [{ topic_title: "A" }] }];
    const result = applyDocumentPictures(modules, [pic(1), pic(2)], { useDocumentImages: true, useAiImages: true });
    expect(result.placed).toBe(1);
    expect(result.unused).toBe(1);
  });

  it("walks topics across modules in order", () => {
    const modules: ModuleVisualLike[] = [{ topic_visuals: [{ topic_title: "A" }] }, { topic_visuals: [{ topic_title: "B" }] }];
    applyDocumentPictures(modules, [pic(1), pic(2)], { useDocumentImages: true, useAiImages: true });
    expect(modules[0].topic_visuals![0].generated_image_data_url).toBe("data:image/png;base64,1");
    expect(modules[1].topic_visuals![0].generated_image_data_url).toBe("data:image/png;base64,2");
  });
});

describe("document picture order (backend helper)", () => {
  const rels = `<?xml version="1.0"?><Relationships>
    <Relationship Id="rId1" Type="http://x/styles" Target="styles.xml"/>
    <Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/>
    <Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image2.jpeg"/>
  </Relationships>`;

  it("returns pictures in the order they appear in the text, not the relationship order", () => {
    const xml = `<w:p><a:blip r:embed="rId9"/></w:p><w:p>Text</w:p><w:p><a:blip r:embed="rId7"/></w:p>`;
    const refs = imagesInPartOrder("word/document.xml", xml, rels);
    expect(refs.map((r) => r.path)).toEqual(["word/media/image2.jpeg", "word/media/image1.png"]);
    expect(refs.map((r) => r.mimeType)).toEqual(["image/jpeg", "image/png"]);
  });

  it("keeps a picture used twice only once, at its first position", () => {
    const xml = `<a:blip r:embed="rId7"/><a:blip r:embed="rId9"/><a:blip r:embed="rId7"/>`;
    expect(imagesInPartOrder("word/document.xml", xml, rels).map((r) => r.path))
      .toEqual(["word/media/image1.png", "word/media/image2.jpeg"]);
  });

  it("skips relationships that are not pictures", () => {
    const xml = `<a:blip r:embed="rId1"/>`;
    expect(imagesInPartOrder("word/document.xml", xml, rels)).toEqual([]);
  });

  it("resolves slide picture targets that go up a folder", () => {
    expect(resolveZipPath("ppt/slides", "../media/image3.png")).toBe("ppt/media/image3.png");
    expect(relsPathFor("ppt/slides/slide2.xml")).toBe("ppt/slides/_rels/slide2.xml.rels");
    expect(relsPathFor("word/document.xml")).toBe("word/_rels/document.xml.rels");
  });
});

describe("pictures keep the section they sit under", () => {
  it("assigns each picture to the Slide N heading above it", async () => {
    const { imagesWithSections } = await import("../../supabase/functions/extract-document/documentImages");
    const rels = `<Relationships>
      <Relationship Id="rId1" Type="http://x/image" Target="media/a.png"/>
      <Relationship Id="rId2" Type="http://x/image" Target="media/b.png"/>
      <Relationship Id="rId3" Type="http://x/image" Target="media/c.png"/></Relationships>`;
    const xml = [
      '<w:p><w:r><w:t>Slide 1 · Welcome</w:t></w:r></w:p>',
      '<w:p><w:r><a:blip r:embed="rId1"/></w:r></w:p>',
      '<w:p><w:r><w:t>Slide 7 · Leadership team</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>Lady: Leadership Team.</w:t></w:r></w:p>',
      '<w:p><w:r><a:blip r:embed="rId2"/></w:r></w:p>',
      '<w:p><w:r><a:blip r:embed="rId3"/></w:r></w:p>',
    ].join("");
    const pics = imagesWithSections("word/document.xml", xml, rels);
    expect(pics.map((p) => [p.path, p.sectionNumber, p.sectionTitle])).toEqual([
      ["word/media/a.png", 1, "Welcome"],
      ["word/media/b.png", 7, "Leadership team"],
      ["word/media/c.png", 7, "Leadership team"],
    ]);
  });

  it("gives pictures before any Slide heading no section", async () => {
    const { imagesWithSections } = await import("../../supabase/functions/extract-document/documentImages");
    const rels = `<Relationships><Relationship Id="rId1" Type="http://x/image" Target="media/a.png"/></Relationships>`;
    const pics = imagesWithSections("word/document.xml", '<w:p><a:blip r:embed="rId1"/></w:p>', rels);
    expect(pics[0].sectionNumber).toBeNull();
  });
});

describe("stripImageData", () => {
  it("removes picture bytes but keeps everything else", async () => {
    const { stripImageData } = await import("@/lib/documentImageAssignment");
    const json = JSON.stringify({
      modules: [{ topic_visuals: [{ topic_title: "A", generated_image_data_url: "data:image/png;base64,AAAA", image_source: "document" }] }],
      documentPictures: [{ name: "a.png", dataUrl: "data:image/png;base64,BBBB", sectionTitle: "Welcome" }],
    });
    const out = JSON.parse(stripImageData(json));
    expect(JSON.stringify(out)).not.toContain("base64");
    expect(out.modules[0].topic_visuals[0].topic_title).toBe("A");
    expect(out.modules[0].topic_visuals[0].image_source).toBe("document");
    expect(out.documentPictures[0].sectionTitle).toBe("Welcome");
  });
});
