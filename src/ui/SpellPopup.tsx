import { useEffect, useRef, useState } from "react";
import { checkSpelling, selectedWord, textRect, type SelectedWord } from "./spelling";

type Field = HTMLTextAreaElement | HTMLInputElement;

interface Shown extends SelectedWord {
  el: Field;
  x: number;
  y: number;
  suggestions: string[];
}

/** Fields whose text can be checked: text areas and plain text inputs. */
function textField(el: Element | null): Field | null {
  if (el instanceof HTMLTextAreaElement) return el.readOnly || el.disabled ? null : el;
  if (el instanceof HTMLInputElement && ["text", "search", ""].includes(el.type)) {
    return el.readOnly || el.disabled ? null : el;
  }
  return null;
}

/** How long a selection must stay put before it is looked up. */
const SETTLE_MS = 250;

/**
 * Select a word in any text field and, when neither Estonian nor English
 * knows it, a small bar under it offers corrections. A field can take the
 * replacement itself (the page editor does, for its undo) by cancelling the
 * "spellreplace" event; otherwise it is typed in like a paste.
 */
export function SpellPopup() {
  const [shown, setShown] = useState<Shown | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: number | undefined;
    let asked = 0;

    const look = () => {
      clearTimeout(timer);
      const el = textField(document.activeElement);
      const at = el && el.selectionStart !== null && el.selectionEnd !== null
        ? selectedWord(el.value, el.selectionStart, el.selectionEnd)
        : null;
      setShown((s) => (s && el === s.el && at && at.start === s.start && at.end === s.end ? s : null));
      if (!el || !at) return;
      const ask = ++asked;
      timer = window.setTimeout(async () => {
        const answer = await checkSpelling(at.word);
        if (ask !== asked || !answer || answer.correct) return;
        if (document.activeElement !== el || el.value.slice(at.start, at.end) !== at.word) return;
        const r = textRect(el, at.start, at.end);
        const touch = matchMedia("(pointer: coarse)").matches;
        // On a phone the selection handles hang under the word: go below them.
        setShown({ ...at, el, x: r.left, y: r.bottom + (touch ? 30 : 6), suggestions: answer.suggestions });
      }, SETTLE_MS);
    };
    const hide = () => {
      clearTimeout(timer);
      asked++;
      setShown(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };

    document.addEventListener("selectionchange", look);
    // Text fields fire "select" when their selection changes; not every web view
    // reports those as a document selectionchange.
    document.addEventListener("select", look, true);
    document.addEventListener("focusout", hide);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", hide);
    document.addEventListener("scroll", hide, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("selectionchange", look);
      document.removeEventListener("select", look, true);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", hide);
      document.removeEventListener("scroll", hide, true);
    };
  }, []);

  // Keep the bar on screen.
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!shown || !ref.current) return setPlace(null);
    const { width, height } = ref.current.getBoundingClientRect();
    const left = Math.max(6, Math.min(shown.x, window.innerWidth - width - 6));
    const below = shown.y + height + 6 <= window.innerHeight;
    const top = below ? shown.y : Math.max(6, shown.y - height - 40);
    setPlace({ left, top });
  }, [shown]);

  if (!shown) return null;

  const replace = (text: string) => {
    const { el, start, end } = shown;
    setShown(null);
    el.focus();
    const event = new CustomEvent("spellreplace", { detail: { start, end, text }, cancelable: true });
    if (!el.dispatchEvent(event)) return;
    el.setSelectionRange(start, end);
    // Typed in through the browser so the field's own change handling runs.
    if (!document.execCommand("insertText", false, text)) {
      el.setRangeText(text, start, end, "end");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  };

  return (
    <div
      ref={ref}
      className="spell-pop"
      role="menu"
      aria-label={`Spelling of ${shown.word}`}
      style={place ? { left: place.left, top: place.top } : { left: shown.x, top: shown.y, visibility: "hidden" }}
      // Keep focus and the selection in the field.
      onMouseDown={(e) => e.preventDefault()}
    >
      <span className="spell-label">spelling</span>
      {shown.suggestions.length ? (
        shown.suggestions.map((s) => (
          <button type="button" role="menuitem" key={s} onClick={() => replace(s)}>
            {s}
          </button>
        ))
      ) : (
        <span className="spell-none">no suggestions</span>
      )}
    </div>
  );
}
