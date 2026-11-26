"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { preload } from "react-dom";
import {
  AnimatePresence,
  animate,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  useSpring,
  useTransform,
} from "motion/react";
import AudioScene from "@/components/AudioScene";
import CarvedFrame from "@/components/CarvedFrame";
import Painting, { overscan, shown } from "@/components/Painting";
import SoundToggle from "@/components/SoundToggle";
import { exhibits, periods, type Exhibit, type Technique } from "@/content/gallery";
import { speak, stopVoice, useAudio, voiceTime, warm } from "@/lib/audio";
import { cueAt, sentences } from "@/lib/subtitles";
import { hang, type Hang, type Rect } from "@/lib/hang";

// A move between rooms: set as the old room finishes leaving, read by the new one as it opens.
// dir: 1 walking right (next), -1 left. far: into another wing (the corridor walk); else a slight slide along the wall.
let travel: { dir: 1 | -1; far: boolean; at: number } | null = null;
// The next room's painting, decoded in the background while the old room glides out, so its first frame doesn't stop
// to decode a large image mid-glide. Kept here so the decoded copy stays cached for the room that shows it.
const decoded = new Map<string, HTMLImageElement>();
function predecode(url: string): Promise<unknown> {
  let img = decoded.get(url);
  if (!img) {
    img = new window.Image();
    img.src = url;
    decoded.set(url, img);
  }
  return img.decode().catch(() => {});
}
// Resolves the browser's view transition once the next room is on the page (see walkTo).
let slideReady: (() => void) | null = null;
const WALK = { far: { out: 0.6, in: 0.85, x: 34 }, near: { out: 0.42, in: 0.42, x: 4 } };

