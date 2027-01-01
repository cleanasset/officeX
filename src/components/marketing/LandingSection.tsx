"use client";

import React, { useEffect, useRef } from "react";
import FloorPlan from "./FloorPlan";
import styles from "./LandingSection.module.css";

interface LandingSectionProps {
  /** "night" and "dusk" are dark, "mint" and "warm" are light. */
  tone: "night" | "dusk" | "mint" | "warm";
  /** Edge the floor plan is drawn at; left out when there is no room for it. */
  plan?: "left" | "right";
  /** Height of the floor plan: beside the heading, in the middle, or below a short column of text. */
  planAt?: "top" | "middle" | "bottom";
  /** Warm light along the bottom edge. */
  lamp?: boolean;
  id?: string;
  children: React.ReactNode;
}

/** One band of a landing page. Its content rises into place once, the first time it is scrolled to. */
export default function LandingSection({ tone, plan, planAt = "middle", lamp = false, id, children }: LandingSectionProps) {
  const innerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const inner = innerRef.current;
    if (!inner || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (inner.getBoundingClientRect().top < window.innerHeight) return;
    inner.dataset.wait = "";
    const show = () => delete inner.dataset.wait;
    const seen = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        show();
        seen.disconnect();
      },
      // Everything above the screen counts as seen, so a fast jump down the page leaves nothing waiting
      { rootMargin: "100000px 0px -12% 0px" }
    );
    seen.observe(inner);
    return () => {
      seen.disconnect();
      show();
    };
  }, []);

  return (
    <section id={id} className={`${styles.section} ${styles[tone]} ${lamp ? styles.lamp : ""}`}>
      {plan && <FloorPlan className={`${styles.plan} ${styles[plan]} ${planAt === "middle" ? "" : styles[planAt]}`} />}
      <div ref={innerRef} className={styles.inner}>
        {children}
      </div>
    </section>
  );
}
