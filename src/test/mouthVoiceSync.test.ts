import { describe, expect, it, vi } from "vitest";
import { decodeAudioUrlToBytes } from "@/lib/mouthTrackStore";
import { renderMouthFrame } from "@/lib/trainerMouth";
import { DEFAULT_FACE } from "@/lib/trainerFacePoints";
import { learnerDocument } from "@/lib/learnerScormPackage";

describe("mouth-to-voice synchronization", () => {
  it("decodes base64 audio data URLs directly without calling fetch (LMS CSP safe)", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const bytes = await decodeAudioUrlToBytes("data:audio/mpeg;base64,SGVsbG8=");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(bytes).not.toBeNull();
    expect(Array.from(new Uint8Array(bytes!))).toEqual([72, 101, 108, 108, 111]);
    fetchSpy.mockRestore();
  });

  it("closes the mouth immediately on silence (flag 2) in both drawn and photo-sprite modes", () => {
    const drawn = document.createElement("div");
    renderMouthFrame(drawn, { open: 0.6, spread: 0.5, flag: 0 }, DEFAULT_FACE, "d", false, null);
    expect(drawn.getAttribute("data-sig")?.startsWith("open|")).toBe(true);
    // Even while smoothed openness is still > 0.05, silence flag 2 closes immediately
    renderMouthFrame(drawn, { open: 0.4, spread: 0.5, flag: 2 }, DEFAULT_FACE, "d", false, null);
    expect(drawn.getAttribute("data-sig")?.startsWith("closed|")).toBe(true);

    const spriteEl = document.createElement("div");
    const sprites = { slight: "eh.jpg", open: "ah.jpg", blink: "blink.jpg" };
    renderMouthFrame(spriteEl, { open: 0.7, spread: 0.5, flag: 0 }, DEFAULT_FACE, "s", false, sprites);
    expect(spriteEl.querySelector('[data-role="sprite-open"]')?.getAttribute("style")).toContain("opacity: 1");
    renderMouthFrame(spriteEl, { open: 0.4, spread: 0.5, flag: 2 }, DEFAULT_FACE, "s", false, sprites);
    expect(spriteEl.querySelector('[data-role="sprite-open"]')?.getAttribute("style")).toContain("opacity: 0");
    expect(spriteEl.querySelector('[data-role="sprite-slight"]')?.getAttribute("style")).toContain("opacity: 0");
  });

  it("embeds precomputed mouthTracksBySlide in the standalone SCORM document", () => {
    const html = learnerDocument("Sync Course", {
      courseTitle: "Sync Course",
      avatarTrainerId: "soumya",
      rawOutputs: { architect: "{}", writer: "Lesson", visual: "{}", assessment: "{}" },
      exportMedia: {
        audioBySlide: { 1: "data:audio/mpeg;base64,AA==" },
        mouthTracksBySlide: { 1: "052550950052" },
      },
    }, { js: "", css: "" });
    expect(html).toContain('"mouthTracksBySlide":{"1":"052550950052"}');
  });
});