export default function ExhibitRoom({
  exhibit,
  prev,
  next,
}: {
  exhibit: Exhibit;
  prev: string;
  next: string;
}) {
  const [loupe, setLoupe] = useState(false);
  // The walk between rooms. p runs from -1 to 1: 0 is standing in the room; ±1 is out of it, on that side, deep in
  // the archway between. The leaving room plays 0 → ∓1, the arriving one ±1 → 0, so the two halves meet in the dark.
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  // A room opened by a walk starts where the walk left off (not at rest for a frame first).
  const p = useMotionValue(travel ? travel.dir : 0);
  const far = useMotionValue(travel && !travel.far ? 0 : 1); // 1 walking into another wing, 0 sliding along the same wall
  const roomEl = useRef<HTMLDivElement>(null);
  const walking = useRef(false);
  const roomX = useTransform(() => `${p.get() * WALK[far.get() ? "far" : "near"].x}vw`);
  // Two footsteps' worth of bob across a walk into another wing; none for the slide along the same wall.
  const roomY = useTransform(() => `${far.get() ? -Math.abs(Math.sin(p.get() * Math.PI * 2)) * 0.6 : 0}dvh`);
  const roomFilter = useTransform(() => {
    const a = Math.abs(p.get());
    return far.get() ? `blur(${a * 6}px) brightness(${1 - a * 0.8})` : `brightness(${1 - a * 0.35})`; // dimming only: a blur here redraws the whole new room each frame
  });
  const archX = useTransform(() => {
    const v = p.get();
    return `${(v <= 0 ? 1 + v : v - 1) * 100}vw`;
  });
  useLayoutEffect(() => {
    const t = travel;
    // Cleared a beat later, not now: this can run again as the new room settles (Next shows the page twice on
    // arrival, and React runs effects twice in development), and a run without it would cut the walk short.
    const clear = setTimeout(() => travel === t && (travel = null));
    walking.current = false;
    // A same-wing slide waits for this room's painting to be decoded before the browser plays it, so the first
    // frames don't stop to decode it mid-slide. (Drawing is paused while it waits, so no animation frames: a timer.)
    if (slideReady) {
      const done = slideReady;
      slideReady = null;
      Promise.all([predecode(`/exhibits/${exhibit.slug}/base.webp`), new Promise((ok) => setTimeout(ok, 30))]).then(done);
    }
    if (t) {
      far.set(t.far ? 1 : 0);
      p.set(t.dir);
      // Motion writes new values on its next frame; place the room now, so its first frame is already in position.
      const w = WALK[t.far ? "far" : "near"], el = roomEl.current;
      if (el) el.style.transform = `translateX(${t.dir * w.x}vw)`;
    }
    // Arrived by a walk, or shown again mid-walk or after leaving by one: walk the rest of the way in.
    // Along the same wall the two halves are one glide: the old room speeds up into the swap (sine ease-in) and the
    // new one carries on at the same speed, slowing to rest (sine ease-out, same length). The moment the new room
    // took to open is skipped rather than shown as a pause, so the glide never stalls.
    const near = !far.get();
    const a = animate(p, 0, { duration: p.get() ? WALK[near ? "near" : "far"].in : 0, ease: near ? [0.61, 1, 0.88, 1] : [0.22, 1, 0.36, 1] });
    // While a room walks in, its painting's depth view waits (components/Painting.tsx), so nothing heavy lands mid-walk.
    const root = document.documentElement;
    if (p.get()) {
      root.dataset.walking = "1";
      a.then(() => delete root.dataset.walking);
    }
    if (t && near) a.time = Math.min((performance.now() - t.at) / 1000, WALK.near.in * 0.4);
    return () => {
      a.stop();
      clearTimeout(clear);
      delete root.dataset.walking;
    };
  }, [p, far, exhibit.period, exhibit.slug]);
  const walkTo = (e: React.MouseEvent, slug: string, dir: 1 | -1) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return; // a new tab opens as usual
    e.preventDefault();
    if (walking.current) return;
    walking.current = true;
    if (reduceMotion) return router.push(`/exhibit/${slug}`);
    const isFar = exhibits.find((x) => x.slug === slug)?.period !== exhibit.period;
    // Along the same wall: a view transition. The browser keeps a picture of this room, builds the next one out of
    // sight, then slides and cross-fades between the two pictures on the graphics card, so nothing the new room does
    // while it opens can make the movement stutter. (Directions and timing: globals.css, "room".)
    if (!isFar && document.startViewTransition) {
      const root = document.documentElement;
      root.dataset.walk = dir > 0 ? "next" : "prev";
      const vt = document.startViewTransition(
        () =>
          new Promise<void>((done) => {
            slideReady = done;
            setTimeout(done, 1500); // never hold the page frozen if something goes wrong
            router.push(`/exhibit/${slug}`);
          }),
      );
      vt.finished.finally(() => {
        delete root.dataset.walk;
        walking.current = false;
      });
      return;
    }
    far.set(isFar ? 1 : 0);
    // Into another wing the walk gathers pace into the dark; along the same wall it gathers pace into a light dip, so
    // the painting changes mid-glide while the room is slightly dimmed and soft rather than as a visible cut.
    const ready = predecode(`/exhibits/${slug}/base.webp`);
    const glide = animate(p, -dir, { duration: WALK[isFar ? "far" : "near"].out, ease: isFar ? [0.55, 0, 0.75, 0.2] : [0.12, 0, 0.39, 0] });
    // Hand over once the glide is done and the painting decoded (never waiting more than a moment for it).
    Promise.all([glide, Promise.race([ready, new Promise((ok) => setTimeout(ok, 250))])]).then(() => {
      travel = { dir, far: isFar, at: performance.now() };
      router.push(`/exhibit/${slug}`);
    });
  };
  // The rooms either side are fetched ahead, so the arrows never open onto an empty frame.
  for (const s of [prev, next])
    for (const f of ["base", "depth"]) preload(`/exhibits/${s}/${f}.webp`, { as: "image", fetchPriority: "low" });
  preload("/frames/loupe-rail.webp", { as: "image" }); // the magnifying glass's brass rim, ready before it's taken out
  // The room's voices download while the visitor looks, so a figure speaks the moment it's clicked.
  useEffect(() => warm(exhibit.hotspots.map((h) => `/exhibits/${exhibit.slug}/vo/${h.id}.mp3`)), [exhibit]);
  // The detective hunt: clues are found one at a time, in order.
  const [found, setFound] = useState(0); // how many clues are solved
  const [reveal, setReveal] = useState<Technique | null>(null); // the clue just found, shown until "next"
  const [near, setNear] = useState(0);
  const clue = reveal ? undefined : exhibit.techniques[found];
  const solved = found >= exhibit.techniques.length;
  // "You have found everything…" is a moment, not a fixture: after a few seconds the glass puts itself away (once;
  // a visitor who takes it out again keeps it), and the light leads back to anyone it cut off.
  const [solvedShown, setSolvedShown] = useState(false);
  useEffect(() => {
    if (!loupe || !solved || reveal || solvedShown) return;
    const t = setTimeout(() => {
      setSolvedShown(true);
      setLoupe(false);
    }, 4000);
    return () => clearTimeout(t);
  }, [loupe, solved, reveal, solvedShown]);
  const { speaking } = useAudio();
  const voice = exhibit.hotspots.find(
    (h) => `${exhibit.slug}/${h.id}` === speaking,
  );
  const cue = useCue(voice?.line, voice && `${exhibit.slug}/${voice.id}`);
  // The roster's order: each voice answers the one before. Whoever hasn't been heard yet, first in line, is next.
  const [heard, setHeard] = useState<string[]>([]);
  const last = useRef<string | undefined>(undefined);
  // Who has just finished speaking: the light leaves them only once they are done, never mid-monologue.
  const [done, setDone] = useState<string | undefined>(undefined);
  // Who the magnifying glass cut off mid-monologue: not heard yet, so once the glass is away the light leads back to them.
  // (A ref as well as state: the effect below must see it in the same render the voice stops.)
  const [cut, setCut] = useState<string | undefined>(undefined);
  const cutRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    // Read the ref now: the updater runs later, after the ref has moved on to the new voice.
    const finished = last.current;
    const interrupted = finished === cutRef.current;
    if (finished && finished !== voice?.id && !interrupted)
      setHeard((h) => (h.includes(finished) ? h : [...h, finished]));
    setDone(voice?.id || interrupted ? undefined : finished);
    if (voice?.id) {
      cutRef.current = undefined; // anyone speaking again settles it
      setCut(undefined);
    }
    last.current = voice?.id;
  }, [voice?.id]);
  const nextVoice =
    exhibit.hotspots.find((h) => h.id === cut) ??
    exhibit.hotspots.find((h) => !heard.includes(h.id) && h.id !== voice?.id);
  // The hand-off waits until the speaker has finished completely: then the light glides from them to whoever answers,
  // and the bubble says "Follow the light to …". Before anyone speaks, the first figure simply glows.
  // (Not while the magnifying glass is out: then the bubble belongs to the clue hunt.)
  const handOff = !voice && (done || cut) && !loupe ? nextVoice : undefined;
  // Each playback is a "take"; the next figure glows once the light from that take has landed on them.
  const [take, setTake] = useState(0);
  const [landed, setLanded] = useState(-1);
  const lit = voice ? undefined : done ? (landed === take ? nextVoice?.id : undefined) : nextVoice?.id;
  const everyone = exhibit.hotspots.every((h) => heard.includes(h.id));

  // Leaving the room ends the monologue.
  useEffect(() => stopVoice, [exhibit.slug]);
  // Taking out the magnifying glass hands the room to the clue hunt: whoever is speaking fades out.
  const toggleLoupe = () => {
    if (!loupe && voice) {
      cutRef.current = voice.id;
      setCut(voice.id);
      stopVoice(1);
    }
    setLoupe(!loupe);
  };

  // L toggles the loupe, Escape puts it away.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey)
        return;
      if (e.key === "l" || e.key === "L") toggleLoupe();
      if (e.key === "Escape") setLoupe(false);
      // A clue just found: → moves on to the next clue, like the "Next clue →" button.
      if (e.key === "ArrowRight" && reveal) setReveal(null);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  const toggle = (id: string) => {
    const key = `${exhibit.slug}/${id}`;
    if (speaking === key) stopVoice();
    else {
      speak(`/exhibits/${exhibit.slug}/vo/${id}.mp3`, key, exhibit.hotspots.find((h) => h.id === id)?.dry);
      setTake((t) => t + 1);
    }
  };

  // Where the painting and its plate hang, measured from the screen (the entry flip lands on the same spot). Measured
  // before the room is first drawn, so a room arriving by a walk never shows its walls a frame ahead of its painting.
  const [place, setPlace] = useState<Hang | null>(null);
  useLayoutEffect(() => {
    const measure = () =>
      setPlace(hang(innerWidth, innerHeight, exhibit.ratio));
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [exhibit.ratio]);

  // The bubble hangs centred under the painting; its tail slides along to point at whoever is speaking (or, between
  // speakers, at the one whose turn it is).
  const bubbleW = place
    ? Math.min(620, Math.max(360, place.painting.w + 2 * place.frame))
    : 0;
  const tail =
    place && (voice ?? handOff)
      ? Math.min(
          bubbleW - 22,
          Math.max(
            22,
            place.painting.x +
              shown((voice ?? handOff)!.x, overscan(exhibit)) * place.painting.w -
              (place.painting.x + place.painting.w / 2 - bubbleW / 2),
          ),
        )
      : "50%";

  const fit = useFitToHeight();

  const box = (r: Rect, pad = 0) => ({
    left: r.x - pad,
    top: r.y - pad,
    width: r.w + 2 * pad,
    height: r.h + 2 * pad,
  });

  // ---- Stepping into the painting: scroll (or pinch, swipe, arrow keys) walks the camera toward it. ----
  // Fully in, the painting is this many times larger than just covering the screen: enough to look closely and drag
  // around every part of it. It reaches the middle of the screen early (by the first step in) and stays there.
  const DEEP = 1.7;
  const fullScale = (p: Rect) => Math.max(innerWidth / p.w, innerHeight / p.h) * 1.03 * DEEP;
  const centred = (z: number) => 1 - (1 - Math.min(1, z / 0.35)) ** 2;
  const zoom = useSpring(0, { stiffness: 70, damping: 20 });
  const [depth, setDepth] = useState(0);
  useMotionValueEvent(zoom, "change", (v) =>
    setDepth(v < 0.04 ? 0 : v > 0.96 ? 2 : 1),
  );
  const target = useRef(0);
  const zoomBy = useCallback(
    (d: number) => {
      target.current = Math.min(1, Math.max(0, target.current + d));
      zoom.set(target.current);
    },
    [zoom],
  );
  useEffect(() => {
    const by = zoomBy;
    const wheel = (e: WheelEvent) => {
      // A trackpad pinch arrives as a wheel event with ctrlKey set (fingers apart = negative deltaY).
      // Always claim it, so the browser never zooms the whole page instead.
      if (e.ctrlKey) {
        e.preventDefault();
        by(-e.deltaY / 90);
        return;
      }
      e.preventDefault();
      by(e.deltaY / 700);
    };
    // Safari reports trackpad pinches as gesture events.
    let gesture = 1;
    const gStart = (e: Event) => {
      e.preventDefault();
      gesture = 1;
    };
    const gChange = (e: Event) => {
      e.preventDefault();
      const scale = (e as Event & { scale: number }).scale;
      by((scale - gesture) * 1.2);
      gesture = scale;
    };
    let ty = 0,
      pinch = 0;
    const span = (t: TouchList) =>
      Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e: TouchEvent) => {
      ty = e.touches[0].clientY;
      pinch = e.touches.length > 1 ? span(e.touches) : 0;
    };
    const move = (e: TouchEvent) => {
      if (e.touches.length > 1 && pinch) {
        const d = span(e.touches);
        by((d - pinch) / 400);
        pinch = d;
      } else if (!loupe && !zoom.get()) {
        // one finger: steps in while standing back; once inside, a finger drags the painting instead (below)
        by((ty - e.touches[0].clientY) / 500);
        ty = e.touches[0].clientY;
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown" || e.key === "+" || e.key === "=") by(0.25);
      if (e.key === "ArrowUp" || e.key === "-") by(-0.25);
    };
    addEventListener("wheel", wheel, { passive: false });
    addEventListener("gesturestart", gStart);
    addEventListener("gesturechange", gChange);
    addEventListener("touchstart", start, { passive: true });
    addEventListener("touchmove", move, { passive: true });
    addEventListener("keydown", key);
    return () => {
      removeEventListener("wheel", wheel);
      removeEventListener("gesturestart", gStart);
      removeEventListener("gesturechange", gChange);
      removeEventListener("touchstart", start);
      removeEventListener("touchmove", move);
      removeEventListener("keydown", key);
    };
  }, [loupe, zoomBy, zoom]);

  // ---- Looking around once inside: the zoomed painting can be moved to reach its top, bottom and sides. ----
  // Glass put away: drag it with the mouse or a finger. Glass out: bring the glass toward an edge of the screen and
  // the painting glides that way, so a hunt can reach every corner.
  const panX = useMotionValue(0), panY = useMotionValue(0);
  const room = useCallback(() => {
    if (!place) return { x: 0, y: 0 };
    const p = place.painting, s = Math.pow(fullScale(p), zoom.get());
    return { x: Math.max(0, (p.w * s - innerWidth) / 2), y: Math.max(0, (p.h * s - innerHeight) / 2) };
  }, [place, zoom]);
  const panBy = useCallback(
    (dx: number, dy: number) => {
      const r = room();
      panX.set(Math.max(-r.x, Math.min(r.x, panX.get() + dx)));
      panY.set(Math.max(-r.y, Math.min(r.y, panY.get() + dy)));
    },
    [room, panX, panY],
  );
  // Stepping back out to the room recentres the painting for next time.
  useEffect(() => {
    if (depth) return;
    panX.set(0);
    panY.set(0);
  }, [depth, panX, panY]);
  useEffect(() => {
    let drag: { x: number; y: number } | null = null, px = -1, py = -1, raf = 0, last = 0;
    const down = (e: PointerEvent) => {
      if (loupe || zoom.get() < 0.2 || (e.target as HTMLElement).closest("button,a")) return;
      drag = { x: e.clientX, y: e.clientY };
    };
    const moveP = (e: PointerEvent) => {
      px = e.clientX;
      py = e.clientY;
      if (!drag) return;
      panBy(e.clientX - drag.x, e.clientY - drag.y);
      drag = { x: e.clientX, y: e.clientY };
    };
    const up = () => (drag = null);
    // glass near an edge: glide the painting that way (faster the closer to the edge)
    const edge = (now: number) => {
      raf = requestAnimationFrame(edge);
      const dt = Math.min(0.05, last ? (now - last) / 1000 : 0);
      last = now;
      if (!loupe || zoom.get() < 0.2 || px < 0) return;
      const m = 0.14 * Math.min(innerWidth, innerHeight), v = 700 * dt;
      const push = (at: number, size: number) => (at < m ? (1 - at / m) : at > size - m ? -(1 - (size - at) / m) : 0);
      const dx = push(px, innerWidth), dy = push(py, innerHeight);
      if (dx || dy) panBy(dx * v, dy * v);
    };
    raf = requestAnimationFrame(edge);
    addEventListener("pointerdown", down);
    addEventListener("pointermove", moveP);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("pointerdown", down);
      removeEventListener("pointermove", moveP);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
    };
  }, [loupe, zoom, panBy]);

  // The painting and its frame move as one: toward the middle of the screen and up to filling it.
  const stage = useTransform(() => {
    if (!place) return "none";
    const z = zoom.get(),
      p = place.painting;
    const s = Math.pow(fullScale(p), z), c = centred(z);
    // the visitor's panning, kept within the painting as the zoom changes
    const rx = Math.max(0, (p.w * s - innerWidth) / 2), ry = Math.max(0, (p.h * s - innerHeight) / 2);
    const ox = Math.max(-rx, Math.min(rx, panX.get())), oy = Math.max(-ry, Math.min(ry, panY.get()));
    // Into the middle of the screen, allowing for the room's own gentle scale around the screen's centre.
    const k = 1 - (1 - c) / (1 + 0.35 * z); // (the room scales by 1 + 0.35 z: roomScale, below)
    return `translate(${(innerWidth / 2 - (p.x + p.w / 2)) * k + ox}px, ${(innerHeight / 2 - (p.y + p.h / 2)) * k + oy}px) scale(${s})`;
  });
  const origin = place
    ? `${place.painting.x + place.painting.w / 2}px ${place.painting.y + place.painting.h / 2}px`
    : "50% 50%";
  const roomScale = useTransform(() => 1 + 0.35 * zoom.get());
  const roomDim = useTransform(() => 0.75 * zoom.get());
  const plateFade = useTransform(() => Math.max(0, 1 - zoom.get() * 4));

  return (
    // overflow-clip, not hidden: a hidden box can still be scrolled by the browser (bringing a focused button into
    // view), which slid the whole room sideways off the screen. A clipped one never moves.
    <>
    <main className={`fixed inset-0 overflow-clip bg-ink ${depth && !loupe ? "cursor-grab touch-none active:cursor-grabbing" : ""}`}>
      {/* Everything in the room walks; the screen's edge stays put, so the wall just past it slides into view. */}
      <motion.div ref={roomEl} className="absolute inset-0 [view-transition-name:room]" style={{ x: roomX, y: roomY, filter: roomFilter }}>
      <AudioScene music={`/audio/music/${exhibit.slug}.mp3`} />{" "}
      {/* its own piece, looping its slice while the visitor stays */}
      {/* The wing's exhibit room: the same walls, rail and floor as the gallery, one spotlight on the painting. */}
      <motion.div className="absolute inset-0" style={{ scale: roomScale }}>
        <div className="absolute top-1/2 left-1/2 aspect-video w-[max(118vw,177.78dvh)] -translate-1/2">
          <Image
            src={`/rooms/exhibit-${exhibit.period}.webp`}
            alt=""
            fill
            priority
            sizes="118vw"
            className="object-cover"
          />
        </div>
      </motion.div>
      <motion.div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-ink"
        style={{ opacity: roomDim }}
      />
      {place && (
        <>
          <motion.div
            className="absolute inset-0"
            style={{ transform: stage, transformOrigin: origin }}
          >
            {/* The painting, hung in a carved gilt frame cut to its own proportions. */}
            <section
              className="absolute"
              style={box(place.painting)}
              aria-label={`${exhibit.title} by ${exhibit.artist}`}
            >
              <Painting
                exhibit={exhibit}
                loupe={loupe}
                speaking={voice?.id}
                onHotspot={toggle}
                clue={clue}
                next={lit}
                all={everyone}
                onNear={setNear}
                onFound={(t) => {
                  setReveal(t);
                  setFound((n) => n + 1);
                }}
                zoom={zoom}
                looking={depth > 0}
              />
              {/* A clue bigger than the glass: once found, a gold line draws its shape over the painting, then fades. */}
            {reveal?.outline && <ClueOutline key={reveal.id} lines={reveal.outline} ov={overscan(exhibit)} />}
            {/* Light from the spotlight above falls across the canvas. */}
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_90%_70%_at_50%_0%,rgb(255_230_190/0.08),transparent_70%),linear-gradient(to_bottom,transparent_70%,rgb(0_0_0/0.18))]"
              />
            </section>
            <CarvedFrame
              w={place.painting.w + 2 * place.frame}
              h={place.painting.h + 2 * place.frame}
              rail={place.frame}
              style={{
                left: place.painting.x - place.frame,
                top: place.painting.y - place.frame,
              }}
            />
          </motion.div>

          {/* Speech and loupe hints: a parchment bubble hanging just under the painting, never over it.
              Once the visitor is inside the painting, it sits at the foot of the screen instead. */}
          <AnimatePresence mode="wait">
            {(voice || handOff || (loupe && (reveal || clue || (solved && !solvedShown)))) && (
              <motion.div
                key={
                  voice
                    ? `${voice.id}-${cue}`
                    : handOff
                      ? `follow-${handOff.id}`
                      : reveal
                      ? `found-${reveal.id}`
                      : clue
                        ? `hint-${clue.id}`
                        : "solved"
                }
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.25 }}
                className="absolute z-30 -translate-x-1/2"
                style={
                  depth
                    ? { left: "50%", bottom: "8dvh", width: "min(88vw, 620px)" }
                    : {
                        left: place.painting.x + place.painting.w / 2,
                        top:
                          place.painting.y +
                          place.painting.h +
                          place.frame +
                          14,
                        width: bubbleW,
                      }
                }
                aria-live="polite"
              >
                <div className="relative rounded-xl bg-[linear-gradient(#f6eedb,#ece0c4)] px-5 py-3 text-[#2a1f15] shadow-[0_14px_30px_-10px_rgb(0_0_0/0.75),0_2px_4px_rgb(0_0_0/0.3)] ring-1 ring-[#b39565]/60">
                  {/* the bubble's tail, pointing up at the painting */}
                  {!depth && (
                    <span
                      aria-hidden
                      style={{ left: tail }}
                      className="absolute -top-[7px] size-3.5 -translate-x-1/2 rotate-45 transition-[left] duration-300 bg-[#f6eedb] ring-1 ring-[#b39565]/60 [clip-path:polygon(0_0,100%_0,0_100%)]"
                    />
                  )}
                  {voice ? (
                    <>
                      <p className="font-display text-[11.5px] font-semibold tracking-[0.2em] text-[#7a5a2e] uppercase">
                        {voice.character}
                      </p>
                      <p className="mt-0.5 font-serif text-[clamp(15px,1.1vw,17px)] leading-snug">
                        &ldquo;{sentences(voice.line)[cue]}&rdquo;
                      </p>
                    </>
                  ) : handOff ? (
                    <p className="font-serif text-[clamp(15px,1.1vw,17px)] leading-snug text-[#5c4630] italic">
                      Follow the light to{" "}
                      {handOff.character.replace(/^The /, "the ")}
                    </p>
                  ) : reveal ? (
                    <>
                      <p className="font-display text-[11.5px] font-semibold tracking-[0.2em] text-[#7a5a2e] uppercase">
                        Found · {reveal.name}
                      </p>
                      <p className="mt-0.5 font-serif text-[clamp(15px,1.1vw,17px)] leading-snug">
                        {reveal.note}
                      </p>
                      <div className="mt-2 flex justify-end">
                        <BrassButton on={false} onClick={() => setReveal(null)}>
                          {solved ? "Done" : "Next clue →"}
                        </BrassButton>
                      </div>
                    </>
                  ) : clue ? (
                    <>
                      <div className="flex items-center justify-between gap-3">
                        <p className="flex items-center gap-1.5 font-display text-[11.5px] font-semibold tracking-[0.2em] text-[#7a5a2e] uppercase">
                          <LoupeIcon /> Clue {found + 1} of{" "}
                          {exhibit.techniques.length}
                        </p>
                        <Warmth near={near} />
                      </div>
                      <p className="mt-1 font-serif text-[clamp(15px,1.1vw,17px)] leading-snug italic">
                        {clue.hint}
                      </p>
                    </>
                  ) : (
                    <p className="font-serif text-[clamp(15px,1.1vw,17px)] leading-snug italic">
                      You have found everything this painting is hiding.
                    </p>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          {done && handOff && landed !== take && !depth && (
            <HandOffLight
              key={take}
              from={done}
              to={handOff.id}
              onLanded={() => setLanded(take)}
            />
          )}

          {/* The wall plate, hung like the wings' panels in the gallery: the same carved gilt moulding around dark wood
              (cut from the gallery room, scripts/panel-frame.ts), and inside it the brass plate, everything engraved,
              its two controls as small brass buttons. */}
          <motion.aside
            className="absolute flex flex-col [border-image-repeat:round] [border-image-slice:46_fill] [border-image-source:url(/rooms/panel-frame.webp)] [border-style:solid] [border-width:clamp(8px,0.8vw,14px)] px-[clamp(7px,0.75vw,13px)] py-[clamp(5px,0.5vw,9px)] shadow-[0_10px_24px_-8px_rgb(0_0_0/0.8)]"
            // Landscape: every painting's plate is the same size (fixed width and height, up to the wall's height), hung
            // centred on the painting's height; its text sits centred inside.
            // It steps out of view as the visitor steps into the painting.
            style={{
              opacity: plateFade,
              pointerEvents: depth ? "none" : "auto",
              ...(place.landscape
                ? {
                    left: place.plate.x,
                    width: place.plate.w,
                    top: place.painting.y + place.painting.h / 2,
                    y: "-50%",
                    height: Math.min(place.plate.h, 540),
                  }
                : box(place.plate)),
            }}
          >
            <div className="engraved flex min-h-0 flex-1 flex-col transition-[filter] duration-500 [border-image:url(/rooms/plaque.webp)_22_24_fill] [border-style:solid] [border-width:13px_20px] shadow-[0_4px_10px_-4px_rgb(0_0_0/0.8)] brightness-[0.9] hover:brightness-100">
              <div ref={fit} className="flex min-h-0 flex-1 flex-col justify-center-safe overflow-y-auto px-1 py-3.5 [scrollbar-width:none] portrait:[mask-image:linear-gradient(to_bottom,black_calc(100%-28px),transparent)]">
                {/* What: the painting leads, as on a museum label. Italic is kept for the title and the question only. */}
                <h1 className="font-serif text-[clamp(1.5rem,min(1.95vw,3.6dvh),2rem)] leading-[1.05] font-medium text-[#1d140b] italic">
                  {exhibit.title}
                </h1>
                {/* Who, right under it */}
                <p className="mt-1.5 font-serif text-[13px] leading-snug text-[#4a3a28]">
                  <span className="text-[12px] font-semibold tracking-[0.16em] uppercase">{exhibit.artist}</span>
                  <span className="text-[#8a6a3a]"> · </span>
                  {exhibit.artistLife.replace(", ", ", ")}
                </p>
                {/* The art period, so visitors know where in the story of art they stand. */}
                <p className="font-serif text-[12.5px] leading-snug text-[#7a6040]">{periods.find((w) => w.id === exhibit.period)?.name}</p>
                {/* Facts: one quiet line, "1642 · Oil on canvas | Rijksmuseum, Amsterdam" */}
                <p className="mt-2 font-serif text-[12.5px] leading-[1.45] text-[#5c4a36]">
                  {exhibit.year} · {exhibit.medium}
                  <span className="text-[#a8916a]"> | </span>
                  <span className="whitespace-nowrap">{exhibit.location}</span>
                </p>
                {/* The moment: the hook, set off by a groove cut into the brass (a dark cut with a light catch beside it) */}
                <p className="mt-4 border-l-2 border-[rgb(58_42_24/0.42)] pl-3 font-serif [box-shadow:inset_1px_0_0_rgb(255_250_236/0.5)] text-[clamp(14px,0.95vw,15px)] leading-[1.5] text-[#2a1f15]">
                  {exhibit.hook}
                </p>

                <PlateLabel>The story</PlateLabel>
                <p className="font-serif text-[clamp(14px,0.95vw,15px)] leading-[1.5] text-[#2a1f15]">
                  {exhibit.about}
                </p>

                {/* The question: the thought to leave with, set apart at the foot */}
                <div className="mt-4">
                  <svg
                    viewBox="0 0 120 10"
                    aria-hidden
                    className="mx-auto mb-1 h-2 w-24 text-[#a8916a]"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1"
                    strokeLinecap="round"
                  >
                    <path d="M2 5H50M70 5H118" />
                    <path
                      d="M60 1.5 63.5 5 60 8.5 56.5 5Z"
                      fill="currentColor"
                      stroke="none"
                    />
                  </svg>
                  <PlateLabel>The question</PlateLabel>
                  <p className="font-serif text-[clamp(14.5px,1vw,16px)] leading-[1.45] font-medium text-[#22180e] italic">
                    {exhibit.dilemma}
                  </p>
                </div>
              </div>

              {/* The clue hunt: a small button in the gallery's own furniture (dark wood, a thin gilt edge, gilt lettering,
                  like the room's arrows and sound button), set into the foot of the plate. Outside the text, so it never
                  scrolls out of sight on a phone. */}
              <button
                onClick={toggleLoupe}
                aria-pressed={loupe}
                aria-keyshortcuts="L"
                className={`mx-auto mt-1 mb-3 flex shrink-0 items-center gap-1.5 rounded-sm px-3.5 py-1.5 font-serif text-[12px] font-semibold tracking-[0.18em] uppercase ring-1 shadow-[inset_0_1px_0_rgb(255_226_160/0.18),0_2px_6px_-2px_rgb(0_0_0/0.6)] transition duration-300 ${loupe ? "bg-[#3a2816] text-[#f6dfa4] ring-gilt" : "bg-[#24180e] text-[#e6c98a] ring-gilt/60 hover:bg-[#33230f] hover:text-[#f6dfa4] hover:ring-gilt hover:shadow-[inset_0_1px_0_rgb(255_226_160/0.25),0_0_12px_-2px_rgb(201_164_92/0.7)]"}`}
              >
                <LoupeIcon />
                {loupe ? "Put the glass away" : "Find clues"}
              </button>
            </div>
          </motion.aside>

          {/* How to go in, and how to come back out: a quiet brass-ringed cue at the foot of the room. Once the
              visitor has stepped in, it only says how to step back out. */}
          <AnimatePresence>
            {/* The room's music, credited quietly at the left end of the hint's line (wide screens, outside the painting). */}
            {place.landscape && !depth && (
              <p className="pointer-events-none absolute bottom-[max(env(safe-area-inset-bottom),2.8dvh)] left-[clamp(16px,3vw,48px)] z-20 max-w-[calc(50vw-clamp(16px,3vw,48px)-250px)] bg-[radial-gradient(ellipse_closest-side,rgb(14_8_4/0.5),rgb(14_8_4/0.25)_60%,transparent)] px-5 py-2 font-serif text-[clamp(11.5px,1.5dvh,13px)] leading-snug text-parchment/80 [text-shadow:0_1px_2px_rgb(0_0_0/0.9),0_0_10px_rgb(0_0_0/0.8)]">
                <span className="font-display text-[0.85em] tracking-[0.2em] text-gilt uppercase">Music</span>
                {" · "}
                <span className="italic">{exhibit.soundtrack.piece}</span>
                {exhibit.soundtrack.players && <span className="block text-[0.92em] text-parchment/60">{exhibit.soundtrack.players}</span>}
              </p>
            )}
            {/* Only once the visitor has stepped in: how to step back out. (No "step inside" prompt standing back.) */}
            {!loupe && !!depth && depth !== 1 && (
              <motion.p
                key={depth}
                initial={{ opacity: 0 }}
                animate={{
                  opacity: 1,
                  transition: { delay: depth ? 0.2 : 1.6, duration: 0.8 },
                }}
                exit={{ opacity: 0, transition: { duration: 0.2 } }}
                className="pointer-events-none absolute bottom-[max(env(safe-area-inset-bottom),2.8dvh)] left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 bg-[radial-gradient(ellipse_closest-side,rgb(14_8_4/0.62),rgb(14_8_4/0.35)_60%,transparent)] px-10 py-3 font-serif text-[clamp(14px,1.9dvh,16px)] whitespace-nowrap text-parchment italic [text-shadow:0_1px_2px_rgb(0_0_0/0.9),0_0_12px_rgb(0_0_0/0.85)]"
              >
                {/* An inscription, not a button: thin gold rules either side, no box. A soft pool of shadow behind it
                    (no edges) keeps it legible on the bright, polished floor. */}
                <span
                  aria-hidden
                  className="h-px w-[clamp(28px,5vw,64px)] bg-gradient-to-r from-transparent to-gilt/70"
                />
                Scroll or pinch back to step out
                <span
                  aria-hidden
                  className="h-px w-[clamp(28px,5vw,64px)] bg-gradient-to-l from-transparent to-gilt/70"
                />
              </motion.p>
            )}
          </AnimatePresence>
        </>
      )}
      {/* Way back, and the neighbouring paintings: quiet controls in the room's own light. */}
      <Link
        href={`/#${exhibit.slug}`}
        className="absolute top-[max(env(safe-area-inset-top),clamp(14px,2.6dvh,28px))] left-[max(env(safe-area-inset-left),clamp(16px,3vw,48px))] font-display text-[clamp(11px,1.5dvh,13px)] font-semibold tracking-[0.24em] text-parchment uppercase [text-shadow:0_1px_8px_rgb(0_0_0/0.9)] hover:text-[#f3d58a]"
      >
        ← Gallery
      </Link>
      <div className="absolute top-[max(env(safe-area-inset-top),clamp(12px,2.5dvh,28px))] right-[max(env(safe-area-inset-right),clamp(16px,3vw,48px))]">
        <SoundToggle />
      </div>
      {/* Zoom controls: step in and out of the painting without scrolling or pinching. */}
      {!loupe && (
        <div className="absolute right-[max(env(safe-area-inset-right),clamp(16px,3vw,48px))] bottom-[max(env(safe-area-inset-bottom),2.5dvh)] z-20 flex flex-col overflow-hidden rounded-full bg-[rgb(14_9_6/0.5)] ring-1 ring-gilt/50 backdrop-blur-sm">
          <button
            onClick={() => zoomBy(0.34)}
            aria-label="Step into the painting"
            className="grid size-10 place-items-center text-lg text-parchment transition hover:bg-gilt hover:text-ink"
          >
            +
          </button>
          <span aria-hidden className="mx-2 h-px bg-gilt/40" />
          <button
            onClick={() => zoomBy(-0.34)}
            aria-label="Step back from the painting"
            className="grid size-10 place-items-center text-lg text-parchment transition hover:bg-gilt hover:text-ink"
          >
            −
          </button>
        </div>
      )}
      <RoomArrow side="left" href={`/exhibit/${prev}`} onClick={(e) => walkTo(e, prev, -1)} />
      <RoomArrow side="right" href={`/exhibit/${next}`} onClick={(e) => walkTo(e, next, 1)} />
      </motion.div>
    </main>
    {/* The archway: a dark wall edge close to the camera (so out of focus), crossing the view on a walk between wings. */}
    <motion.div
      aria-hidden
      className="pointer-events-none fixed inset-y-0 left-0 z-50 w-screen blur-md [background:linear-gradient(90deg,transparent,rgb(9_6_4/0.96)_24%,#050302_50%,rgb(9_6_4/0.96)_76%,transparent)]"
      style={{ x: archX, opacity: far }}
    />
    </>
  );
}

