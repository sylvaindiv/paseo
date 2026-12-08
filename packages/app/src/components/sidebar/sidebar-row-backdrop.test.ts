import { describe, expect, it } from "vitest";
import { getSidebarRowBackdrop } from "./sidebar-row-backdrop";

describe("getSidebarRowBackdrop", () => {
  it("keeps selected rows on the selected surface while hovered", () => {
    expect(getSidebarRowBackdrop({ selected: true, isHovered: true })).toBe(
      "surfaceSidebarSelected",
    );
  });

  it("uses the hover surface for an unselected hovered row", () => {
    expect(getSidebarRowBackdrop({ isHovered: true })).toBe("surfaceSidebarHover");
  });

  it("uses the project background for a resting row inside the card", () => {
    expect(getSidebarRowBackdrop({ inProjectCard: true })).toBe("surfaceSidebarProject");
  });

  it("uses the selected surface for a workspace inside a project card", () => {
    expect(getSidebarRowBackdrop({ selected: true, isHovered: true, inProjectCard: true })).toBe(
      "surfaceSidebarSelected",
    );
  });
});
