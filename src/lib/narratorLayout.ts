// Which side of the slide the narrator sits on. Pure functions only.
// "alternate" splits the course into blocks of about `every` slides, so the blocks come out even: a course of
// 10 slides with every = 4 gets blocks of 3 and 4 slides (3 blocks), not 4, 4, 2. Blocks alternate right, left, right...

export type NarratorSide = "right" | "left" | "alternate";
export type NarratorEvery = 3 | 4;

export function narratorSideForSlide(index: number, total: number, side: NarratorSide = "right", every: NarratorEvery = 4): "right" | "left" {
  if (side === "left") return "left";
  if (side === "right" || total <= 0) return "right";
  const blocks = Math.max(1, Math.round(total / every));
  const block = Math.min(blocks - 1, Math.floor((index * blocks) / total));
  return block % 2 === 0 ? "right" : "left";
}