function BrassButton({
  on,
  onClick,
  keys,
  wide,
  children,
}: {
  on: boolean;
  onClick: () => void;
  keys?: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      aria-keyshortcuts={keys}
      className={`${wide ? "flex w-full items-center justify-center gap-2 py-2 font-display text-[11.5px] font-semibold tracking-[0.14em] whitespace-nowrap uppercase" : "px-3 py-1 font-serif text-[13px]"} rounded-full px-3 leading-tight shadow-[inset_0_1px_0_rgb(255_248_225/0.6),0_1px_2px_rgb(0_0_0/0.35)] ring-1 transition ${on ? "bg-[#3a2b1c] text-[#f3e3bd] ring-[#3a2b1c]" : "bg-[linear-gradient(#e9d9b0,#c9ad74)] text-[#33261a] ring-[#8a6a3a] hover:bg-[linear-gradient(#f3e3bd,#d6b97e)]"}`}
    >
      {children}
    </button>
  );
}

/** How close the glass is to the clue: five brass studs that light up, in plain words. */
function Warmth({ near }: { near: number }) {
  const lit = Math.max(1, Math.round(near * 5));
  const word =
    near > 0.92
      ? "You're right on it"
      : near > 0.65
        ? "Very close"
        : near > 0.35
          ? "Getting closer"
          : "Keep looking";
  return (
    <div className="flex items-center gap-2" aria-label={word}>
      <span className="font-serif text-[13px] text-[#7a5a2e] italic">
        {word}
      </span>
      {Array.from({ length: 5 }, (_, i) => (
        <span
          key={i}
          className={`size-2.5 rounded-full ring-1 ring-[#8a6a3a] transition ${i < lit ? "bg-[#c4831f] shadow-[0_0_8px_#e0a54a]" : "bg-[#d8c69a]"}`}
        />
      ))}
    </div>
  );
}

