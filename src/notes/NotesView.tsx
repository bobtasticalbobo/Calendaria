import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CALENDAR_CHAPTER_ID,
  CALENDAR_NOTEBOOK_ID,
  type Chapter,
  DEFAULT_CHAPTER_ID,
  DEFAULT_NOTEBOOK_ID,
  type Notebook,
  type NotebookRepository,
} from "../db/notebooks";
import type { NoteReminder, NoteReminderRepository } from "../db/noteReminders";
import type { Note, NoteInput, NoteRepository } from "../db/notes";
import type { Tag } from "../db/tags";
import type { TaskFields, TaskPatch, TaskRepository, TaskTable } from "../db/tasks";
import { Temporal } from "../time/temporal";
import { ContextMenu, type MenuItem } from "../ui/ContextMenu";
import { ColorDots, Popover } from "../ui/TagPicker";
import { formatDate, formatTime, formatWeekday } from "../ui/dates";
import { DateInput } from "../ui/fields";
import { BellIcon, ChevronIcon, NotebookIcon, PinIcon, PlusIcon, SortIcon } from "../ui/icons";
import { click } from "../ui/clicks";
import { type EditorMode, PageEditor } from "./PageEditor";
import { Rolodex } from "./Rolodex";
import { StatsView } from "./StatsView";
import {
  type PageSort,
  buildTree,
  chapterColor,
  chapterOf,
  findByTitle,
  pageExcerpt,
  pageTitle,
  pagesForDay,
  positionBetween,
  searchPages,
  sortPages,
  tagLookup,
} from "./pages";
import { daysLeft, describeDue, isVisible } from "./tasks";

export interface NotesRepos {
  notes: NoteRepository;
  notebooks: NotebookRepository;
  reminders: NoteReminderRepository;
  tasks: TaskRepository;
}

/** Where the notes view should go when opened from the calendar. */
export interface NotesFocus {
  pageId?: string;
  day?: Temporal.PlainDate;
}

interface Props {
  repos: NotesRepos;
  tags: Tag[];
  zone: string;
  /** Bumped when data changed elsewhere, such as by sync. */
  version: number;
  focus: NotesFocus | null;
  onCreateTag: (name: string, color: string) => Promise<Tag>;
  /** Called after every change made here, so sync sends it. */
  onEdited: () => void;
  onError: (e: unknown) => void;
  onShowDay: (day: Temporal.PlainDate) => void;
  sidebarTop: ReactNode;
  sidebarFooter: ReactNode;
}

type View = { kind: "page" } | { kind: "trash" } | { kind: "stats" } | { kind: "day"; day: Temporal.PlainDate };

const PAGE_DRAG = "application/x-calendaria-page";
/** The left pane's "Pinned" entry, picked like a chapter. */
const PINNED = "pinned";

const SORTS: { sort: PageSort; label: string }[] = [
  { sort: "manual", label: "Your order" },
  { sort: "title", label: "Title A–Z" },
  { sort: "edited", label: "Last edited" },
  { sort: "created", label: "Newest first" },
];
const CHAPTER_DRAG = "application/x-calendaria-chapter";

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Only a convenience; nothing is lost.
  }
}

/**
 * Three panes: notebooks with their chapters on the left, the picked
 * chapter's pages in the middle, the open page on the right. On a phone the
 * notebooks are in the drawer and the page list and the page take turns.
 */
