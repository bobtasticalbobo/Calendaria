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

import { deleteBesideMarks, fromShown, toShown } from "../src/notes/editing";

describe("invisible bold markers", () => {
  const M = "\u2063";
  it("shows bold markers as zero-width marks, one for one", () => {
    const v = "a **b c** d ** x";
    const s = toShown(v);
    expect(s).toBe(`a ${M}${M}b c${M}${M} d ** x`);
    expect(s.length).toBe(v.length);
    expect(fromShown(s)).toBe(v);
  });
  it("backspace after bold deletes its last letter", () => {
    expect(deleteBesideMarks("a **bc** d", 8, false)).toEqual({ value: "a **b** d", start: 7, end: 7 });
  });
  it("backspace on a one-letter bold removes it whole", () => {
    expect(deleteBesideMarks("a **b** d", 7, false)).toEqual({ value: "a  d", start: 2, end: 2 });
  });
  it("backspace at the start of bold deletes the letter before", () => {
    expect(deleteBesideMarks("ab**cd**", 4, false)).toEqual({ value: "a**cd**", start: 3, end: 3 });
  });
  it("delete before bold deletes its first letter", () => {
    expect(deleteBesideMarks("a **bc** d", 2, true)).toEqual({ value: "a **c** d", start: 2, end: 2 });
    expect(deleteBesideMarks("a **bc** d", 6, true)).toEqual({ value: "a **bc**d", start: 6, end: 6 });
  });
  it("leaves other places alone", () => {
    expect(deleteBesideMarks("a **bc** d", 5, false)).toBeNull();
  });
});