/** A small engraved section label on the plate. */
function PlateLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-4 mb-1 font-serif text-[11.5px] font-semibold tracking-[0.22em] text-[#8a6a3a] uppercase">
      {children}
    </p>
  );
}

function LoupeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden
    >
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5L21 21" />
    </svg>
  );
}

function RoomArrow({ side, href, onClick }: { side: "left" | "right"; href: string; onClick: (e: React.MouseEvent) => void }) {
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-label={side === "left" ? "Previous painting" : "Next painting"}
      className={`absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full bg-[rgb(14_9_6/0.45)] text-xl text-parchment ring-1 ring-gilt/50 backdrop-blur-sm transition hover:bg-gilt hover:text-ink ${side === "left" ? "left-[max(env(safe-area-inset-left),1.5vw)]" : "right-[max(env(safe-area-inset-right),1.5vw)]"}`}
    >
      {side === "left" ? "‹" : "›"}
    </Link>
  );
}

/** Which sentence of `line` is being spoken right now; follows the voice clip frame by frame. */
function useCue(line?: string, key?: string) {
  const [cue, setCue] = useState(0);
  useEffect(() => {
    if (!line) return;
    let raf = 0;
    const tick = () => {
      const v = voiceTime();
      if (v) setCue(cueAt(line, v.t, v.d, key));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [line, key]);
  return line ? cue : 0;
}

/** The figure's light itself gliding from the one who is speaking to the one who answers, handing the glow over. */
function HandOffLight({
  from,
  to,
  onLanded,
}: {
  from: string;
  to: string;
  onLanded: () => void;
}) {
  const [path, setPath] = useState<{ x: number[]; y: number[] } | null>(null);
  const still = useReducedMotion();
  useEffect(() => {
    const t = setTimeout(() => {
      const a = document
        .querySelector(`[data-hotspot="${from}"]`)
        ?.getBoundingClientRect();
      const b = document
        .querySelector(`[data-hotspot="${to}"]`)
        ?.getBoundingClientRect();
      if (!a || !b || still) return onLanded();
      const [ax, ay, bx, by] = [
        a.left + a.width / 2,
        a.top + a.height / 2,
        b.left + b.width / 2,
        b.top + b.height / 2,
      ];
      // A gentle lift between the two figures, never a loop across the screen.
      const lift = Math.min(40, Math.hypot(bx - ax, by - ay) * 0.15);
      setPath({
        x: [ax, (ax + bx) / 2, bx],
        y: [ay, (ay + by) / 2 - lift, by],
      });
    }, 150);
    return () => clearTimeout(t);
  }, [from, to, still, onLanded]);
  if (!path) return null;
  return (
    <motion.span
      aria-hidden
      className="pointer-events-none fixed top-0 left-0 z-40 -mt-2 -ml-2 size-4 rounded-full bg-[radial-gradient(circle,rgb(255_240_210/0.85)_0%,rgb(220_188_120/0.6)_45%,transparent_75%)] shadow-[0_0_12px_4px_rgb(232_200_130/0.3)]"
      initial={{ x: path.x[0], y: path.y[0], opacity: 0, scale: 0.6 }}
      animate={{ x: path.x, y: path.y, opacity: [0, 1, 1], scale: [0.6, 1, 1] }}
      transition={{ duration: 1.6, ease: "easeInOut" }}
      onAnimationComplete={onLanded}
    />
  );
}

/** On short screens the plate's text can run taller than the plate: scale the whole write-up down together, just
 *  enough to fit (never below 80%), instead of cutting it off or making visitors scroll. */
function useFitToHeight() {
  // A ref callback (React 19 runs the returned cleanup when the element goes away).
  return useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const fit = () => {
      el.style.zoom = "1";
      const ratio = el.clientHeight / el.scrollHeight;
      el.style.zoom = ratio < 1 ? String(Math.max(0.8, ratio - 0.005)) : "1";
    };
    fit();
    document.fonts?.ready.then(fit);
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
}

/** Draws a found clue's shape (lines in painting fractions) as a soft gold line that traces itself, holds, then
 *  fades, so a shape too big for the glass (the brain in the Creation of Adam) can be seen whole. */
function ClueOutline({ lines, ov }: { lines: [number, number][][]; ov: number }) {
  return (
    <svg aria-hidden viewBox="0 0 1 1" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full">
      {lines.map((pts, i) => (
        <motion.path
          key={i}
          d={`M${pts.map(([x, y]) => `${shown(x, ov)},${shown(y, ov)}`).join(" L")}`} // the painting hangs slightly enlarged
          fill="none"
          stroke="rgb(255 222 150)"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
          style={{ filter: "drop-shadow(0 0 6px rgb(255 200 110 / 0.9)) drop-shadow(0 0 2px rgb(0 0 0 / 0.6))" }}
          initial={{ pathLength: 0, opacity: 0 }}
          animate={{ pathLength: 1, opacity: [0, 1, 1, 0] }}
          transition={{ pathLength: { duration: 2.6, delay: 0.3 + i * 2.4, ease: "easeInOut" }, opacity: { duration: 8, delay: i * 2.4, times: [0, 0.05, 0.8, 1] } }}
        />
      ))}
    </svg>
  );
}
