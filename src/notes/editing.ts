/** Text edits for the page editor, kept apart from the DOM so they can be tested. */

export interface Edit {
  value: string;
  start: number;
  end: number;
}

const LIST_ITEM = /^(\s*)([-*]|\d+\.)\s(\[[ xX]\]\s)?/;

function lineBounds(value: string, at: number): { start: number; end: number } {
  const start = value.lastIndexOf("\n", at - 1) + 1;
  const nl = value.indexOf("\n", at);
  return { start, end: nl < 0 ? value.length : nl };
}

/**
 * Enter inside a list item starts the next item, with an empty box for a
 * checklist and the next number for a numbered list. Enter on an empty item
 * ends the list. Returns null when the cursor isn't in a list item.
 */
export function continueList(value: string, start: number, end: number): Edit | null {
  if (start !== end) return null;
  const line = lineBounds(value, start);
  const text = value.slice(line.start, line.end);
  const m = LIST_ITEM.exec(text);
  if (!m || start < line.start + m[0].length) return null;
  if (!text.slice(m[0].length).trim() && start === line.end) {
    const cleared = value.slice(0, line.start) + value.slice(line.end);
    return { value: cleared, start: line.start, end: line.start };
  }
  const marker = /^\d+\.$/.test(m[2]) ? `${Number.parseInt(m[2], 10) + 1}.` : m[2];
  const prefix = `\n${m[1]}${marker} ${m[3] ? "[ ] " : ""}`;
  const next = value.slice(0, start) + prefix + value.slice(start);
  const cursor = start + prefix.length;
  return { value: next, start: cursor, end: cursor };
}

/** Ticks or unticks the checklist item on line `index`. */
export function toggleTaskLine(value: string, index: number): string {
  const lines = value.split("\n");
  const line = lines[index];
  if (line === undefined) return value;
  lines[index] = line.replace(
    /^(\s*(?:[-*]|\d+\.)\s)\[([ xX])\]/,
    (_, lead, mark) => `${lead}[${mark === " " ? "x" : " "}]`,
  );
  return lines.join("\n");
}

/**
 * Ctrl+Enter: ticks or unticks the checklist item under the cursor, or makes
 * the line a checklist item if it isn't one.
 */
export function toggleTaskAtCursor(value: string, cursor: number): Edit {
  const line = lineBounds(value, cursor);
  const text = value.slice(line.start, line.end);
  let replaced: string;
  if (/^\s*(?:[-*]|\d+\.)\s\[[ xX]\]/.test(text)) {
    replaced = toggleTaskLine(text, 0);
  } else {
    const m = /^(\s*)(?:([-*]|\d+\.)\s)?/.exec(text)!;
    replaced = `${m[1]}${m[2] ?? "-"} [ ] ${text.slice(m[0].length)}`;
  }
  const shift = replaced.length - text.length;
  const next = value.slice(0, line.start) + replaced + value.slice(line.end);
  return { value: next, start: cursor + shift, end: cursor + shift };
}

/** What one Tab puts in front of a line. A real tab, drawn wide (see .page-text tab-size). */
export const INDENT = "\t";

/**
 * Tab and Shift+Tab: indent or outdent every line the selection touches.
 * Indenting adds a tab; outdenting takes away a tab, or up to two spaces
 * (the old indent step).
 */
export function indentLines(value: string, start: number, end: number, outdent: boolean): Edit {
  const from = value.lastIndexOf("\n", start - 1) + 1;
  // A selection that ends right after a line break doesn't take in the next line.
  const last = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const to = lineBounds(value, last).end;
  const lines = value.slice(from, to).split("\n");
  let firstShift = 0;
  let total = 0;
  const changed = lines.map((line, i) => {
    let shift: number;
    let out: string;
    if (outdent) {
      const remove = line.startsWith("\t") ? 1 : line.startsWith("  ") ? 2 : line.startsWith(" ") ? 1 : 0;
      out = line.slice(remove);
      shift = -remove;
    } else {
      out = INDENT + line;
      shift = INDENT.length;
    }
    if (i === 0) firstShift = shift;
    total += shift;
    return out;
  });
  const next = value.slice(0, from) + changed.join("\n") + value.slice(to);
  return { value: next, start: Math.max(from, start + firstShift), end: Math.max(from, end + total) };
}

/** A page's text and selection, as kept for undo. */
export interface Snapshot {
  value: string;
  start: number;
  end: number;
}

const TYPING_PAUSE_MS = 1000;
const HISTORY_LIMIT = 300;

