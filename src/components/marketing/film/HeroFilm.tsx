"use client";

import React, { useEffect, useRef, useState } from "react";
import { preload } from "react-dom";
import styles from "./HeroFilm.module.css";

interface HeroFilmProps {
  /** File name of the videos and pictures in /images/film, made by scripts/render-films.mjs. */
  name: string;
  /** Second of the film at which the copy comes in. */
  copyAt: number;
  /** Whether a seamless background video, NAME-loop, takes over when the film ends. */
  loop?: boolean;
  /** What the picture shows, for people who cannot see it. */
  label: string;
  /** "side" keeps the copy on the left with the picture beside it, "centre" puts it over the picture. */
  layout?: "side" | "centre";
  /** Height of what sits above the hero, so it fills the rest of the first screen. */
  above?: number;
  /** Short facts for the quiet strip along the bottom of the hero. */
  facts?: React.ReactNode;
  children: React.ReactNode;
}

/** Films already seen since the page was loaded: coming back from another page shows the last frame. */
const played = new Set<string>();

/** Longest anyone waits for the film to begin before getting the picture and the copy instead. */
const PATIENCE_MS = 4000;

const SMALL = "(max-width: 639px)";
const WIDE = "(min-width: 640px)";
const VP9 = 'video/webm; codecs="vp9"';
const H264 = 'video/mp4; codecs="avc1.640033"';

function Sources({ name }: { name: string }) {
  return (
    <>
      <source media={SMALL} src={`/images/film/${name}-small.webm`} type={VP9} />
      <source media={SMALL} src={`/images/film/${name}-small.mp4`} type={H264} />
      <source src={`/images/film/${name}-wide.webm`} type={VP9} />
      <source src={`/images/film/${name}-wide.mp4`} type={H264} />
    </>
  );
}

export default function HeroFilm({ name, copyAt, loop = false, label, layout = "side", above = 96, facts, children }: HeroFilmProps) {
  const filmRef = useRef<HTMLVideoElement>(null);
  const loopRef = useRef<HTMLVideoElement>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<"playing" | "done" | "still">(() => (played.has(name) ? "still" : "playing"));
  const [copy, setCopy] = useState(phase === "still");
  const [looping, setLooping] = useState(false);

  // The first frame is there before the video is
  preload(`/images/film/${name}-first-wide.webp`, { as: "image", media: WIDE, fetchPriority: "high" });
  preload(`/images/film/${name}-first-small.webp`, { as: "image", media: SMALL, fetchPriority: "high" });

  useEffect(() => {
    const film = filmRef.current;
    if (!film) return;
    let frame = 0;

    const still = () => {
      film.pause();
      setPhase("still");
      setCopy(true);
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      still();
      return;
    }

    // The browser starts the film by itself, often before this code arrives
    const watch = () => {
      if (film.currentTime >= copyAt) setCopy(true);
      else frame = requestAnimationFrame(watch);
    };
    const end = () => {
      played.add(name);
      setCopy(true);
      setPhase("done");
      void loopRef.current?.play().catch(() => {});
    };
    const play = () => {
      if (document.hidden || film.ended) return;
      film.play().catch((error: DOMException) => error.name === "NotAllowedError" && still());
    };
    // A page opened in a background tab waits for its visitor
    const onVisibility = () => {
      if (!document.hidden) play();
      else if (film.currentTime < 0.5) film.pause();
    };

    let waited = 0;
    const patience = window.setInterval(() => {
      if (document.hidden) return;
      waited += 250;
      if (film.currentTime > 0) window.clearInterval(patience);
      else if (waited >= PATIENCE_MS) still();
    }, 250);

    watch();
    if (film.ended) end();
    else if (document.hidden) film.pause();
    else play();
    film.addEventListener("ended", end);
    film.addEventListener("error", still);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(patience);
      cancelAnimationFrame(frame);
      film.removeEventListener("ended", end);
      film.removeEventListener("error", still);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [name, copyAt]);

  // Keyboard and screen readers wait for the copy too; set here so it stays usable without scripts
  useEffect(() => {
    if (copyRef.current) copyRef.current.inert = layout === "centre" && !copy;
  }, [layout, copy]);

  // Coming back from another page: no film, but the background still moves
  useEffect(() => {
    if (phase !== "still" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    void loopRef.current?.play().catch(() => {});
  }, [phase]);

  const skip = () => {
    const film = filmRef.current;
    setCopy(true);
    if (film && Number.isFinite(film.duration)) film.currentTime = film.duration;
  };

  const vars = {
    "--above": `${above}px`,
    "--first-wide": `url(/images/film/${name}-first-wide.webp)`,
    "--first-small": `url(/images/film/${name}-first-small.webp)`,
  } as React.CSSProperties;

  return (
    <section className={`${styles.hero} ${styles[layout]}`} style={vars} data-film={name} data-phase={phase} data-copy={copy ? "" : undefined}>
      <div className={styles.stage} role="img" aria-label={label}>
        {phase === "still" ? (
          <picture>
            <source media={SMALL} srcSet={`/images/film/${name}-last-small.webp`} />
            <img data-part="last" src={`/images/film/${name}-last-wide.webp`} alt="" />
          </picture>
        ) : (
          <video ref={filmRef} data-part="open" autoPlay muted playsInline preload="auto" disablePictureInPicture tabIndex={-1}>
            <Sources name={name} />
          </video>
        )}
        {loop && (
          <video
            ref={loopRef}
            data-part="loop"
            data-on={looping ? "" : undefined}
            onPlaying={() => setLooping(true)}
            loop
            muted
            playsInline
            preload={copy ? "auto" : "none"}
            disablePictureInPicture
            tabIndex={-1}
          >
            <Sources name={`${name}-loop`} />
          </video>
        )}
        <div className={styles.scrim} />
      </div>

      {phase === "playing" && !copy && (
        <button type="button" className={styles.skip} onClick={skip}>
          Skip intro
        </button>
      )}

      <div className={styles.inner}>
        <div ref={copyRef} className={styles.copy}>{children}</div>
      </div>
      {facts && (
        <div className={styles.facts}>
          <div>{facts}</div>
        </div>
      )}
    </section>
  );
}

export { styles as filmStyles };
