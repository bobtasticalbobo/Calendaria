import { describe, expect, it } from "vitest";
import { type Chapter, DEFAULT_CHAPTER_ID, DEFAULT_NOTEBOOK_ID, type Notebook } from "../src/db/notebooks";
import type { NoteReminder } from "../src/db/noteReminders";
import type { Note } from "../src/db/notes";
import { History, continueList, indentLines, toggleTaskAtCursor, toggleTaskLine } from "../src/notes/editing";
import {
  expandDateShortcut,
  expandShortcutBeforeCursor,
  findDateMentions,
  lineMentioning,
} from "../src/notes/mentions";
import {
  backlinks,
  buildTree,
  chapterColor,
  joinTitle,
  sortPages,
  splitTitle,
  findByTitle,
  pageTitle,
  pagesForDay,
  positionBetween,
  searchPages,
  taskCounts,
} from "../src/notes/pages";
import { Temporal } from "../src/time/temporal";

const date = Temporal.PlainDate.from;
const synced = {
  createdAt: "2026-10-22T00:00:00.000Z",
  updatedAt: "2026-10-22T00:00:00.000Z",
  deletedAt: null,
  task: false,
  doneAt: null,
  dueDay: null,
};

function page(id: string, body: string, extra: Partial<Note> = {}): Note {
  return {
    id,
    chapterId: DEFAULT_CHAPTER_ID,
    day: null,
    boardTime: null,
    body,
    color: "yellow",
    pinned: false,
    position: 0,
    tags: [],
    ...synced,
    ...extra,
  };
}

describe("date mentions", () => {
  it("finds day-first and ISO dates, with times", () => {
    const text = "Dentist 24/10/2026 at 14:30, call 1.11.2026 and 2026-12-05T08:15. Then 03-01-2027.";
    expect(findDateMentions(text).map((m) => [m.text, m.date.toString(), m.time?.toString() ?? null])).toEqual([
      ["24/10/2026 at 14:30", "2026-10-24", "14:30:00"],
      ["1.11.2026", "2026-11-01", null],
      ["2026-12-05T08:15", "2026-12-05", "08:15:00"],
      ["03-01-2027", "2027-01-03", null],
    ]);
  });

  it("leaves out impossible dates and other numbers", () => {
    expect(findDateMentions("31/02/2026, 1/2 cup, version 1.2.3, 12/13/2026, 123/10/2026")).toEqual([]);
  });

  it("ignores a time that doesn't exist", () => {
    const [m] = findDateMentions("24/10/2026 25:00");
    expect(m.text).toBe("24/10/2026");
    expect(m.time).toBeNull();
  });

  it("finds the line a reminder is about", () => {
    expect(lineMentioning("Trip\n- [ ] Pack 24/10/2026\n- Fly 26/10/2026", date("2026-10-24"))).toBe("Pack 24/10/2026");
    expect(lineMentioning("Trip", date("2026-10-24"))).toBeNull();
  });
});

describe("date shortcuts", () => {
  // A Thursday.
  const today = date("2026-10-22");
  const cases: [string, string | null][] = [
    ["today", "2026-10-22"],
    ["tomorrow", "2026-10-23"],
    ["tom", "2026-10-23"],
    ["yesterday", "2026-10-21"],
    ["fri", "2026-10-23"],
    ["thursday", "2026-10-29"],
    ["mon", "2026-10-26"],
    ["+3", "2026-10-25"],
    ["3d", "2026-10-25"],
    ["2w", "2026-11-05"],
    ["1m", "2026-11-22"],
    ["24/12", "2026-12-24"],
    ["1/3", "2027-03-01"],
    ["30/2", null],
    ["3", null],
    ["someone", null],
  ];
  it.each(cases)("@%s", (word, expected) => {
    expect(expandDateShortcut(word, today)?.toString() ?? null).toBe(expected);
  });

  it("expands the shortcut before a typed space", () => {
    const value = "Call mum @tomorrow ";
    expect(expandShortcutBeforeCursor(value, value.length, today)).toEqual({
      value: "Call mum 23/10/2026 ",
      cursor: "Call mum 23/10/2026 ".length,
    });
    expect(expandShortcutBeforeCursor("mail a@b.com ", 13, today)).toBeNull();
    expect(expandShortcutBeforeCursor("@nothing ", 9, today)).toBeNull();
  });
});

