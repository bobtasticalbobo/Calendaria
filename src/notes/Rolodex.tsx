import { type HTMLAttributes, type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { click, setSoundOn, soundOn } from "../ui/clicks";

export interface RolodexCard {
  id: string;
  name: string;
  color: string;
}

interface Props {
  cards: RolodexCard[];
  /** The card standing at the front. */
  frontId: string | null;
  /** Called as soon as a wheel step, fling or click decides on a new front card. */
  onFront: (id: string) => void;
  /** What is written on a card. */
  face: (card: RolodexCard) => ReactNode;
  /** Extra props for a card's tab, such as a context menu or a drop target. */
  tabProps?: (card: RolodexCard) => HTMLAttributes<HTMLDivElement>;
}

/** Tab offsets along the top edge, like a box of index cards. */
const TAB_LEFT = [2, 40, 20, 36, 6, 30];
/** Pixels of drag per card. */
const PX = 36;
/** Width of the fade where a card leaves the visible part of the drum. */
const FADE = 0.5;
/** Tab height, the strip of card under each tab behind, the edge of each card below, and gaps. */
const TAB = 22;
const STRIP = 12;
const EDGE = 10;
const GAP = 2;
const SEAM = 4;
/** Radii of the rollers the tabs wrap over and the passed edges wrap under. */
const ROLL_TOP = 100;
const ROLL_BOTTOM = 34;
/** Perspective, from the axle. */
const PERSPECTIVE = 700;
/** Room above the front card for the tabs behind, and below for the passed edges. */
export const ROOM_TOP = 100;
/** Wheel travel that turns the drum one card, and the smallest event counted as a whole notch. */
const NOTCH = 100;
const NOTCH_MIN = 50;
export const ROOM_BOTTOM = 40;
/** Minor ticks between two cards' colour marks on the drum's rims. */
const TICKS = 6;

/**
 * The drum's shape for `n` cards with faces `h` tall. One turn of the drum
 * passes all the cards. While a card rolls down over the front, its lower edge
 * stays pinned to its colour mark on the rims, so the cut line and the rims
 * turn as one body. The drum's radius is solved so that mark travels exactly
 * from the top of the front tab to the bottom of the front face.
 */
function drumShape(n: number, h: number) {
  const top = h / 2 + TAB;
  const bottom = -h / 2;
  const step = ((360 / Math.max(n, 2)) * Math.PI) / 180;
  const project = (r: number, a: number) => (r * Math.sin(a) * PERSPECTIVE) / (PERSPECTIVE + r * (1 - Math.cos(a)));
  const angleAt = (r: number, y: number) => {
    let lo = -1.5;
    let hi = 1.5;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (project(r, mid) < y) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  let lo = h / 2 + 25;
  let hi = 8000;
  for (let k = 0; k < 50; k++) {
    const mid = (lo + hi) / 2;
    if (angleAt(mid, top) - angleAt(mid, bottom) > step) lo = mid;
    else hi = mid;
  }
  const radius = (lo + hi) / 2;
  const start = angleAt(radius, bottom);
  /** Height of a card's lower edge as it rolls from the face bottom (x = 0) to the tab top (x = 1). */
  const seamAt = (x: number) => project(radius, start + step * ease(x));
  return { h, top, bottom, step, radius, start, seamAt };
}

/** Detent easing; symmetric, so ease(1 - x) = 1 - ease(x). */
const ease = (x: number) => x + 0.55 * (smooth(0, 1, x) - x);

/** A point [up, depth] on the drum's surface, `s` pixels along it from the axle. */
function surface(s: number, top: number, bottom: number): [number, number] {
  if (s > top) {
    const a = (s - top) / ROLL_TOP;
    return [top + ROLL_TOP * Math.sin(a), -ROLL_TOP * (1 - Math.cos(a))];
  }
  if (s < bottom) {
    const a = (bottom - s) / ROLL_BOTTOM;
    return [bottom - ROLL_BOTTOM * Math.sin(a), -ROLL_BOTTOM * (1 - Math.cos(a))];
  }
  return [s, 0];
}

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const pad = (x: number) => String(x).padStart(2, "0");

/**
 * The notebooks as a rolodex: index cards on a drum, the axle through the
 * middle of the front card. Each card, tab and face together, is a panel on
 * the drum's surface: the front one shows whole, the ones behind wrap over a
 * top roller so only their tabs show, passed ones wrap under the bottom. The
 * drum's rims turn with it. Scroll one notch to turn one card, drag or fling
 * to spin, click a tab or edge to jump. It loops.
 *
 * Positions are written straight to the DOM each frame; React only renders
 * the cards. Tuned in a UI critic pass: no style toggles per frame, strictly
 * ordered z-index, shading by overlay instead of filter, the loop's seam
 * hidden where no card is visible, and the rolling card's edge pinned to the rims.
 */
export function Rolodex({ cards, frontId, onFront, face, tabProps }: Props) {
  const n = cards.length;
  // Cards shown behind (as tabs) and below (as edges); the loop joins in the hidden gap between.
  const below = Math.min(2, Math.floor((n - 1) / 2));
  const behind = Math.max(0, Math.min(3, n - 1 - below));
  const seam = (n + behind - below) / 2;

  const box = useRef<HTMLDivElement>(null);
  const els = useRef<(HTMLDivElement | null)[]>([]);
  const stack = useRef<HTMLDivElement>(null);
  const labels = useRef<(HTMLSpanElement | null)[]>([]);
  const count = useRef<HTMLElement>(null);
  const rim = useRef<HTMLDivElement>(null);
  const [sound, setSound] = useState(soundOn);
  const m = useRef({
    pos: 0,
    vel: 0,
    target: 0,
    raf: 0,
    glide: 0,
    last: 0,
    detent: null as number | null,
    hover: -1,
    moving: false,
    init: false,
    shape: drumShape(n, 230),
  });
  const live = useRef({ cards, onFront, frontId });
  live.current = { cards, onFront, frontId };

  const shapeFor = useRef(-1);
  const mod = useCallback((x: number) => (n ? ((x % n) + n) % n : 0), [n]);
  /** Distance of card i from the front: behind is positive, below is negative. */
  const dist = useCallback(
    (i: number, p: number) => {
      const d = mod(i - p);
      return d > seam ? d - n : d;
    },
    [mod, seam, n],
  );

  const setMoving = (on: boolean) => {
    if (m.current.moving === on) return;
    m.current.moving = on;
    box.current?.classList.toggle("moving", on);
  };

  /**
   * Text on a card tilted back on the drum is drawn through a 3D transform,
   * which blurs it. At rest, each tab's name is drawn again as plain flat
   * text over the tab, sized and placed to match, so every name is sharp.
   * While the drum turns the tilted text shows (nobody can read it moving anyway).
   */
  const placeLabels = () => {
    const origin = stack.current?.getBoundingClientRect();
    if (!origin) return;
    els.current.forEach((el, i) => {
      const label = labels.current[i];
      if (!el || !label) return;
      const tab = el.firstElementChild as HTMLElement | null;
      const opacity = Number(el.style.opacity || 1);
      if (!tab || opacity < 0.02 || dist(i, m.current.pos) < -0.01 || !tab.offsetWidth) {
        if (label.style.display !== "none") label.style.display = "none";
        el.classList.remove("flat");
        return;
      }
      const r = tab.getBoundingClientRect();
      const kx = r.width / tab.offsetWidth;
      const ky = r.height / tab.offsetHeight;
      // Leave out the hover lift's current offset; the label lifts by itself.
      const t = getComputedStyle(tab).transform;
      const lifted = t && t !== "none" ? new DOMMatrixReadOnly(t).m42 * ky : 0;
      const st = label.style;
      st.display = "block";
      st.left = `${Math.round(r.left - origin.left)}px`;
      st.top = `${Math.round(r.top - lifted - origin.top)}px`;
      // A little slack on the right, so rounding never cuts a name that fits the tab.
      st.width = `${Math.ceil(r.width) + 2}px`;
      st.height = `${Math.round(r.height)}px`;
      st.lineHeight = `${Math.round(r.height)}px`;
      const cs = getComputedStyle(tab);
      st.padding = `0 ${(Number.parseFloat(cs.paddingRight) * kx - 2).toFixed(2)}px 0 ${(Number.parseFloat(cs.paddingLeft) * kx).toFixed(2)}px`;
      st.fontSize = `${(Number.parseFloat(cs.fontSize) * kx).toFixed(2)}px`;
      st.zIndex = el.style.zIndex;
      st.opacity = String(opacity);
      label.classList.toggle("lift", el.classList.contains("lift"));
      el.classList.add("flat");
    });
  };

  const hideLabels = () => {
    els.current.forEach((el, i) => {
      el?.classList.remove("flat");
      const label = labels.current[i];
      if (label && label.style.display !== "none") label.style.display = "none";
    });
  };

  const paint = useCallback(() => {
    const s = m.current;
    const p = s.pos;
    const g = s.shape;
    const h = g.h;
    const piece = STRIP + TAB;
    els.current.forEach((el, i) => {
      if (!el) return;
      const d = dist(i, p);
      const ad = Math.abs(d);
      // lo/hi: the stretch of drum surface the visible piece covers; mid: its centre in the card's own box.
      let lo: number;
      let hi: number;
      let mid: number;
      let shown: number;
      let clip: string;
      let cut = -60;
      if (d >= 0) {
        // Behind: rolling down over the top as it comes forward; its tab and a strip show.
        const bot = d <= 1 ? g.seamAt(d) : g.top + (d - 1) * piece;
        const e = d <= 1 ? (bot - g.bottom) / (g.top - g.bottom) : 1;
        shown = h - (h - STRIP) * e;
        lo = bot;
        hi = bot + shown + TAB;
        mid = (shown - TAB) / 2;
        clip = `inset(${-TAB - 8}px -12px ${(h - shown - 1).toFixed(2)}px -12px)`;
      } else {
        // Passed: rolling away under the bottom, cut along the seam of the card coming down.
        let top: number;
        let e: number;
        let ct: number;
        if (d > -1) {
          const seam = g.seamAt(1 + d);
          e = (g.top - seam) / (g.top - g.bottom);
          top = seam - SEAM * e;
          const bot = g.bottom - (SEAM + EDGE) * e;
          ct = h - (top - bot);
          lo = bot;
          hi = top;
        } else {
          e = 1;
          top = g.bottom - SEAM - (ad - 1) * (EDGE + GAP);
          lo = top - EDGE;
          hi = top;
          ct = h - EDGE;
        }
        mid = (ct + h) / 2;
        shown = h - Math.max(0, ct);
        cut = ct;
        clip = `inset(${(ct - 8 * (1 - e)).toFixed(2)}px -12px -1px -12px)`;
      }
      // Lay the piece as a chord on the drum's profile.
      const [y0, z0] = surface(lo, g.top, g.bottom);
      const [y1, z1] = surface(hi, g.top, g.bottom);
      const tilt = Math.atan2(z0 - z1, y1 - y0);
      const st = el.style;
      st.transform = `translate3d(0,${(-(y0 + y1) / 2).toFixed(2)}px,${((z0 + z1) / 2).toFixed(2)}px) rotateX(${((tilt * 180) / Math.PI).toFixed(2)}deg) translateY(${(h / 2 - mid).toFixed(2)}px)`;
      st.clipPath = clip;
      // Fully gone before the loop's seam, so a card never jumps while it can be seen.
      const opacity =
        d >= 0
          ? clamp((behind + FADE - 0.1 - d) / (FADE - 0.1), 0, 1)
          : clamp((below + FADE - 0.1 - ad) / (FADE - 0.1), 0, 1);
      st.opacity = opacity.toFixed(3);
      // Light from above: pieces rolling over the top catch a highlight and dim with depth,
      // pieces rolling under fall into the drum's shadow. Continuous in d.
      const bend = 1 - Math.cos(tilt);
      st.setProperty(
        "--shade",
        Math.min(
          0.72,
          d >= 0 ? 0.06 * Math.min(d, behind + FADE) + 0.7 * bend : 0.12 * Math.min(ad, below + FADE) + 1.1 * bend,
        ).toFixed(3),
      );
      st.setProperty("--hl", (tilt > 0 ? Math.min(1, Math.sin(tilt) * 1.6) : 0).toFixed(3));
      st.setProperty("--ink", smooth(EDGE + 8, 110, shown).toFixed(3));
      st.setProperty("--cut", `${cut.toFixed(1)}px`);
      st.zIndex = String(2000 - Math.round(ad * 200) * 2 - (d < 0 ? 1 : 0));
      st.pointerEvents = opacity < 0.5 ? "none" : "";
      const front = ad < 0.5;
      if (el.classList.contains("front") !== front) el.classList.toggle("front", front);
      const lift = !s.moving && i === s.hover && ad > 0.5;
      if (el.classList.contains("lift") !== lift) el.classList.toggle("lift", lift);
    });
    if (s.moving) hideLabels();
    else placeLabels();
    // The rims turn with the drum, easing into each detent with the cards.
    if (rim.current) {
      const whole = Math.floor(p);
      const angle = (((whole + ease(p - whole)) * g.step * 180) / Math.PI) % 360;
      rim.current.style.transform = `translateZ(${(-g.radius).toFixed(2)}px) rotateX(${(-angle).toFixed(3)}deg)`;
    }
    // Detent with hysteresis, so a drag resting at a half step doesn't chatter.
    if (s.detent === null) s.detent = Math.round(p);
    else if (Math.abs(p - s.detent) > 0.62) {
      s.detent = Math.round(p);
      click("flip");
    }
    const label = n ? `${pad(mod(Math.round(p)) + 1)}/${pad(n)}` : "";
    if (count.current && count.current.textContent !== label) count.current.textContent = label;
  }, [dist, mod, n, behind, below]);

  const step = useCallback(
    (now: number) => {
      const s = m.current;
      const dt = Math.min(0.032, (now - s.last) / 1000);
      s.last = now;
      // A slight overshoot into the detent (about 1.5%), settled in under 0.4 s.
      s.vel += (260 * (s.target - s.pos) - 26 * s.vel) * dt;
      s.pos += s.vel * dt;
      if (Math.abs(s.target - s.pos) < 0.001 && Math.abs(s.vel) < 0.01) {
        s.pos = s.target;
        s.vel = 0;
        s.raf = 0;
        setMoving(false);
      } else s.raf = requestAnimationFrame(step);
      paint();
    },
    [paint],
  );

  const spring = useCallback(() => {
    const s = m.current;
    if (reducedMotion()) {
      s.pos = s.target;
      s.vel = 0;
      paint();
      setMoving(false);
      return;
    }
    setMoving(true);
    if (!s.raf) {
      s.last = performance.now();
      s.raf = requestAnimationFrame(step);
    }
  }, [paint, step]);

  const stopGlide = () => {
    const s = m.current;
    if (s.glide) cancelAnimationFrame(s.glide);
    s.glide = 0;
  };

  const tell = useCallback(
    (target: number) => {
      const card = live.current.cards[mod(target)];
      if (card && card.id !== live.current.frontId) live.current.onFront(card.id);
    },
    [mod],
  );

  /** Springs to `target` (in drum positions) and tells the parent which card is in front. */
  const settle = useCallback(
    (target: number) => {
      stopGlide();
      m.current.target = target;
      spring();
      tell(target);
    },
    [spring, tell],
  );

  /** A fling at `v` cards a second glides on and lands exactly on a card. */
  const fling = (v: number) => {
    const s = m.current;
    stopGlide();
    const target = Math.round(s.pos + v * 0.3);
    if (reducedMotion() || Math.abs(v) < 3 || (target === Math.round(s.pos) && Math.abs(v) < 6)) {
      settle(Math.round(s.pos + v * 0.08));
      return;
    }
    const from = s.pos;
    const span = target - from;
    const rate = clamp(v / span, 2.5, 9);
    const start = performance.now();
    tell(target);
    setMoving(true);
    const glide = (now: number) => {
      const t = (now - start) / 1000;
      const x = span * (1 - Math.exp(-rate * t));
      s.pos = s.target = from + x;
      s.vel = span * rate * Math.exp(-rate * t);
      paint();
      if (Math.abs(span - x) < 0.04) {
        // Hand the last few percent to the detent spring.
        s.glide = 0;
        s.vel *= 0.6;
        s.target = target;
        spring();
        return;
      }
      s.glide = requestAnimationFrame(glide);
    };
    s.glide = requestAnimationFrame(glide);
  };

  // Follow the front card when it changes elsewhere, the short way round.
  useLayoutEffect(() => {
    const s = m.current;
    const i = cards.findIndex((c) => c.id === frontId);
    if (i < 0 || !n) return;
    if (!s.init) {
      s.init = true;
      s.pos = s.target = i;
      paint();
      return;
    }
    const base = Math.round(s.target);
    if (mod(base) === i) return;
    let d = mod(i - base);
    if (d > n / 2) d -= n;
    s.target = base + d;
    spring();
  }, [frontId, cards, n, mod, paint, spring]);

  // Cards may have been added, removed or renamed: repaint after React touched them.
  useLayoutEffect(() => paint());

  // A short chapter list lets a finger spin the drum; a long one scrolls, and fades out while there is more.
  const fitLists = useCallback(() => {
    box.current?.querySelectorAll<HTMLElement>(".rolo-chapters").forEach((list) => {
      const scrolls = list.scrollHeight > list.clientHeight + 1;
      const want = scrolls ? "pan-y" : "none";
      if (list.style.touchAction !== want) list.style.touchAction = want;
      const more = scrolls && list.scrollTop + list.clientHeight < list.scrollHeight - 2;
      if (list.classList.contains("more") !== more) list.classList.toggle("more", more);
    });
  }, []);
  useLayoutEffect(fitLists);

  // The card fills the free height of the sidebar; the drum is reshaped when that or the card count changes.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const h = Math.round(clamp(el.clientHeight - ROOM_TOP - ROOM_BOTTOM, 190, 340));
      const shape = m.current.shape;
      if (shape.h === h && shapeFor.current === n) return;
      shapeFor.current = n;
      m.current.shape = drumShape(n, h);
      el.style.setProperty("--card-h", `${h}px`);
      requestAnimationFrame(fitLists);
      // Place each card's colour mark and the minor ticks between on the rims.
      const g = m.current.shape;
      rim.current?.querySelectorAll<HTMLElement>("i").forEach((tick, k) => {
        const angle = ((g.start + (g.step * k) / TICKS) * 180) / Math.PI;
        tick.style.transform = `rotateX(${angle.toFixed(3)}deg) translateZ(${g.radius.toFixed(2)}px)`;
      });
      paint();
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [n, paint, fitLists]);

  useEffect(
    () => () => {
      cancelAnimationFrame(m.current.raf);
      cancelAnimationFrame(m.current.glide);
    },
    [],
  );

  // Scroll wheel: one notch, one card. A long chapter list scrolls instead when the pointer is over it.
  // A mouse notch comes as one event of about 100px (more with display scaling, or in lines);
  // touchpads and free-spinning wheels send many small ones, which add up to a card per 100px.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let acc = 0;
    let lastAt = 0;
    const onWheel = (e: WheelEvent) => {
      const list = (e.target as HTMLElement).closest<HTMLElement>(".rolo-chapters");
      if (list && list.scrollHeight > list.clientHeight + 1) return;
      e.preventDefault();
      if (n < 2 || !e.deltaY) return;
      const now = performance.now();
      if (now - lastAt > 250 || Math.sign(acc) !== Math.sign(e.deltaY)) acc = 0;
      lastAt = now;
      const px = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 800 : e.deltaY;
      if (Math.abs(px) >= NOTCH_MIN) {
        acc = 0;
        settle(Math.round(m.current.target) + Math.sign(px));
        return;
      }
      acc += px;
      if (Math.abs(acc) >= NOTCH) {
        const dir = Math.sign(acc);
        acc = 0;
        settle(Math.round(m.current.target) + dir);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [n, settle]);


  const drag = useRef<{
    id: number;
    y: number;
    start: number;
    moved: boolean;
    v: number;
    lastY: number;
    at: number;
    slop: number;
    card: HTMLElement | null;
  } | null>(null);
  const swallowClick = useRef(false);

  const onPointerDown = (e: React.PointerEvent) => {
    if (n < 2 || e.button !== 0) return;
    const t = e.target as HTMLElement;
    if (t.closest("input, button, textarea")) return;
    const list = t.closest<HTMLElement>(".rolo-chapters");
    if (list && list.style.touchAction === "pan-y") return;
    const s = m.current;
    stopGlide();
    if (s.raf) {
      cancelAnimationFrame(s.raf);
      s.raf = 0;
      s.target = s.pos;
    }
    const card = t.closest<HTMLElement>(".rolo-card");
    if (card && !card.classList.contains("front")) card.classList.add("press");
    drag.current = {
      id: e.pointerId,
      y: e.clientY,
      start: s.pos,
      moved: false,
      v: 0,
      lastY: e.clientY,
      at: performance.now(),
      slop: e.pointerType === "touch" ? 8 : 4,
      card,
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) {
      if (e.pointerType !== "mouse") return;
      const card = (e.target as HTMLElement).closest<HTMLElement>(".rolo-card");
      const hover = card ? Number(card.dataset.i) : -1;
      if (hover !== m.current.hover) {
        m.current.hover = hover;
        paint();
      }
      return;
    }
    if (!g.moved) {
      if (Math.abs(e.clientY - g.y) < g.slop) return;
      g.moved = true;
      g.y = g.lastY = e.clientY;
      g.card?.classList.remove("press");
      box.current?.setPointerCapture(e.pointerId);
      box.current?.classList.add("grabbing");
      setMoving(true);
      return;
    }
    const now = performance.now();
    g.v = 0.6 * g.v + 0.4 * ((e.clientY - g.lastY) / Math.max(1, now - g.at));
    g.at = now;
    g.lastY = e.clientY;
    const s = m.current;
    s.pos = s.target = g.start + (e.clientY - g.y) / PX;
    s.vel = 0;
    paint();
  };

  const release = (e: React.PointerEvent) => {
    const g = drag.current;
    if (!g || g.id !== e.pointerId) return;
    drag.current = null;
    g.card?.classList.remove("press");
    box.current?.classList.remove("grabbing");
    if (!g.moved) {
      // A press that didn't move: the click handler takes it. Finish a spin the press stopped.
      if (m.current.pos !== Math.round(m.current.pos)) settle(Math.round(m.current.pos));
      return;
    }
    swallowClick.current = true;
    // A hand that stopped before letting go means no fling.
    const idle = performance.now() - g.at;
    fling(idle > 80 ? 0 : (g.v * 1000) / PX);
  };

  const onClickCapture = (e: React.MouseEvent) => {
    if (swallowClick.current) {
      swallowClick.current = false;
      e.stopPropagation();
      e.preventDefault();
      return;
    }
    // A tab or edge of another card: turn the drum to it, the short way, rather than act on what was clicked.
    const card = (e.target as HTMLElement).closest<HTMLElement>(".rolo-card");
    if (!card || card.classList.contains("front")) return;
    e.stopPropagation();
    e.preventDefault();
    const base = Math.round(m.current.target);
    settle(base + dist(Number(card.dataset.i), base));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    settle(Math.round(m.current.target) + (e.key === "ArrowDown" ? 1 : -1));
  };

  return (
    <div className="rolo">
      <div className="rolo-label">
        <span>Notebooks</span>
        <em ref={count} />
        <button
          type="button"
          className={sound ? "rolo-sound on" : "rolo-sound"}
          title={sound ? "Click sounds on" : "Click sounds off"}
          aria-pressed={sound}
          onClick={() => {
            setSoundOn(!sound);
            setSound(!sound);
            if (!sound) click("key");
          }}
        >
          <SpeakerIcon on={sound} />
        </button>
      </div>
      <div
        ref={box}
        className="rolo-box"
        tabIndex={0}
        aria-label="Notebooks: arrow keys turn the drum"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={release}
        onPointerCancel={release}
        onPointerLeave={() => {
          if (!drag.current && m.current.hover !== -1) {
            m.current.hover = -1;
            paint();
          }
        }}
        onClickCapture={onClickCapture}
        onKeyDown={onKeyDown}
        onScrollCapture={fitLists}
      >
        <div className="rolo-drum" />
        <div ref={stack} className="rolo-stack">
          {cards.map((card, i) => (
            <div
              key={card.id}
              ref={(el) => {
                els.current[i] = el;
              }}
              data-i={i}
              className="rolo-card"
              style={{ "--c": card.color } as React.CSSProperties}
            >
              <div
                className="rolo-tab"
                style={{ left: `${TAB_LEFT[i % TAB_LEFT.length]}%` }}
                title={card.name}
                {...tabProps?.(card)}
              >
                {card.name}
              </div>
              <div className="rolo-face">
                {face(card)}
                <div className="rolo-holes" />
              </div>
            </div>
          ))}
          {cards.map((card, i) => (
            <span
              key={card.id}
              ref={(el) => {
                labels.current[i] = el;
              }}
              className="rolo-flat"
              aria-hidden="true"
              style={{ display: "none" }}
            >
              {card.name}
            </span>
          ))}
        </div>
        <div className="rolo-rims">
          <div ref={rim} className="rolo-rim">
            {cards.flatMap((card) =>
              Array.from({ length: TICKS }, (_, k) => (
                <i
                  key={`${card.id}-${k}`}
                  className={k ? "minor" : "major"}
                  style={k ? undefined : ({ "--c": card.color } as React.CSSProperties)}
                />
              )),
            )}
          </div>
        </div>
        <span className="rolo-pin left" />
        <span className="rolo-pin right" />
      </div>
    </div>
  );
}

function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
      <path d="M2 6h3l4-3v10L5 10H2z" fill="currentColor" stroke="none" />
      {on ? <path d="M11.5 5.5a3.5 3.5 0 0 1 0 5M13.5 3.5a6.5 6.5 0 0 1 0 9" /> : <path d="M11 6l4 4M15 6l-4 4" />}
    </svg>
  );
}
