import { invoke } from "@tauri-apps/api/core";

/**
 * Spelling suggestions for a selected word. The web view's own spellcheck is
 * off (no red underlines, Windows only knew English), so the app asks the
 * bundled Estonian and English dictionaries itself when a word is selected.
 */

export interface Spelling {
  correct: boolean;
  suggestions: string[];
}

/** A word in the selection, with where it sits in the field's text. */
export interface SelectedWord {
  word: string;
  start: number;
  end: number;
}

const LETTERS = /^[\p{L}\p{M}]+(?:['’-][\p{L}\p{M}]+)*$/u;

/**
 * The one word a selection covers, ignoring spaces and punctuation around it
 * (a double-click on Windows takes the space after the word too). Null for
 * anything that isn't a single word of letters, such as two words, a number
 * or a date.
 */
export function selectedWord(text: string, start: number, end: number): SelectedWord | null {
  if (end <= start || end - start > 60) return null;
  let s = start;
  let e = end;
  while (s < e && /[\s.,;:!?"“”„«»()[\]{}*_#\u2063]/u.test(text[s])) s++;
  while (e > s && /[\s.,;:!?"“”„«»()[\]{}*_#\u2063]/u.test(text[e - 1])) e--;
  const word = text.slice(s, e);
  if (word.length < 2 || !LETTERS.test(word)) return null;
  return { word, start: s, end: e };
}

const cache = new Map<string, Promise<Spelling | null>>();

/** Asks the app's dictionaries; null when they can't be reached (e.g. in a plain browser). */
export function checkSpelling(word: string): Promise<Spelling | null> {
  let answer = cache.get(word);
  if (!answer) {
    answer = invoke<Spelling>("spell_check", { word }).catch(() => null);
    cache.set(word, answer);
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
  }
  return answer;
}

const COPIED = [
  "boxSizing",
  "width",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
  "borderStyle",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "fontStyle",
  "fontVariant",
  "fontWeight",
  "fontStretch",
  "fontSize",
  "lineHeight",
  "fontFamily",
  "textAlign",
  "textTransform",
  "textIndent",
  "letterSpacing",
  "wordSpacing",
  "tabSize",
] as const;

/**
 * Where a stretch of a text field's value is drawn on screen, found by laying
 * the same text out in a hidden copy of the field.
 */
export function textRect(el: HTMLTextAreaElement | HTMLInputElement, start: number, end: number): DOMRect {
  const box = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const copy = document.createElement("div");
  for (const key of COPIED) copy.style[key] = style[key];
  const single = el instanceof HTMLInputElement;
  copy.style.position = "fixed";
  copy.style.visibility = "hidden";
  copy.style.left = `${box.left}px`;
  copy.style.top = `${box.top}px`;
  copy.style.whiteSpace = single ? "pre" : "pre-wrap";
  copy.style.overflowWrap = single ? "normal" : "break-word";
  copy.style.overflow = "hidden";
  copy.textContent = el.value.slice(0, start);
  const mark = document.createElement("span");
  mark.textContent = el.value.slice(start, end) || "​";
  copy.appendChild(mark);
  document.body.appendChild(copy);
  const r = mark.getBoundingClientRect();
  copy.remove();
  const left = Math.min(Math.max(r.left - el.scrollLeft, box.left), box.right);
  const top = r.top - el.scrollTop;
  return new DOMRect(left, top, r.width, r.height);
}
