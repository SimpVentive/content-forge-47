import { describe, expect, it } from "vitest";
import { canEditScormPackages } from "@/lib/scormEditAccess";

describe("canEditScormPackages", () => {
  it("allows the platform admin and the team creator", () => {
    expect(canEditScormPackages("admin", null)).toBe(true);
    expect(canEditScormPackages("user", "creator")).toBe(true);
  });
  it("does not allow a team admin or member, or a plain user", () => {
    expect(canEditScormPackages("user", "admin")).toBe(false);
    expect(canEditScormPackages("user", "member")).toBe(false);
    expect(canEditScormPackages("user", null)).toBe(false);
  });
});
