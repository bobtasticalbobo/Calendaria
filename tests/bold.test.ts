import { describe, expect, it } from "vitest";
import { boldParts, toggleWrap } from "../src/notes/editing";

describe("bold", () => {
  it("wraps the selection, leaving end spaces outside", () => {
    const v = "x 50% Eksam y";
    expect(toggleWrap(v, 1, 11, "**")).toEqual({ value: "x **50% Eksam** y", start: 4, end: 13 });
  });
  it("unwraps when the markers sit around the selection", () => {
    expect(toggleWrap("a **b** c", 4, 5, "**")).toEqual({ value: "a b c", start: 2, end: 3 });
    expect(toggleWrap("a **b** c", 2, 7, "**")).toEqual({ value: "a b c", start: 2, end: 3 });
  });
  it("puts empty markers at the cursor", () => {
    expect(toggleWrap("ab", 1, 1, "**")).toEqual({ value: "a****b", start: 3, end: 3 });
  });
  it("splits bold runs, including a space after the opening markers", () => {
    expect(boldParts("** 50% Eksam**")).toEqual([
      { text: "**", kind: "mark" },
      { text: " 50% Eksam", kind: "bold" },
      { text: "**", kind: "mark" },
    ]);
    expect(boldParts("plain")).toEqual([{ text: "plain", kind: "plain" }]);
    expect(boldParts("a **b** c").map((p) => p.kind)).toEqual(["plain", "mark", "bold", "mark", "plain"]);
  });
});