export function NotesView(props: Props) {
  const { repos, tags, zone, onEdited, onError } = props;
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [chapters, setChapters] = useState<Chapter[]>([]);
  const [pages, setPages] = useState<Note[]>([]);
  const [reminders, setReminders] = useState<NoteReminder[]>([]);
  const [trash, setTrash] = useState<Note[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<string | null>(() => readStored("notes.open", null));
  const [view, setView] = useState<View>({ kind: "page" });
  const [query, setQuery] = useState("");
  /** The notebook at the front of the rolodex. */
  const [front, setFront] = useState<string | null>(() => readStored("notes.front", null));
  const dragFlip = useRef(0);
  const [mode, setModeState] = useState<EditorMode>(() => readStored("notes.mode", "edit"));
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [reloads, setReloads] = useState(0);
  const [showDone, setShowDone] = useState<boolean>(() => readStored("notes.showDone", false));
  const [recolor, setRecolor] = useState<{ id: string; x: number; y: number; color: string } | null>(null);
  const [deadline, setDeadline] = useState<{
    table: TaskTable;
    id: string;
    x: number;
    y: number;
    value: Temporal.PlainDate | null;
  } | null>(null);
  const [chapterSel, setChapterSel] = useState<string>(() => readStored("notes.chapter", DEFAULT_CHAPTER_ID));
  const [sort, setSortState] = useState<PageSort>(() => readStored("notes.sort", "manual"));
  /** On a phone: the open page shows, rather than the page list. */
  const [phonePage, setPhonePage] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const closeMenu = useCallback(() => setMenu(null), []);

  const fail = useCallback((e: unknown) => onError(e), [onError]);
  const reload = () => setReloads((n) => n + 1);
  const changed = () => {
    onEdited();
    reload();
  };

  useEffect(() => {
    Promise.all([
      repos.notebooks.listNotebooks(),
      repos.notebooks.listChapters(),
      repos.notes.list(),
      repos.reminders.list(),
      repos.notes.listTrash(),
    ])
      .then(([nbs, chs, ps, rs, tr]) => {
        setNotebooks(nbs);
        setChapters(chs);
        setPages(ps);
        setReminders(rs);
        setTrash(tr.filter((p) => p.body.trim()));
        setLoaded(true);
      })
      .catch(fail);
  }, [repos, props.version, reloads, fail]);

  useEffect(() => {
    if (!props.focus) return;
    setQuery("");
    if (props.focus.pageId) {
      setSelected(props.focus.pageId);
      setView({ kind: "page" });
      setPhonePage(true);
    } else if (props.focus.day) {
      setView({ kind: "day", day: props.focus.day });
      setPhonePage(true);
    }
  }, [props.focus]);

  useEffect(() => store("notes.open", selected), [selected]);
  useEffect(() => store("notes.front", front), [front]);
  useEffect(() => store("notes.chapter", chapterSel), [chapterSel]);

  const setMode = (m: EditorMode) => {
    setModeState(m);
    store("notes.mode", m);
  };

  const now = Temporal.Now.instant();
  const visible = (item: TaskFields) => isVisible(item, showDone, now);
  const fullTree = useMemo(() => buildTree(notebooks, chapters, pages), [notebooks, chapters, pages]);
  // Tasks ticked over a week ago drop out, with everything under them, unless completed tasks are shown.
  const tree = fullTree
    .filter((n) => visible(n.notebook))
    .map((n) => ({
      ...n,
      chapters: n.chapters.filter((c) => visible(c.chapter)).map((c) => ({ ...c, pages: c.pages.filter(visible) })),
    }));
  const allItems: TaskFields[] = [...notebooks, ...chapters, ...pages];
  const hasTasks = allItems.some((t) => t.task);
  const hiddenDone = allItems.filter((t) => !isVisible(t, false, now)).length;
  const today = Temporal.Now.plainDateISO(zone);
  const tag = useMemo(() => tagLookup(tags), [tags]);
  const page = pages.find((p) => p.id === selected) ?? null;
  const pinned = pages.filter((p) => p.pinned && visible(p));
  const hits = useMemo(() => searchPages(pages, query, (id) => tag(id)?.name), [pages, query, tag]);
  const reminded = useMemo(() => new Set(reminders.map((r) => r.noteId)), [reminders]);

  const allChapters = tree.flatMap((n) => n.chapters);
  const selChapter = allChapters.find((c) => c.chapter.id === chapterSel);
  const frontNotebook =
    tree.find((t) => t.notebook.id === front) ??
    tree.find((t) => t.chapters.some((c) => c.chapter.id === chapterSel)) ??
    tree[0];
  const listPages = sortPages(chapterSel === PINNED ? pinned : (selChapter?.pages ?? []), sort);
  const listName = query.trim() ? "Search" : chapterSel === PINNED ? "Pinned" : (selChapter?.chapter.name ?? "Pages");

  // The open page's chapter is the one picked on the left, so the page list shows its neighbours.
  useEffect(() => {
    if (!loaded) return;
    if (page) {
      const lastPages = readStored<Record<string, string>>("notes.lastPage", {});
      const ch = chapterOf(page, chapters);
      store("notes.lastPage", { ...lastPages, [ch]: page.id });
      if (query.trim() || chapterSel === PINNED) return;
      setChapterSel(ch);
      const nb = chapters.find((c) => c.id === ch)?.notebookId;
      if (nb) setFront(nb);
    } else if (chapterSel !== PINNED && !chapters.some((c) => c.id === chapterSel) && chapters[0]) {
      setChapterSel(chapters[0].id);
    }
    // Only when another page opens, not on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, loaded, page?.chapterId]);

  const setSort = (next: PageSort) => {
    setSortState(next);
    store("notes.sort", next);
  };

  // Each notebook remembers the chapter last picked in it, for when the rolodex flips back to it.
  useEffect(() => {
    const nb = chapters.find((c) => c.id === chapterSel)?.notebookId;
    if (!nb) return;
    store("notes.nbChapter", { ...readStored<Record<string, string>>("notes.nbChapter", {}), [nb]: chapterSel });
  }, [chapterSel, chapters]);

  /** The rolodex brought a notebook to the front: show its chapter's pages. */
  function flipTo(notebookId: string) {
    setFront(notebookId);
    const chs = tree.find((t) => t.notebook.id === notebookId)?.chapters ?? [];
    const last = readStored<Record<string, string>>("notes.nbChapter", {})[notebookId];
    const ch = chs.find((c) => c.chapter.id === last) ?? chs[0];
    if (ch && chapterSel !== PINNED) pickChapter(ch.chapter.id);
  }

  /** Picks a chapter on the left and opens the page last open there, or its first. */
  function pickChapter(id: string) {
    setChapterSel(id);
    setQuery("");
    const list = sortPages(
      id === PINNED ? pinned : (allChapters.find((c) => c.chapter.id === id)?.pages ?? []),
      sort,
    );
    const last = readStored<Record<string, string>>("notes.lastPage", {})[id];
    const target = list.find((p) => p.id === last) ?? list[0];
    if (!(page && list.some((p) => p.id === page.id))) open(target?.id ?? null);
    else setView({ kind: "page" });
    // A phone shows the list first; the page is one tap away.
    setPhonePage(false);
  }

  const pathOf = (p: Note) => {
    const chapter = chapters.find((c) => c.id === chapterOf(p, chapters));
    const notebook = notebooks.find((n) => n.id === chapter?.notebookId) ?? notebooks[0];
    return [notebook?.name, chapter?.name].filter(Boolean).join(" › ");
  };

  /** The chapter new pages go in: the picked one, else the open page's, else the day notes chapter. */
  const currentChapter = () =>
    chapters.some((c) => c.id === chapterSel) ? chapterSel : page ? chapterOf(page, chapters) : DEFAULT_CHAPTER_ID;

  async function newPage(chapterId = currentChapter(), body = "") {
    const created = await repos.notes.create({ chapterId, body });
    setPages((current) => [...current, created]);
    setSelected(created.id);
    setView({ kind: "page" });
    setQuery("");
    setMode("edit");
    setPhonePage(true);
    if (chapterSel !== PINNED) setChapterSel(chapterId);
    const nb = chapters.find((c) => c.id === chapterId)?.notebookId;
    if (nb) setFront(nb);
    onEdited();
  }

  async function changePage(id: string, patch: NoteInput) {
    const updated = await repos.notes.update(id, patch);
    setPages((current) => current.map((p) => (p.id === id ? updated : p)));
    onEdited();
  }

  async function trashPage(id: string) {
    await repos.notes.remove(id);
    if (selected === id) setSelected(null);
    changed();
  }

  /** Leaving a page that was never written in throws it away. */
  function open(id: string | null) {
    if (page && page.id !== id && !page.body.trim() && !page.day && !reminded.has(page.id)) {
      repos.notes.remove(page.id).then(changed, fail);
    }
    setSelected(id);
    setView({ kind: "page" });
    setPhonePage(id !== null);
  }

  function showView(next: View) {
    setView(next);
    setPhonePage(true);
  }

  function openLink(title: string) {
    const target = findByTitle(pages, title);
    if (target) open(target.id);
    else newPage(currentChapter(), `${title}\n\n`).catch(fail);
  }

  async function addReminder(noteId: string, at: Temporal.PlainDateTime) {
    const r = await repos.reminders.create(noteId, at, zone);
    setReminders((current) => [...current, r]);
    onEdited();
  }

  async function moveReminder(id: string, at: Temporal.PlainDateTime) {
    const r = await repos.reminders.move(id, at);
    setReminders((current) => current.map((x) => (x.id === id ? r : x)));
    onEdited();
  }

  async function removeReminder(id: string) {
    await repos.reminders.remove(id);
    setReminders((current) => current.filter((x) => x.id !== id));
    onEdited();
  }

  async function newNotebook() {
    const { notebook } = await repos.notebooks.createNotebook("New notebook");
    setFront(notebook.id);
    setRenaming(notebook.id);
    changed();
  }

  async function newChapter(notebookId: string) {
    const chapter = await repos.notebooks.createChapter(notebookId, "New chapter");
    setFront(notebookId);
    setRenaming(chapter.id);
    changed();
  }

  function rename(id: string, kind: "notebook" | "chapter", name: string) {
    setRenaming(null);
    if (!name.trim()) return;
    const done =
      kind === "notebook" ? repos.notebooks.updateNotebook(id, { name }) : repos.notebooks.updateChapter(id, { name });
    done.then(changed, fail);
  }

  function confirmDelete(what: string, count: number, action: () => Promise<void>) {
    const pagesNote = count ? ` Its ${count} page${count === 1 ? "" : "s"} go to the trash.` : "";
    if (window.confirm(`Delete ${what}?${pagesNote}`)) action().then(changed, fail);
  }

  /** Drops a page before `beforeId` in `chapterId`, or at the end. */
  function dropPage(pageId: string, chapterId: string, beforeId?: string) {
    const siblings =
      tree
        .flatMap((n) => n.chapters)
        .find((c) => c.chapter.id === chapterId)
        ?.pages.filter((p) => p.id !== pageId) ?? [];
    const at = beforeId ? siblings.findIndex((p) => p.id === beforeId) : siblings.length;
    const position = positionBetween(siblings[at - 1]?.position, at >= 0 ? siblings[at]?.position : undefined);
    changePage(pageId, { chapterId, position }).catch(fail);
  }

  function dropChapter(chapterId: string, notebookId: string, beforeId?: string) {
    const siblings =
      tree
        .find((n) => n.notebook.id === notebookId)
        ?.chapters.map((c) => c.chapter)
        .filter((c) => c.id !== chapterId) ?? [];
    const at = beforeId ? siblings.findIndex((c) => c.id === beforeId) : siblings.length;
    const position = positionBetween(siblings[at - 1]?.position, siblings[at]?.position);
    repos.notebooks.updateChapter(chapterId, { notebookId, position }).then(changed, fail);
  }

  const dropProps = (accept: string[], onDrop: (type: string, id: string) => void) => ({
    onDragOver(e: React.DragEvent<HTMLElement>) {
      if (!accept.some((t) => e.dataTransfer.types.includes(t))) return;
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.classList.add("drop-target");
    },
    onDragLeave(e: React.DragEvent<HTMLElement>) {
      e.currentTarget.classList.remove("drop-target");
    },
    onDrop(e: React.DragEvent<HTMLElement>) {
      e.currentTarget.classList.remove("drop-target");
      for (const type of accept) {
        const id = e.dataTransfer.getData(type);
        if (id) {
          e.preventDefault();
          e.stopPropagation();
          onDrop(type, id);
          return;
        }
      }
    },
  });

  // Ctrl+N new page, Ctrl+K search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key === "k" || e.key === "f") {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      } else if (e.key === "n") {
        e.preventDefault();
        newPage().catch(fail);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  function setTask(table: TaskTable, id: string, patch: TaskPatch) {
    repos.tasks.set(table, id, patch).then(changed, fail);
  }

  /** Right-click items that make something a task, tick it, or give it a deadline. */
  const taskMenu = (table: TaskTable, item: TaskFields & { id: string }, x: number, y: number): MenuItem[] => {
    const important = {
      label: item.dueDay ? "Change deadline…" : "Make important…",
      onSelect: () => setDeadline({ table, id: item.id, x, y, value: item.dueDay }),
    };
    if (!item.task)
      return [{ label: "Make a task", onSelect: () => setTask(table, item.id, { task: true }) }, important];
    return [
      {
        label: item.doneAt ? "Mark not done" : "Mark done",
        onSelect: () => setTask(table, item.id, { done: !item.doneAt }),
      },
      important,
      ...(item.dueDay ? [{ label: "Remove deadline", onSelect: () => setTask(table, item.id, { dueDay: null }) }] : []),
      { label: "Not a task", onSelect: () => setTask(table, item.id, { task: false }) },
    ];
  };

  const taskBox = (table: TaskTable, item: TaskFields & { id: string }) =>
    item.task && (
      <input
        type="checkbox"
        className="tree-check"
        checked={!!item.doneAt}
        aria-label="Done"
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onChange={() => setTask(table, item.id, { done: !item.doneAt })}
      />
    );

  const dueBadge = (item: TaskFields) =>
    item.dueDay &&
    !item.doneAt && (
      <span
        className={
          daysLeft(item.dueDay, today) < 0
            ? "tree-due late"
            : daysLeft(item.dueDay, today) === 0
              ? "tree-due today"
              : "tree-due"
        }
        title={`Important: ${describeDue(item.dueDay, today)}`}
      >
        {formatDate(item.dueDay, item.dueDay.year !== today.year)}
      </span>
    );

  const doneClass = (item: TaskFields) => (item.doneAt ? " done" : "");


  const pageRow = (p: Note) => {
    const reorder = sort === "manual" && !query.trim() && chapterSel !== PINNED && !!selChapter;
    return (
      <div
        role="button"
        tabIndex={0}
        key={p.id}
        className={(p.id === selected && view.kind === "page" ? "page-row active" : "page-row") + doneClass(p)}
        onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && open(p.id)}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(PAGE_DRAG, p.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        {...(reorder ? dropProps([PAGE_DRAG], (_, id) => id !== p.id && dropPage(id, chapterSel, p.id)) : {})}
        onClick={() => open(p.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenu({
            x: e.clientX,
            y: e.clientY,
            items: [
              ...taskMenu("notes", p, e.clientX, e.clientY),
              {
                label: p.pinned ? "Unpin" : "Pin",
                onSelect: () => changePage(p.id, { pinned: !p.pinned }).catch(fail),
              },
              ...(p.day ? [{ label: "Show in calendar", onSelect: () => props.onShowDay(p.day!) }] : []),
              { label: "Move to trash", onSelect: () => trashPage(p.id).catch(fail) },
            ],
          });
        }}
        title={pageTitle(p)}
      >
        {taskBox("notes", p)}
        <span className="tree-title">{pageTitle(p)}</span>
        {dueBadge(p)}
        {reminded.has(p.id) && <BellIcon />}
        {p.pinned && chapterSel !== PINNED && <PinIcon filled />}
      </div>
    );
  };

  const nameInput = (id: string, kind: "notebook" | "chapter", name: string) => (
    <input
      className="tree-rename"
      autoFocus
      defaultValue={name}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => rename(id, kind, e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setRenaming(null);
      }}
      onClick={(e) => e.stopPropagation()}
    />
  );

  const dayPages = view.kind === "day" ? pagesForDay(pages, reminders, view.day) : [];
  const chapterActive = (id: string) => chapterSel === id && !query.trim();

  const notebookMenu = (e: React.MouseEvent, notebook: Notebook, chs: { chapter: Chapter; pages: Note[] }[]) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        ...taskMenu("notebooks", notebook, e.clientX, e.clientY),
        { label: "New chapter", onSelect: () => newChapter(notebook.id).catch(fail) },
        { label: "Rename", onSelect: () => setRenaming(notebook.id) },
        {
          label: "Colour…",
          onSelect: () => setRecolor({ id: notebook.id, x: e.clientX, y: e.clientY, color: notebook.color }),
        },
        ...(notebook.id === DEFAULT_NOTEBOOK_ID || notebook.id === CALENDAR_NOTEBOOK_ID
          ? []
          : [
              {
                label: "Delete notebook",
                onSelect: () =>
                  confirmDelete(
                    `the notebook "${notebook.name}"`,
                    chs.reduce((n, c) => n + c.pages.length, 0),
                    () => repos.notebooks.removeNotebook(notebook.id),
                  ),
              },
            ]),
      ],
    });
  };

  const chapterRow = (notebookId: string, chapter: Chapter, pageCount: number) => (
    <div
      key={chapter.id}
      role="button"
      tabIndex={0}
      title={chapter.name}
      className={"tree-row chapter-row" + (chapterActive(chapter.id) ? " active" : "") + doneClass(chapter)}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(CHAPTER_DRAG, chapter.id);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => {
        if (!chapterActive(chapter.id)) click("key");
        pickChapter(chapter.id);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && pickChapter(chapter.id)}
      onDoubleClick={() => setRenaming(chapter.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            ...taskMenu("chapters", chapter, e.clientX, e.clientY),
            { label: "New page", onSelect: () => newPage(chapter.id).catch(fail) },
            { label: "Rename", onSelect: () => setRenaming(chapter.id) },
            ...(chapter.id === DEFAULT_CHAPTER_ID || chapter.id === CALENDAR_CHAPTER_ID
              ? []
              : [
                  {
                    label: "Delete chapter",
                    onSelect: () =>
                      confirmDelete(`the chapter "${chapter.name}"`, pageCount, () =>
                        repos.notebooks.removeChapter(chapter.id),
                      ),
                  },
                ]),
          ],
        });
      }}
      {...dropProps([PAGE_DRAG, CHAPTER_DRAG], (type, id) =>
        type === PAGE_DRAG ? dropPage(id, chapter.id) : id !== chapter.id && dropChapter(id, notebookId, chapter.id),
      )}
    >
      <span className="chapter-tab" style={{ background: chapterColor(chapter.id) }} />
      {taskBox("chapters", chapter)}
      {renaming === chapter.id ? (
        nameInput(chapter.id, "chapter", chapter.name)
      ) : (
        <span className="tree-title">{chapter.name}</span>
      )}
      {dueBadge(chapter)}
      <span className="tree-count">{pageCount || ""}</span>
    </div>
  );

  return (
    <>
      <aside className="sidebar notes-sidebar">
        {props.sidebarTop}

        <div className="tree">
          {pinned.length > 0 && (
            <div
              role="button"
              tabIndex={0}
              className={chapterActive(PINNED) ? "tree-row chapter-row pinned-row active" : "tree-row chapter-row pinned-row"}
              onClick={() => pickChapter(PINNED)}
              onKeyDown={(e) => e.key === "Enter" && pickChapter(PINNED)}
            >
              <PinIcon filled />
              <span className="tree-title">Pinned</span>
              <span className="tree-count">{pinned.length}</span>
            </div>
          )}
          {tree.length > 0 && (
            <Rolodex
              cards={tree.map(({ notebook }) => ({ id: notebook.id, name: notebook.name, color: notebook.color }))}
              frontId={frontNotebook?.notebook.id ?? null}
              onFront={flipTo}
              tabProps={(card) => {
                const entry = tree.find((t) => t.notebook.id === card.id);
                return {
                  onContextMenu: (e) => entry && notebookMenu(e, entry.notebook, entry.chapters),
                  ...dropProps([CHAPTER_DRAG], (_, id) => dropChapter(id, card.id)),
                  // Hold a dragged page or chapter over a tab to flip to that notebook.
                  onDragEnter: (e) => {
                    if (![PAGE_DRAG, CHAPTER_DRAG].some((t) => e.dataTransfer.types.includes(t))) return;
                    window.clearTimeout(dragFlip.current);
                    dragFlip.current = window.setTimeout(() => setFront(card.id), 450);
                  },
                };
              }}
              face={(card) => {
                const entry = tree.find((t) => t.notebook.id === card.id);
                if (!entry) return null;
                const { notebook, chapters: chs } = entry;
                return (
                  <>
                    <div
                      className={"rolo-head" + doneClass(notebook)}
                      onDoubleClick={() => setRenaming(notebook.id)}
                      onContextMenu={(e) => notebookMenu(e, notebook, chs)}
                    >
                      <NotebookIcon color={notebook.color} />
                      {taskBox("notebooks", notebook)}
                      {renaming === notebook.id ? (
                        nameInput(notebook.id, "notebook", notebook.name)
                      ) : (
                        <span className="tree-title">{notebook.name}</span>
                      )}
                      {dueBadge(notebook)}
                      <button
                        type="button"
                        className="tree-add"
                        title="New chapter"
                        aria-label="New chapter"
                        onClick={(e) => {
                          e.stopPropagation();
                          newChapter(notebook.id).catch(fail);
                        }}
                      >
                        <PlusIcon />
                      </button>
                    </div>
                    <div className="rolo-chapters">
                      {chs.map(({ chapter, pages: chPages }) => chapterRow(notebook.id, chapter, chPages.length))}
                      {chs.length === 0 && <p className="rolo-empty">No chapters yet.</p>}
                    </div>
                  </>
                );
              }}
            />
          )}
          <div className="tree-foot">
            {hasTasks && (
              <label className="show-done" title="Tasks ticked more than a week ago are hidden unless this is on">
                <input
                  type="checkbox"
                  checked={showDone}
                  onChange={(e) => {
                    setShowDone(e.target.checked);
                    store("notes.showDone", e.target.checked);
                  }}
                />
                Completed tasks{hiddenDone > 0 && !showDone ? ` (${hiddenDone} hidden)` : ""}
              </label>
            )}
            <button type="button" className="link tree-new" onClick={() => newNotebook().catch(fail)}>
              + New notebook
            </button>
            <button
              type="button"
              className={view.kind === "trash" ? "link tree-new active" : "link tree-new"}
              onClick={() => showView({ kind: "trash" })}
            >
              Trash{trash.length ? ` (${trash.length})` : ""}
            </button>
            <button
              type="button"
              className={view.kind === "stats" ? "link tree-new active" : "link tree-new"}
              onClick={() => showView({ kind: "stats" })}
            >
              Statistics
            </button>
          </div>
        </div>
        {props.sidebarFooter}
      </aside>

      <section className={phonePage ? "notes-pages phone-hidden" : "notes-pages"} aria-label="Pages">
        <div className="pages-head">
          <input
            ref={search}
            className="notes-search"
            type="search"
            placeholder="Search notes"
            title="Search notes (Ctrl+K)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
              if (e.key === "Enter" && hits[0]) open(hits[0].page.id);
            }}
          />
          <div className="pages-actions">
            <button
              type="button"
              className="add-page new-page"
              title="New page (Ctrl+N)"
              onClick={() => newPage().catch(fail)}
            >
              <PlusIcon /> Add page
            </button>
            <span className="spacer" />
            <button
              type="button"
              className={sort === "manual" ? "quiet sort-pages" : "quiet sort-pages on"}
              title={`Order: ${SORTS.find((x) => x.sort === sort)?.label}`}
              aria-label="Order pages"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({
                  x: r.right - 170,
                  y: r.bottom + 4,
                  items: SORTS.map((x) => ({
                    label: x.label,
                    hint: x.sort === sort ? "●" : undefined,
                    onSelect: () => setSort(x.sort),
                  })),
                });
              }}
            >
              <SortIcon />
            </button>
          </div>
          <h2 className="pages-name">{listName}</h2>
        </div>
        <div
          className="page-list"
          {...(selChapter && !query.trim() ? dropProps([PAGE_DRAG], (_, id) => dropPage(id, chapterSel)) : {})}
        >
          {query.trim() ? (
            <>
              {hits.length === 0 && <p className="muted">Nothing found.</p>}
              {hits.map(({ page: p, snippet }) => (
                <button
                  type="button"
                  key={p.id}
                  className={p.id === selected ? "search-hit active" : "search-hit"}
                  onClick={() => open(p.id)}
                >
                  <span className="tree-title">{pageTitle(p)}</span>
                  <span className="hit-path">{pathOf(p)}</span>
                  {snippet && <span className="hit-snippet">{snippet}</span>}
                </button>
              ))}
            </>
          ) : (
            <>
              {listPages.map((p) => pageRow(p))}
              {loaded && listPages.length === 0 && (
                <p className="muted pages-empty">{selChapter ? "No pages yet." : "Pick a chapter on the left."}</p>
              )}
            </>
          )}
        </div>
      </section>

      <main className={phonePage ? "content notes-main" : "content notes-main phone-hidden"}>
        <div className="phone-back">
          <button type="button" onClick={() => setPhonePage(false)}>
            <span className="back-arrow">
              <ChevronIcon open={false} />
            </span>
            {listName}
          </button>
        </div>
        {view.kind === "stats" ? (
          <StatsView
            tasks={repos.tasks}
            notebooks={notebooks}
            chapters={chapters}
            pages={pages}
            zone={zone}
            version={props.version + reloads}
            onOpen={(table, id) => {
              if (table === "notes") open(id);
              else {
                if (table === "chapters") pickChapter(id);
                else setFront(id);
                setView({ kind: "page" });
              }
            }}
          />
        ) : view.kind === "trash" ? (
          <div className="notes-list">
            <h2>Trash</h2>
            <p className="muted">Deleted pages stay here for 30 days.</p>
            {trash.map((p) => (
              <div key={p.id} className="list-row">
                <div>
                  <strong>{pageTitle(p)}</strong>
                  <span className="hit-snippet">{pageExcerpt(p)}</span>
                </div>
                <span className="spacer" />
                <button
                  type="button"
                  className="link accent"
                  onClick={() =>
                    repos.notes
                      .restore(p.id, chapters.some((c) => c.id === p.chapterId) ? undefined : DEFAULT_CHAPTER_ID)
                      .then((restored) => {
                        changed();
                        open(restored.id);
                      }, fail)
                  }
                >
                  Restore
                </button>
              </div>
            ))}
          </div>
        ) : view.kind === "day" ? (
          <div className="notes-list">
            <h2>
              {formatWeekday(view.day, "long")} {formatDate(view.day)}
            </h2>
            <p className="muted">Pages linked to this day, mentioning it, or reminding you on it.</p>
            {dayPages.map((p) => (
              <button type="button" key={p.id} className="list-row" onClick={() => open(p.id)}>
                <div>
                  <strong>{pageTitle(p)}</strong>
                  <span className="hit-snippet">
                    {pathOf(p)}
                    {reminders
                      .filter((r) => r.noteId === p.id && r.at.toPlainDate().equals(view.day))
                      .map((r) => ` · reminder ${formatTime(r.at.toPlainTime())}`)}
                  </span>
                </div>
              </button>
            ))}
            <div className="row">
              <button
                type="button"
                className="link accent"
                onClick={() =>
                  repos.notes.create({ day: view.day, body: `${formatDate(view.day)}\n\n` }).then((p) => {
                    changed();
                    setSelected(p.id);
                    setView({ kind: "page" });
                    setMode("edit");
                  }, fail)
                }
              >
                + New page for this day
              </button>
              <button type="button" className="link" onClick={() => props.onShowDay(view.day)}>
                Show in the calendar
              </button>
            </div>
          </div>
        ) : page ? (
          <PageEditor
            key={page.id}
            page={page}
            path={pathOf(page)}
            pages={pages}
            reminders={reminders.filter((r) => r.noteId === page.id)}
            tags={tags}
            zone={zone}
            mode={mode}
            onMode={setMode}
            onCreateTag={props.onCreateTag}
            onChange={(patch) => changePage(page.id, patch).catch(fail)}
            onAddReminder={(at) => addReminder(page.id, at).catch(fail)}
            onMoveReminder={(id, at) => moveReminder(id, at).catch(fail)}
            onRemoveReminder={(id) => removeReminder(id).catch(fail)}
            onOpenPage={open}
            onOpenLink={openLink}
            onShowDay={props.onShowDay}
            onDelete={() => trashPage(page.id).catch(fail)}
          />
        ) : (
          loaded && (
            <div className="notes-empty">
              <p>{listPages.length ? "Pick a page, or start a new one." : "Nothing here yet."}</p>
              <button type="button" className="primary" onClick={() => newPage().catch(fail)}>
                New page
              </button>
              <p className="muted">Ctrl+N new page · Ctrl+K search</p>
            </div>
          )
        )}
      </main>

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={closeMenu} />}

      {recolor && (
        <Popover x={recolor.x} y={recolor.y} onClose={() => setRecolor(null)}>
          <div className="recolor">
            <strong>Colour</strong>
            <ColorDots
              value={recolor.color}
              onChange={(color) => {
                setRecolor(null);
                repos.notebooks.updateNotebook(recolor.id, { color }).then(changed, fail);
              }}
            />
            <label className="custom-color">
              <input
                type="color"
                value={recolor.color}
                onChange={(e) => setRecolor({ ...recolor, color: e.target.value })}
              />
              Any colour
              <button
                type="button"
                className="link accent"
                onClick={() => {
                  setRecolor(null);
                  repos.notebooks.updateNotebook(recolor.id, { color: recolor.color }).then(changed, fail);
                }}
              >
                Use
              </button>
            </label>
          </div>
        </Popover>
      )}

      {deadline && (
        <Popover x={deadline.x} y={deadline.y} onClose={() => setDeadline(null)}>
          <div className="deadline">
            <strong>Must be done by</strong>
            <p className="muted">From that day on you'll be asked if it's done, more often the later it gets.</p>
            <div className="deadline-quick">
              {[
                ["Today", today],
                ["Tomorrow", today.add({ days: 1 })],
                ["In a week", today.add({ weeks: 1 })],
              ].map(([label, day]) => (
                <button
                  type="button"
                  key={label as string}
                  onClick={() => {
                    setTask(deadline.table, deadline.id, { dueDay: day as Temporal.PlainDate });
                    setDeadline(null);
                  }}
                >
                  {label as string}
                </button>
              ))}
            </div>
            <DateField
              value={deadline.value}
              onSet={(day) => {
                setTask(deadline.table, deadline.id, { dueDay: day });
                setDeadline(null);
              }}
            />
          </div>
        </Popover>
      )}
    </>
  );
}

/** A deadline typed as dd/mm/yyyy and saved on Enter, or picked from the calendar. */
function DateField({ value, onSet }: { value: Temporal.PlainDate | null; onSet: (day: Temporal.PlainDate) => void }) {
  return (
    <div className="deadline-pick">
      <DateInput aria-label="Deadline" autoFocus value={value} onChange={onSet} />
    </div>
  );
}