/**
 * Undo and redo for the page text. The textarea's own undo can't be used: the
 * editor changes the text itself (Tab, lists, checkboxes, dates), and the
 * browser drops or garbles its history when that happens.
 * Typing is grouped into one step until a pause, a new line or a cursor jump.
 */
export class History {
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  /** Where the last typed character left the cursor, while a typing step is open. */
  private typingAt: number | null = null;
  private typedAt = 0;

  /** Call before a change, with the text as it was. `typing` lets the change join the open typing step. */
  record(before: Snapshot, typing = false, now = Date.now()): void {
    const joins =
      typing &&
      this.typingAt !== null &&
      before.start === before.end &&
      before.start === this.typingAt &&
      now - this.typedAt < TYPING_PAUSE_MS;
    if (!joins) {
      this.past.push(before);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
    }
    this.future = [];
    this.typingAt = null;
    this.typedAt = now;
  }

  /** After a typed change: where the cursor ended up, so the next character can join the same step. */
  typed(cursor: number): void {
    this.typingAt = cursor;
  }

  /** Ends the open typing step, e.g. after a new line or a click elsewhere. */
  cut(): void {
    this.typingAt = null;
  }

  undo(current: Snapshot): Snapshot | null {
    const prev = this.past.pop();
    if (!prev) return null;
    this.future.push(current);
    this.typingAt = null;
    return prev;
  }

  redo(current: Snapshot): Snapshot | null {
    const next = this.future.pop();
    if (!next) return null;
    this.past.push(current);
    this.typingAt = null;
    return next;
  }
}

/** Puts `text` in place of the selection, as typing it would. */
export function insertText(value: string, start: number, end: number, text: string): Edit {
  const cursor = start + text.length;
  return { value: value.slice(0, start) + text + value.slice(end), start: cursor, end: cursor };
}

const CHECK_ITEM = /^(\s*)((?:[-*]|\d+\.)\s)\[[ xX]\]\s?/;

/**
 * The checkbox button: puts a checkbox in front of every line the selection
 * touches (skipping blank lines), or takes them away when they all have one.
 */
export function toggleCheckboxes(value: string, start: number, end: number): Edit {
  const from = value.lastIndexOf("\n", start - 1) + 1;
  const to = lineBounds(value, Math.max(start, end > start && value[end - 1] === "\n" ? end - 1 : end)).end;
  const lines = value.slice(from, to).split("\n");
  const filled = lines.filter((l) => l.trim());
  const remove = filled.length > 0 && filled.every((l) => CHECK_ITEM.test(l));
  let firstShift = 0;
  let total = 0;
  const changed = lines.map((line, i) => {
    let out = line;
    if (remove) {
      out = line.replace(CHECK_ITEM, (_, lead: string, marker: string) => (/^[-*]\s$/.test(marker) ? lead : lead + marker));
    } else if (line.trim() && !CHECK_ITEM.test(line)) {
      const m = /^(\s*)(?:([-*]|\d+\.)\s)?/.exec(line)!;
      out = `${m[1]}${m[2] ?? "-"} [ ] ${line.slice(m[0].length)}`;
    }
    const shift = out.length - line.length;
    if (i === 0) firstShift = shift;
    total += shift;
    return out;
  });
  const next = value.slice(0, from) + changed.join("\n") + value.slice(to);
  if (start === end) {
    const cursor = Math.max(from, start + firstShift);
    return { value: next, start: cursor, end: cursor };
  }
  return { value: next, start: from, end: to + total };
}

/** A checklist line as the writing view shows it: the box, then the text. */
export interface CheckLine {
  /** The line's index in the page. */
  line: number;
  /** Text before the box (indentation). */
  lead: string;
  /** The "- [ ] " characters the box is drawn over. */
  marker: string;
  done: boolean;
  rest: string;
}