describe("editing", () => {
  it("continues lists and checklists on Enter", () => {
    const value = "- [x] milk";
    expect(continueList(value, value.length, value.length)).toEqual({
      value: "- [x] milk\n- [ ] ",
      start: 17,
      end: 17,
    });
    expect(continueList("  3. three", 10, 10)!.value).toBe("  3. three\n  4. ");
    expect(continueList("plain", 5, 5)).toBeNull();
  });

  it("ends a list on Enter in an empty item", () => {
    expect(continueList("- a\n- ", 6, 6)).toEqual({ value: "- a\n", start: 4, end: 4 });
  });

  it("ticks checklist items", () => {
    expect(toggleTaskLine("a\n- [ ] b", 1)).toBe("a\n- [x] b");
    expect(toggleTaskLine("- [x] b", 0)).toBe("- [ ] b");
    expect(toggleTaskAtCursor("buy milk", 3).value).toBe("- [ ] buy milk");
    expect(toggleTaskAtCursor("- buy milk", 3).value).toBe("- [ ] buy milk");
    expect(toggleTaskAtCursor("- [ ] buy milk", 3).value).toBe("- [x] buy milk");
  });

  it("indents and outdents the selected lines", () => {
    expect(indentLines("a\nb\nc", 0, 3, false)).toEqual({ value: "\ta\n\tb\nc", start: 1, end: 5 });
    expect(indentLines("\ta\n  b\n c", 0, 9, true).value).toBe("a\nb\nc");
    expect(indentLines("\t\ta", 2, 2, true)).toEqual({ value: "\ta", start: 1, end: 1 });
  });

  it("keeps the cursor on the same character when indenting", () => {
    expect(indentLines("- [ ] eggs", 10, 10, false)).toEqual({ value: "\t- [ ] eggs", start: 11, end: 11 });
    // A selection ending at the start of a line leaves that line alone.
    expect(indentLines("a\nb\nc", 0, 2, false).value).toBe("\ta\nb\nc");
  });
});

describe("page undo", () => {
  const at = (value: string, cursor = value.length) => ({ value, start: cursor, end: cursor });

  it("undoes a word typed in one go as one step, and redoes it", () => {
    const h = new History();
    let text = "";
    for (const [i, ch] of [..."hello"].entries()) {
      h.record(at(text), true, 1000 + i * 100);
      text += ch;
      h.typed(text.length);
    }
    expect(h.undo(at(text))).toEqual(at(""));
    expect(h.redo(at(""))).toEqual(at("hello"));
  });

  it("starts a new step after a pause, a space or a cursor jump", () => {
    const h = new History();
    h.record(at(""), true, 0);
    h.typed(1);
    h.record(at("a"), true, 5000); // pause
    h.typed(2);
    h.record(at("ab", 0), true, 5100); // cursor moved to the start
    expect(h.undo(at("xab", 1))).toEqual(at("ab", 0));
    expect(h.undo(at("ab", 0))).toEqual(at("a"));
    expect(h.undo(at("a"))).toEqual(at(""));
    expect(h.undo(at(""))).toBeNull();
  });

  it("keeps an editor change (Tab, a tick) as its own step and drops redo after a new change", () => {
    const h = new History();
    h.record(at("- [ ] eggs"));
    expect(h.undo(at("\t- [ ] eggs", 11))).toEqual(at("- [ ] eggs"));
    h.record(at("- [ ] eggs"));
    expect(h.redo(at("- [x] eggs"))).toBeNull();
  });
});

