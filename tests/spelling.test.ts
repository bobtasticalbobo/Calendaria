import { describe, expect, it } from "vitest";
import { selectedWord } from "../src/ui/spelling";

describe("selectedWord", () => {
  const text = "Tere, kalendr! See on jõulupuu ja don't 24/10/2026 two words";
  const at = (word: string, extra = 0) => {
    const start = text.indexOf(word);
    return selectedWord(text, start, start + word.length + extra);
  };

  it("takes a selected word", () => {
    expect(at("jõulupuu")).toEqual({ word: "jõulupuu", start: text.indexOf("jõulupuu"), end: text.indexOf("jõulupuu") + 8 });
    expect(at("don't")?.word).toBe("don't");
  });

  it("drops the space and punctuation a double-click takes with it", () => {
    expect(at("kalendr", 2)?.word).toBe("kalendr");
    expect(at("Tere", 1)?.word).toBe("Tere");
  });

  it("ignores more than one word, numbers, single letters and empty selections", () => {
    expect(at("two words")).toBeNull();
    expect(at("24/10/2026")).toBeNull();
    expect(selectedWord("a b", 0, 1)).toBeNull();
    expect(selectedWord(text, 3, 3)).toBeNull();
  });
});
