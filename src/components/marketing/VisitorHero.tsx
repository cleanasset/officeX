"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, BellRing, Clock, Lock, QrCode, ShieldCheck, Sparkles } from "lucide-react";
import HeroFilm, { filmStyles as styles } from "./film/HeroFilm";

interface VisitorHeroProps {
  isSubscribed: boolean;
  onOpenWorkspace: () => void;
}

/** Visitor management landing hero: a pass is read at the speed gate and the host is told. */
export default function VisitorHero({ isSubscribed, onOpenWorkspace }: VisitorHeroProps) {
  return (
    <HeroFilm
      name="visitors"
      copyAt={4.5}
      above={58}
      label="An office tower lobby in the evening. A visitor holds a QR pass to the speed gate, the glass opens and the host is told that the visitor has arrived."
      facts={
        <ul className={styles.trust}>
          <li>
            <Clock size={15} aria-hidden="true" /> 18-Sec Transit
          </li>
          <li>
            <QrCode size={15} aria-hidden="true" /> WhatsApp Passes
          </li>
          <li>
            <ShieldCheck size={15} aria-hidden="true" /> Turnstile Relay
          </li>
          <li>
            <BellRing size={15} aria-hidden="true" /> Host Instant Alerts
          </li>
        </ul>
      }
    >
      <p className={styles.badge}>OFFICEX · VISITOR ACCESS PLATFORM</p>

      <h1 className={`${styles.title} ${styles.titleLong}`}>
        <span>Touchless Visitor Flow &amp;</span>{" "}
        <span>
          <em>Speed-Gate Access</em>
        </span>
      </h1>

      <p className={styles.lede}>
        Deliver an executive lobby arrival experience. Eliminate reception queues with instant WhatsApp QR passes,
        optical turnstile gate relays, host arrival alerts, and real-time campus security.
      </p>

      <div className={styles.actions}>
        <button type="button" onClick={onOpenWorkspace} className={`${styles.btn} ${styles.btnPrimary}`}>
          {isSubscribed ? <Sparkles size={16} aria-hidden="true" /> : <Lock size={16} aria-hidden="true" />}
          <span>{isSubscribed ? "Open Live Visitor Console" : "Start 14-Day Free Trial"}</span>
          <ArrowRight size={17} aria-hidden="true" />
        </button>
        {!isSubscribed && (
          <button type="button" onClick={onOpenWorkspace} className={`${styles.btn} ${styles.btnLink}`}>
            <Sparkles size={16} aria-hidden="true" />
            <span>Interactive Gate Demo</span>
          </button>
        )}
        <Link href="/operate/pricing?mode=standalone&module=visitor" className={`${styles.btn} ${styles.btnLink}`}>
          <span>{isSubscribed ? "Active Plan" : "View Visitor Pricing"}</span>
          <ArrowRight size={16} aria-hidden="true" />
        </Link>
      </div>
    </HeroFilm>
  );
}
