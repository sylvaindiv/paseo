import { afterEach, expect, it, vi } from "vitest";
import { readVisibleWorkspaceIds } from "./web.js";

vi.mock("react-native", () => ({ Platform: { OS: "web" } }));
afterEach(() => vi.unstubAllGlobals());

function element(id: string, visible = true, children: unknown[] = []) {
  return {
    getAttribute: () => id,
    getClientRects: () => ({ length: Number(visible) }),
    querySelectorAll: () => children,
  };
}

it("reads only shown rows for the selected host, and handles duplicate rows", () => {
  const local = element("sidebar-workspace-row-local:open");
  const remote = element("sidebar-workspace-row-other:remote");
  const hidden = element("sidebar-workspace-row-local:hidden", false);
  const hiddenList = element("sidebar-list", false, [element("sidebar-workspace-row-local:old")]);
  vi.stubGlobal("document", {
    querySelectorAll: () => [
      element("sidebar-list", true, [local, remote, hidden, local]),
      hiddenList,
    ],
  });
  expect(readVisibleWorkspaceIds("local")).toEqual(["open"]);
});

it("distinguishes an empty sidebar from an unavailable sidebar", () => {
  vi.stubGlobal("document", { querySelectorAll: () => [element("sidebar-list")] });
  expect(readVisibleWorkspaceIds("local")).toEqual([]);
  vi.stubGlobal("document", { querySelectorAll: () => [] });
  expect(readVisibleWorkspaceIds("local")).toBeNull();
});
