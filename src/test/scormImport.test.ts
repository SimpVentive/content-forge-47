import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { extractEmbeddedCourseJson, readContentForgePackage } from "@/lib/scormImport";
import { serializeCourseData } from "@/lib/learnerScormPackage";

describe("extractEmbeddedCourseJson", () => {
  it("reads back exactly the course data that was embedded", () => {
    const course = { courseTitle: "Induction", rawOutputs: { writer: "Text with a } brace and \"quotes\" and </script>" } };
    const html = `<html><script>window.__CONTENTFORGE_COURSE__=${serializeCourseData(course)};\n(function(){})();</script></html>`;
    expect(JSON.parse(extractEmbeddedCourseJson(html) as string)).toEqual(course);
  });

  it("returns null when there is no course data", () => {
    expect(extractEmbeddedCourseJson("<html>nothing here</html>")).toBeNull();
  });
});

describe("readContentForgePackage", () => {
  it("reads a ContentForge package", async () => {
    const zip = new JSZip();
    zip.file("index.html", `<script>window.__CONTENTFORGE_COURSE__=${serializeCourseData({ courseTitle: "Ramky", rawOutputs: { writer: "Hi." } })};</script>`);
    const blob = await zip.generateAsync({ type: "arraybuffer" });
    const file = new File([blob], "ramky.zip", { type: "application/zip" });
    const imported = await readContentForgePackage(file);
    expect(imported.courseTitle).toBe("Ramky");
    expect(imported.props.rawOutputs.writer).toBe("Hi.");
  });

  it("refuses a SCORM file that is not from ContentForge", async () => {
    const zip = new JSZip();
    zip.file("index.html", "<html><script src=\"player.js\"></script></html>");
    const blob = await zip.generateAsync({ type: "arraybuffer" });
    await expect(readContentForgePackage(new File([blob], "other.zip"))).rejects.toThrow(/not a ContentForge package/);
  });

  it("refuses files that are not zips", async () => {
    await expect(readContentForgePackage(new File(["x"], "course.pptx"))).rejects.toThrow(/\.zip/);
  });
});