describe("pages", () => {
  it("titles a page by its first line without markdown", () => {
    expect(pageTitle({ body: "\n# Trip to **Oslo**\nmore" })).toBe("Trip to Oslo");
    expect(pageTitle({ body: "- [ ] [[Groceries]]" })).toBe("Groceries");
    expect(pageTitle({ body: "  " })).toBe("Untitled");
  });

  it("counts checklist items", () => {
    expect(taskCounts("- [x] a\n- [ ] b\n  * [X] c")).toEqual({ done: 2, total: 3 });
    expect(taskCounts("- a")).toBeNull();
  });

  it("follows [[links]] both ways, ignoring case", () => {
    const oslo = page("1", "Oslo\nhotel");
    const plan = page("2", "Plan\nSee [[oslo]] and [[Bergen]]");
    expect(findByTitle([oslo, plan], "OSLO")).toBe(oslo);
    expect(backlinks([oslo, plan], oslo)).toEqual([plan]);
    expect(backlinks([oslo, plan], plan)).toEqual([]);
  });

  it("searches every word, title matches first", () => {
    const a = page("a", "Shopping\nmilk and bread", { updatedAt: "2026-10-22T10:00:00.000Z" });
    const b = page("b", "Milk run\nfrom the shop", { updatedAt: "2026-10-21T10:00:00.000Z" });
    const c = page("c", "Other", { tags: ["t1"] });
    const tagName = (id: string) => (id === "t1" ? "urgent" : undefined);
    expect(searchPages([a, b, c], "milk", tagName).map((h) => h.page.id)).toEqual(["b", "a"]);
    expect(searchPages([a, b, c], "milk bread", tagName).map((h) => h.page.id)).toEqual(["a"]);
    expect(searchPages([a, b, c], "#urgent", tagName).map((h) => h.page.id)).toEqual(["c"]);
    expect(searchPages([a, b, c], "  ", tagName)).toEqual([]);
  });

  it("finds pages linked to, mentioning or reminding on a day", () => {
    const day = date("2026-10-24");
    const linked = page("1", "x", { day });
    const mentions = page("2", "Party 24/10/2026");
    const reminds = page("3", "y");
    const neither = page("4", "25/10/2026");
    const reminder = { noteId: "3", at: Temporal.PlainDateTime.from("2026-10-24T09:00") } as NoteReminder;
    expect(pagesForDay([linked, mentions, reminds, neither], [reminder], day).map((p) => p.id)).toEqual([
      "1",
      "2",
      "3",
    ]);
  });

  it("places pages between neighbours", () => {
    expect(positionBetween(1, 2)).toBe(1.5);
    expect(positionBetween(undefined, 2)).toBe(1);
    expect(positionBetween(3, undefined)).toBe(4);
    expect(positionBetween()).toBe(1);
  });

  it("builds the tree, keeping orphans visible", () => {
    const notebooks: Notebook[] = [
      { id: "nb2", name: "Work", color: "#7aa2f7", position: 2, ...synced },
      { id: DEFAULT_NOTEBOOK_ID, name: "Notebook", color: "#7aa2f7", position: 0, ...synced },
    ];
    const chapters: Chapter[] = [
      { id: DEFAULT_CHAPTER_ID, notebookId: DEFAULT_NOTEBOOK_ID, name: "Day notes", position: 0, ...synced },
      { id: "ch2", notebookId: "nb2", name: "Meetings", position: 1, ...synced },
      { id: "ch3", notebookId: "gone", name: "Lost", position: 2, ...synced },
    ];
    const pages = [
      page("p2", "second", { chapterId: "ch2", position: 2 }),
      page("p1", "first", { chapterId: "ch2", position: 1 }),
      page("p3", "orphan", { chapterId: "deleted" }),
    ];
    const tree = buildTree(notebooks, chapters, pages);
    expect(tree.map((n) => [n.notebook.id, n.chapters.map((c) => c.chapter.id)])).toEqual([
      [DEFAULT_NOTEBOOK_ID, [DEFAULT_CHAPTER_ID, "ch3"]],
      ["nb2", ["ch2"]],
    ]);
    expect(tree[1].chapters[0].pages.map((p) => p.id)).toEqual(["p1", "p2"]);
    expect(tree[0].chapters[0].pages.map((p) => p.id)).toEqual(["p3"]);
  });
});