/** Splits a page into lines, finding the checklist items outside code blocks. */
export function checkLines(value: string): (string | CheckLine)[] {
  let code = false;
  return value.split("\n").map((text, line) => {
    if (/^\s*```/.test(text)) {
      code = !code;
      return text;
    }
    const m = code ? null : /^(\s*)((?:[-*]|\d+\.)\s\[([ xX])\]\s?)/.exec(text);
    if (!m) return text;
    return { line, lead: m[1], marker: m[2], done: m[3] !== " ", rest: text.slice(m[0].length) };
  });
}

/**
 * Ctrl+B / the B key: puts `mark` around the selection, or takes it away when the
 * selection is already wrapped. Spaces at the ends of the selection stay outside,
 * so " 50% Eksam" becomes " **50% Eksam**".
 */
export function toggleWrap(value: string, start: number, end: number, mark: string): Edit {
  const n = mark.length;
  const inner = value.slice(start, end);
  // Markers just outside the selection, or the selection itself starting and ending with them.
  if (value.slice(start - n, start) === mark && value.slice(end, end + n) === mark && start >= n)
    return { value: value.slice(0, start - n) + inner + value.slice(end + n), start: start - n, end: end - n };
  if (inner.length >= 2 * n && inner.startsWith(mark) && inner.endsWith(mark))
    return { value: value.slice(0, start) + inner.slice(n, -n) + value.slice(end), start, end: end - 2 * n };
  const lead = inner.length - inner.trimStart().length;
  const trail = inner.trim() ? inner.length - inner.trimEnd().length : 0;
  const a = start + lead;
  const b = end - trail;
  const next = value.slice(0, a) + mark + value.slice(a, b) + mark + value.slice(b);
  return { value: next, start: a + n, end: b + n };
}

/** A run of text in the writing view: plain, a `**` marker, or bold text between markers. */
export interface BoldPart {
  text: string;
  kind: "plain" | "mark" | "bold";
}

/** Splits text into plain and **bold** runs, matching how reading renders bold. */
export function boldParts(text: string): BoldPart[] {
  const out: BoldPart[] = [];
  let at = 0;
  for (const m of text.matchAll(/\*\*([^*\n]+)\*\*/g)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), kind: "plain" });
    out.push({ text: "**", kind: "mark" }, { text: m[1], kind: "bold" }, { text: "**", kind: "mark" });
    at = m.index + m[0].length;
  }
  if (at < text.length || out.length === 0) out.push({ text: text.slice(at), kind: "plain" });
  return out;
}

/**
 * While writing, the `**` around bold text are shown as this invisible character,
 * which takes no width, so bold reads like ordinary text. One for one, so every
 * position in the shown text is the same position in the page.
 */
export const BOLD_MARK = "\u2063";

/** Where each **bold** run starts (its opening `**`) and ends (after its closing `**`). */
export function boldRuns(value: string): { start: number; end: number }[] {
  return [...value.matchAll(/\*\*([^*\n]+)\*\*/g)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

/** The page as shown while writing: bold markers made invisible. */
export function toShown(value: string): string {
  let out = "";
  let at = 0;
  for (const r of boldRuns(value)) {
    out += value.slice(at, r.start) + BOLD_MARK + BOLD_MARK + value.slice(r.start + 2, r.end - 2) + BOLD_MARK + BOLD_MARK;
    at = r.end;
  }
  return out + value.slice(at);
}

/** Back from the shown text to the page. */
export function fromShown(shown: string): string {
  return shown.replaceAll(BOLD_MARK, "*");
}

/**
 * Backspace (or Delete, `forward`) right beside invisible bold markers: steps over
 * them and deletes the letter behind, as if they weren't there. Deleting the last
 * bold letter takes the markers away too. Null when no markers are beside `pos`.
 */
export function deleteBesideMarks(value: string, pos: number, forward: boolean): Edit | null {
  for (const r of boldRuns(value)) {
    const inner = r.end - r.start - 4;
    const dropRun = (): Edit => ({ value: value.slice(0, r.start) + value.slice(r.end), start: r.start, end: r.start });
    /** Deletes the character ending (backward) or starting (forward) at `at`, keeping emoji whole. */
    const cut = (at: number, caret: number): Edit => {
      let from = at;
      let to = at + 1;
      if (!forward && at > 0 && /[\uDC00-\uDFFF]/.test(value[at]) && /[\uD800-\uDBFF]/.test(value[at - 1])) from--;
      if (forward && /[\uD800-\uDBFF]/.test(value[at]) && /[\uDC00-\uDFFF]/.test(value[at + 1] ?? "")) to++;
      const c = forward ? caret : caret - (to - from);
      return { value: value.slice(0, from) + value.slice(to), start: c, end: c };
    };
    if (!forward) {
      if (pos === r.end) return inner <= 1 ? dropRun() : cut(r.end - 3, pos);
      if (pos === r.start + 2) return r.start === 0 ? { value, start: pos, end: pos } : cut(r.start - 1, pos);
    } else {
      if (pos === r.start) return inner <= 1 ? dropRun() : cut(r.start + 2, pos);
      if (pos === r.end - 2) return r.end >= value.length ? { value, start: pos, end: pos } : cut(r.end, pos);
    }
  }
  return null;
}
