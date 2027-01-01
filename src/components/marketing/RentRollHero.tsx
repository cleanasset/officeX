"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Calendar, CheckCircle2, Lock, ShieldCheck, Tag } from "lucide-react";
import HeroFilm, { filmStyles as styles } from "./film/HeroFilm";

interface RentRollHeroProps {
  isLoggedIn: boolean;
  isSubscribed: boolean;
}

/** Rent Roll landing hero: a gate opens onto two offices, the tenant pays, the owner receives. */
export default function RentRollHero({ isLoggedIn, isSubscribed }: RentRollHeroProps) {
  const showSubscriber = isLoggedIn && isSubscribed;

  return (
    <HeroFilm
      name="rent-roll"
      copyAt={5.15}
      label="Evening outside an office building. Through the open gate, a tenant sends the rent from a computer and the property owner receives it on theirs."
      facts={
        <>
          <p className={styles.ribbon}>
            <span className={styles.nowrap}>Standalone SaaS Product ·</span>{" "}
            <span className={styles.nowrap}>Zero ERP Re-Keying ·</span>{" "}
            <span className={styles.nowrap}>100% Statutory GST &amp; TDS Compliant</span>
          </p>
          <ul className={styles.trust}>
            <li>
              <ShieldCheck size={15} aria-hidden="true" /> 100% Audit-Ready
            </li>
            <li>
              <Lock size={15} aria-hidden="true" /> Automated Direct Settlement
            </li>
            <li>
              <CheckCircle2 size={15} aria-hidden="true" /> RERA &amp; BOMA Compliant
            </li>
          </ul>
        </>
      }
    >
      <p className={styles.badge}>OFFICEX · RENT ROLL &amp; CAM BILLING</p>

      <h1 className={styles.title}>
        <span>Automated Rent Roll</span>{" "}
        <span>
          &amp; <em>CAM Billing Engine</em>
        </span>
      </h1>

      <p className={styles.lede}>
        Replace spreadsheet chaos. Eliminate billing disputes, automate{" "}
        <span className={styles.nowrap}>step-up</span> lease escalations, streamline CAM reconciliations, and
        enforce timely collection through institutional escrow workflows.
      </p>

      <div className={styles.actions}>
        <Link
          href={
            isLoggedIn
              ? isSubscribed
                ? "/properties/rent-roll"
                : "/operate/rent-roll/pricing"
              : "/login?context=rent-roll&redirect=/operate/rent-roll/pricing"
          }
          className={`${styles.btn} ${styles.btnPrimary}`}
        >
          <span>{isLoggedIn ? (isSubscribed ? "Go to Dashboard" : "Subscribe to Rent Roll") : "Get Started"}</span>
          <ArrowRight size={17} aria-hidden="true" />
        </Link>
        {!showSubscriber && (
          <a
            href="https://calendly.com/admin-cleanasset/30min"
            target="_blank"
            rel="noopener noreferrer"
            data-calendly="true"
            data-calendly-url="https://calendly.com/admin-cleanasset/30min"
            className={`${styles.btn} ${styles.btnLink}`}
          >
            <Calendar size={16} aria-hidden="true" />
            <span>Book a Demo</span>
          </a>
        )}
        {showSubscriber ? (
          <Link href="/operate/subscription" className={`${styles.btn} ${styles.btnLink}`}>
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>Active Plan &amp; Quota</span>
          </Link>
        ) : (
          <Link href="/operate/rent-roll/pricing" className={`${styles.btn} ${styles.btnLink}`}>
            <Tag size={16} aria-hidden="true" />
            <span>Pricing &amp; Plans</span>
          </Link>
        )}
      </div>
    </HeroFilm>
  );
}