describe("checkboxes in the text", () => {
  it("puts a box in front of every selected line, skipping blank ones", async () => {
    const { toggleCheckboxes } = await import("../src/notes/editing");
    const body = "11/11/2026\n\nShelf feedback\n\nTests with Susanne\n\nBusiness";
    const start = body.indexOf("Shelf");
    const edit = toggleCheckboxes(body, start, body.length);
    expect(edit.value).toBe("11/11/2026\n\n- [ ] Shelf feedback\n\n- [ ] Tests with Susanne\n\n- [ ] Business");
    expect(edit.value.slice(edit.start, edit.end)).toBe("- [ ] Shelf feedback\n\n- [ ] Tests with Susanne\n\n- [ ] Business");
    // Pressing it again takes them away.
    expect(toggleCheckboxes(edit.value, edit.start, edit.end).value).toBe(body);
  });

  it("works on the cursor's line and keeps list markers and indentation", async () => {
    const { toggleCheckboxes } = await import("../src/notes/editing");
    expect(toggleCheckboxes("a\n  b\nc", 4, 4)).toEqual({ value: "a\n  - [ ] b\nc", start: 10, end: 10 });
    expect(toggleCheckboxes("1. milk", 0, 0).value).toBe("1. [ ] milk");
    expect(toggleCheckboxes("1. [x] milk", 0, 0).value).toBe("1. milk");
    expect(toggleCheckboxes("- [x] milk", 0, 0).value).toBe("milk");
  });

  it("finds checklist lines outside code", async () => {
    const { checkLines } = await import("../src/notes/editing");
    const lines = checkLines("Title\n- [x] done\n  * [ ] todo\n```\n- [ ] code\n```");
    expect(lines[0]).toBe("Title");
    expect(lines[1]).toEqual({ line: 1, lead: "", marker: "- [x] ", done: true, rest: "done" });
    expect(lines[2]).toEqual({ line: 2, lead: "  ", marker: "* [ ] ", done: false, rest: "todo" });
    expect(lines[4]).toBe("- [ ] code");
  });
});

describe("title field", () => {
  it("splits the first line off as the title and gives the same page back", () => {
    for (const body of ["", "Title", "Title\n\nText", "Title\nText", "\n\nText", "T\n\n\nText\n", "T\n\n"]) {
      const { title, text } = splitTitle(body);
      expect(title.includes("\n")).toBe(false);
      const again = joinTitle(title, text);
      expect(splitTitle(again)).toEqual({ title, text });
    }
    expect(splitTitle("Eksam\n\nfirst line\nsecond")).toEqual({ title: "Eksam", text: "first line\nsecond" });
    expect(joinTitle("Eksam", "")).toBe("Eksam");
    expect(joinTitle("Eksam", "x")).toBe("Eksam\n\nx");
    expect(splitTitle("Title\n\n")).toEqual({ title: "Title", text: "" });
  });

  it("gives each chapter a steady colour", () => {
    expect(chapterColor("abc")).toBe(chapterColor("abc"));
    expect(chapterColor("abc")).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("orders pages by title, last edit or creation", () => {
    const mk = (body: string, createdAt: string, updatedAt: string) => ({ body, createdAt, updatedAt }) as Note;
    const a = mk("b page", "2026-01-01T00:00:00Z", "2026-03-01T00:00:00Z");
    const b = mk("A page", "2026-02-01T00:00:00Z", "2026-02-01T00:00:00Z");
    const c = mk("page 10", "2026-01-15T00:00:00Z", "2026-01-15T00:00:00Z");
    const d = mk("page 9", "2026-01-10T00:00:00Z", "2026-01-10T00:00:00Z");
    expect(sortPages([a, b, c, d], "manual")).toEqual([a, b, c, d]);
    expect(sortPages([a, b, c, d], "title")).toEqual([b, a, d, c]);
    expect(sortPages([a, b, c, d], "edited")).toEqual([a, b, c, d]);
    expect(sortPages([a, b, c, d], "created")).toEqual([b, c, d, a]);
  });
});
