"use client";

import React, { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { getClientAuthHeaders } from "@/lib/auth-storage";
import {
  ShieldCheck,
  Sliders,
  CheckCircle2,
  Save,
  Bell,
  Loader2,
  AlertCircle,
  Mail,
  Send,
} from "lucide-react";

function SettingsPageContent() {
  const searchParams = useSearchParams();
  const moduleParam = (searchParams.get("module") || "").toLowerCase();
  const isVisitorSettings = moduleParam === "visitor" || moduleParam === "visitors";
  const isComplianceSettings = moduleParam === "compliance";
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [requireWalkinApproval, setRequireWalkinApproval] = useState(true);
  const [requirePreregApproval, setRequirePreregApproval] = useState(false);
  const [autoApproveVip, setAutoApproveVip] = useState(true);
  const [blockDuplicates, setBlockDuplicates] = useState(false);
  const [maxVisitHours, setMaxVisitHours] = useState(8);
  const [earlyGraceMins, setEarlyGraceMins] = useState(30);
  const [lateGraceMins, setLateGraceMins] = useState(60);
  const [enforceLateArrival, setEnforceLateArrival] = useState(false);
  const [earlyArrivalMode, setEarlyArrivalMode] = useState<"block" | "route_approval">("block");
  const [watchlistPolicy, setWatchlistPolicy] = useState<"enhanced_approval" | "block">("enhanced_approval");
  const [approvalSlaMins, setApprovalSlaMins] = useState(30);
  const [quietHoursEnabled, setQuietHoursEnabled] = useState(false);
  const [quietHoursStart, setQuietHoursStart] = useState("22:00");
  const [quietHoursEnd, setQuietHoursEnd] = useState("07:00");
  const [snoozeMinutes, setSnoozeMinutes] = useState(30);
  const [webhookUrl, setWebhookUrl] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [overstayGraceMins, setOverstayGraceMins] = useState(15);
  const [visitorTypesText, setVisitorTypesText] = useState("Guest, Client, Interview Candidate, Contractor, Vendor, Service Provider, Recurring Visitor, Delivery Partner, VIP, Emergency");
  const [accessZonesText, setAccessZonesText] = useState("Main Lobby, Executive Floors, Meeting Suites, Service Core");
  const [photoRequired, setPhotoRequired] = useState(false);
  const [idRequired, setIdRequired] = useState(false);
  const [consentRequired, setConsentRequired] = useState(true);
  const [badgeCompanyLabel, setBadgeCompanyLabel] = useState("OFFICEX");
  const [badgeShowQr, setBadgeShowQr] = useState(true);
  const [badgeShowPhoto, setBadgeShowPhoto] = useState(true);
  const [badgeShowZone, setBadgeShowZone] = useState(true);
  const [badgeShowBuilding, setBadgeShowBuilding] = useState(true);
  const [tplInvite, setTplInvite] = useState("You are invited to {{building}} to meet {{host}}. Pass #: {{passNumber}}");
  const [tplArrived, setTplArrived] = useState("{{visitor}} ({{company}}) checked in at {{accessPoint}}.");
  const [tplOverstay, setTplOverstay] = useState("ALERT: {{visitor}} ({{passNumber}}) exceeded pass validity at {{building}}.");
  const [retentionDays, setRetentionDays] = useState(365);
  const [retentionLoading, setRetentionLoading] = useState(false);
  const [retentionFeedback, setRetentionFeedback] = useState("");
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [smsAlerts, setSmsAlerts] = useState(false);
  const [whatsappAlerts, setWhatsappAlerts] = useState(true);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [reminderLeadDays, setReminderLeadDays] = useState(30);
  const [alertEmailsText, setAlertEmailsText] = useState("");
  const [reminderPreview, setReminderPreview] = useState<{
    alertCount: number;
    smtpConfigured: boolean;
    resolvedRecipients: string[];
  } | null>(null);
  const [sendingReminder, setSendingReminder] = useState(false);
  const [reminderFeedback, setReminderFeedback] = useState("");

  useEffect(() => {
    async function loadSettings() {
      try {
        const headers = getClientAuthHeaders();
        const [res, remRes] = await Promise.all([
          fetch("/api/vc/settings", { headers }),
          isVisitorSettings ? Promise.resolve(null) : fetch("/api/cm/reminders", { headers }),
        ]);
        const json = await res.json();
        if (json.success && json.data) {
          const rules = json.data.approvalRules || {};
          setRequireWalkinApproval(Boolean(rules.require_host_approval_walkin ?? true));
          setRequirePreregApproval(Boolean(rules.require_host_approval_prereg ?? false));
          setAutoApproveVip(Boolean(rules.auto_approve_vip ?? true));
          setBlockDuplicates(Boolean(rules.block_duplicate_visits ?? false));
          setMaxVisitHours(Number(rules.max_visit_hours ?? 8));
          setEarlyGraceMins(Number(rules.early_arrival_minutes ?? 30));
          setLateGraceMins(Number(rules.late_arrival_minutes ?? 60));
          setEnforceLateArrival(Boolean(rules.enforce_late_arrival ?? false));
          setEarlyArrivalMode(rules.early_arrival_mode === "route_approval" ? "route_approval" : "block");
          setWatchlistPolicy(rules.watchlist_policy === "block" ? "block" : "enhanced_approval");
          setApprovalSlaMins(Number(rules.approval_sla_minutes ?? 30));
          setQuietHoursEnabled(Boolean(rules.quiet_hours_enabled ?? false));
          if (rules.quiet_hours_start) setQuietHoursStart(String(rules.quiet_hours_start));
          if (rules.quiet_hours_end) setQuietHoursEnd(String(rules.quiet_hours_end));
          setSnoozeMinutes(Number(rules.snooze_minutes ?? 30));
          if (rules.webhook_url) setWebhookUrl(String(rules.webhook_url));
          if (rules.webhook_secret) setWebhookSecret(String(rules.webhook_secret));
          setOverstayGraceMins(Number(rules.overstay_grace_minutes ?? 15));
          setReminderLeadDays(Number(rules.compliance_reminder_days ?? 30));
          if (Array.isArray(rules.compliance_alert_emails)) {
            setAlertEmailsText(rules.compliance_alert_emails.join(", "));
          }
          if (Array.isArray(json.data.visitorTypes)) {
            setVisitorTypesText(json.data.visitorTypes.join(", "));
          }
          if (Array.isArray(json.data.accessZones)) {
            setAccessZonesText(json.data.accessZones.join(", "));
          }
          const rf = json.data.requiredFields || {};
          setPhotoRequired(Boolean(rf.photo_required ?? false));
          setIdRequired(Boolean(rf.id_required ?? false));
          setConsentRequired(Boolean(rf.consent_required ?? true));
          const bt = json.data.badgeTemplate || {};
          setBadgeCompanyLabel(bt.company_label || "OFFICEX");
          setBadgeShowQr(bt.show_qr !== false);
          setBadgeShowPhoto(bt.show_photo !== false);
          setBadgeShowZone(bt.show_zone !== false);
          setBadgeShowBuilding(bt.show_building !== false);
          const nt = json.data.notificationTemplates || {};
          if (nt.visitor_invite) setTplInvite(nt.visitor_invite);
          if (nt.visitor_arrived) setTplArrived(nt.visitor_arrived);
          if (nt.visitor_overstay) setTplOverstay(nt.visitor_overstay);
          if (json.data.retentionDays !== undefined) setRetentionDays(Number(json.data.retentionDays || 365));
          const ch = json.data.notificationChannels || {};
          setEmailAlerts(Boolean(ch.email ?? true));
          setSmsAlerts(Boolean(ch.sms ?? false));
          setWhatsappAlerts(Boolean(ch.whatsapp ?? true));
        }
        if (remRes && remRes.ok) {
          const remJson = await remRes.json();
          if (remJson.success && remJson.data) {
            setReminderPreview({
              alertCount: Number(remJson.data.alertCount || 0),
              smtpConfigured: Boolean(remJson.data.smtpConfigured),
              resolvedRecipients: Array.isArray(remJson.data.resolvedRecipients)
                ? remJson.data.resolvedRecipients
                : [],
            });
          }
        }
      } catch (err) {
        console.error("Failed to load VC settings:", err);
      } finally {
        setLoading(false);
      }
    }
    loadSettings();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg("");
    try {
      const zones = accessZonesText
        .split(",")
        .map((z) => z.trim())
        .filter(Boolean);
      const types = visitorTypesText
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      const alertEmails = alertEmailsText
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);

      const res = await fetch("/api/vc/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          visitorTypes: types,
          accessZones: zones,
          approvalRules: {
            require_host_approval_walkin: requireWalkinApproval,
            require_host_approval_prereg: requirePreregApproval,
            auto_approve_vip: autoApproveVip,
            block_duplicate_visits: blockDuplicates,
            max_visit_hours: maxVisitHours,
            early_arrival_minutes: earlyGraceMins,
            late_arrival_minutes: lateGraceMins,
            enforce_late_arrival: enforceLateArrival,
            early_arrival_mode: earlyArrivalMode,
            watchlist_policy: watchlistPolicy,
            approval_sla_minutes: approvalSlaMins,
            quiet_hours_enabled: quietHoursEnabled,
            quiet_hours_start: quietHoursStart,
            quiet_hours_end: quietHoursEnd,
            snooze_minutes: snoozeMinutes,
            webhook_url: webhookUrl.trim(),
            webhook_secret: webhookSecret.trim(),
            overstay_grace_minutes: overstayGraceMins,
            compliance_reminder_days: reminderLeadDays,
            compliance_alert_emails: alertEmails,
          },
          requiredFields: {
            photo_required: photoRequired,
            id_required: idRequired,
            consent_required: consentRequired,
          },
          badgeTemplate: {
            theme: "light",
            company_label: badgeCompanyLabel.trim() || "OFFICEX",
            show_qr: badgeShowQr,
            show_photo: badgeShowPhoto,
            show_zone: badgeShowZone,
            show_building: badgeShowBuilding,
          },
          notificationChannels: {
            email: emailAlerts,
            sms: smsAlerts,
            whatsapp: whatsappAlerts,
          },
          notificationTemplates: {
            visitor_invite: tplInvite,
            visitor_arrived: tplArrived,
            visitor_overstay: tplOverstay,
          },
          retentionDays,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to save settings");
        return;
      }
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } catch {
      setErrorMsg("Network error saving settings");
    } finally {
      setSaving(false);
    }
  };

  const handleRetentionAction = async (dryRun: boolean) => {
    if (!dryRun && !confirm(`Archive & anonymize closed visitor records older than ${retentionDays} days?`)) {
      return;
    }
    setRetentionLoading(true);
    setRetentionFeedback("");
    setErrorMsg("");
    try {
      const org = typeof window !== "undefined" ? localStorage.getItem("officex_org_id") || "" : "";
      const res = await fetch("/api/vc/settings/retention", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          orgId: org || undefined,
          retentionDays,
          dryRun,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to evaluate retention archival");
        return;
      }
      setRetentionFeedback(json.message || `Evaluated ${json.eligibleCount ?? 0} record(s).`);
    } catch {
      setErrorMsg("Network error running retention policy");
    } finally {
      setRetentionLoading(false);
    }
  };

  const handleSendTestReminder = async () => {
    setSendingReminder(true);
    setReminderFeedback("");
    setErrorMsg("");
    try {
      const customEmails = alertEmailsText
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);
      const res = await fetch("/api/cm/reminders", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          sendTestIfClear: true,
          emails: customEmails.length > 0 ? customEmails : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.message || "Failed to send reminder email");
      } else {
        setReminderFeedback(json.message || "Reminder email dispatched.");
      }
    } catch {
      setErrorMsg("Network error sending reminder email");
    } finally {
      setSendingReminder(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fadeIn">
      {savedNotice && (
        <div className="fixed top-20 right-6 z-50 p-4 rounded-2xl bg-emerald-50 border border-emerald-500/40 text-emerald-800 text-xs font-semibold shadow-2xl flex items-center gap-2 backdrop-blur-md">
          <CheckCircle2 className="w-4 h-4 text-[#0D7B6C]" />
          <span>Policies &amp; rules saved to database.</span>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Link href={isComplianceSettings ? "/vc/compliance" : "/vc/dashboard"} className="hover:text-[#0D7B6C]">
              {isComplianceSettings ? "Compliance" : "Visitor Dashboard"}
            </Link>
            <span>/</span>
            <span className="text-slate-800 font-bold">Settings</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">
            {isComplianceSettings
              ? "Compliance Alert & Reminder Settings"
              : isVisitorSettings
                ? "Visitor Gate Rules & Alerts"
                : "Facility Rules & Policy Configuration"}
          </h1>
          <p className="text-xs text-slate-500">
            {isComplianceSettings
              ? "Configure statutory expiry reminder windows and EHS email recipients."
              : "Configure gate approval workflows, grace windows, access zones, and visitor alert channels."}
          </p>
        </div>

        <button
          type="button"
          disabled={saving || loading}
          onClick={handleSave}
          className="px-5 py-2.5 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs flex items-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          <span>{saving ? "Saving..." : "Save Changes"}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-500/40 text-rose-800 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="p-12 text-center text-slate-500 text-xs">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#0D7B6C] mb-2" />
          Loading organization rules...
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-6">
          {!isComplianceSettings && (
          <div className="p-6 rounded-3xl bg-white border border-slate-200 space-y-4 shadow-sm">
            <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
              <Sliders className="w-4 h-4 text-[#0D7B6C]" />
              <h3 className="text-sm font-extrabold text-slate-900">Turnstile &amp; Visitor Policies</h3>
            </div>

            <div className="space-y-3 text-xs">
              <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                <div>
                  <div className="font-bold text-slate-900">Require Host Approval for Walk-Ins</div>
                  <div className="text-slate-500 mt-0.5">Unscheduled walk-ins wait in Approval Queue until host approves.</div>
                </div>
                <input
                  type="checkbox"
                  checked={requireWalkinApproval}
                  onChange={(e) => setRequireWalkinApproval(e.target.checked)}
                  className="w-4 h-4 accent-blue-600 rounded"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                <div>
                  <div className="font-bold text-slate-900">Require Host Approval for Pre-Registrations</div>
                  <div className="text-slate-500 mt-0.5">Route all pre-registered visits through the Approval Queue.</div>
                </div>
                <input
                  type="checkbox"
                  checked={requirePreregApproval}
                  onChange={(e) => setRequirePreregApproval(e.target.checked)}
                  className="w-4 h-4 accent-blue-600 rounded"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                <div>
                  <div className="font-bold text-slate-900">Auto-Authorize VIP Category Passes</div>
                  <div className="text-slate-500 mt-0.5">Bypass approval queue for visitors designated as VIP.</div>
                </div>
                <input
                  type="checkbox"
                  checked={autoApproveVip}
                  onChange={(e) => setAutoApproveVip(e.target.checked)}
                  className="w-4 h-4 accent-blue-600 rounded"
                />
              </label>

              <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                <div>
                  <div className="font-bold text-slate-900">Block Overlapping Duplicate Visits</div>
                  <div className="text-slate-500 mt-0.5">Reject registration when an overlapping visit already exists for the same mobile.</div>
                </div>
                <input
                  type="checkbox"
                  checked={blockDuplicates}
                  onChange={(e) => setBlockDuplicates(e.target.checked)}
                  className="w-4 h-4 accent-blue-600 rounded"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-900 mb-1">Max Visit Duration (hrs)</div>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={maxVisitHours}
                    onChange={(e) => setMaxVisitHours(parseInt(e.target.value, 10) || 8)}
                    className="w-full bg-white border border-slate-200 text-center py-1.5 rounded-lg text-slate-900 font-mono"
                  />
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-900 mb-1">Early Arrival Grace (min)</div>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={earlyGraceMins}
                    onChange={(e) => setEarlyGraceMins(parseInt(e.target.value, 10) || 30)}
                    className="w-full bg-white border border-slate-200 text-center py-1.5 rounded-lg text-slate-900 font-mono"
                  />
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-900 mb-1">Late Arrival Grace (min)</div>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={lateGraceMins}
                    onChange={(e) => setLateGraceMins(parseInt(e.target.value, 10) || 60)}
                    className="w-full bg-white border border-slate-200 text-center py-1.5 rounded-lg text-slate-900 font-mono"
                  />
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-900 mb-1">Overstay Grace (min)</div>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={overstayGraceMins}
                    onChange={(e) => setOverstayGraceMins(parseInt(e.target.value, 10) || 15)}
                    className="w-full bg-white border border-slate-200 text-center py-1.5 rounded-lg text-slate-900 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <label className="font-bold text-slate-900 block mb-1">Early Arrival Policy (V-009)</label>
                  <select
                    value={earlyArrivalMode}
                    onChange={(e) =>
                      setEarlyArrivalMode(e.target.value === "route_approval" ? "route_approval" : "block")
                    }
                    className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900 font-semibold"
                  >
                    <option value="block">Strict Block Before Grace Window</option>
                    <option value="route_approval">Route Early Arrival To Host Approval</option>
                  </select>
                </div>

                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <label className="font-bold text-slate-900 block mb-1">Watchlist Match Action (BR-V10)</label>
                  <select
                    value={watchlistPolicy}
                    onChange={(e) =>
                      setWatchlistPolicy(e.target.value === "block" ? "block" : "enhanced_approval")
                    }
                    className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900 font-semibold"
                  >
                    <option value="enhanced_approval">Hold &amp; Route For Enhanced Security Approval</option>
                    <option value="block">Hard Block Registration &amp; Check-In Immediately</option>
                  </select>
                </div>
              </div>

              <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                <div>
                  <div className="font-bold text-slate-900">Enforce Late-Arrival Check-In Block (V-010)</div>
                  <div className="text-slate-500 mt-0.5">Block check-in if visitor arrives after the configured late-arrival grace window.</div>
                </div>
                <input
                  type="checkbox"
                  checked={enforceLateArrival}
                  onChange={(e) => setEnforceLateArrival(e.target.checked)}
                  className="w-4 h-4 accent-[#0D7B6C] rounded"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-900 mb-1">Configured Visitor Types (comma-separated)</div>
                  <input
                    type="text"
                    value={visitorTypesText}
                    onChange={(e) => setVisitorTypesText(e.target.value)}
                    className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900"
                  />
                </div>
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-900 mb-1">Configured Access Zones (comma-separated)</div>
                  <input
                    type="text"
                    value={accessZonesText}
                    onChange={(e) => setAccessZonesText(e.target.value)}
                    className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900"
                  />
                </div>
              </div>

              {/* Required Check-In Fields, Badge Template, Notification Templates & Retention (VC-15) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <span className="font-bold text-slate-900">Require Photo (V-013)</span>
                  <input type="checkbox" checked={photoRequired} onChange={(e) => setPhotoRequired(e.target.checked)} className="w-4 h-4 accent-[#0D7B6C]" />
                </label>
                <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <span className="font-bold text-slate-900">Require ID Ref</span>
                  <input type="checkbox" checked={idRequired} onChange={(e) => setIdRequired(e.target.checked)} className="w-4 h-4 accent-[#0D7B6C]" />
                </label>
                <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <span className="font-bold text-slate-900">Require Consent (V-014)</span>
                  <input type="checkbox" checked={consentRequired} onChange={(e) => setConsentRequired(e.target.checked)} className="w-4 h-4 accent-[#0D7B6C]" />
                </label>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="font-bold text-slate-900">Badge Template &amp; Retention Settings (VC-15)</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">Badge Header Label</label>
                    <input
                      type="text"
                      value={badgeCompanyLabel}
                      onChange={(e) => setBadgeCompanyLabel(e.target.value)}
                      className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">Visitor Log Retention (Days)</label>
                    <input
                      type="number"
                      min={30}
                      max={3650}
                      value={retentionDays}
                      onChange={(e) => setRetentionDays(parseInt(e.target.value, 10) || 365)}
                      className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900 font-mono"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-4 pt-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={badgeShowQr} onChange={(e) => setBadgeShowQr(e.target.checked)} className="w-4 h-4 accent-[#0D7B6C]" />
                    <span>Show QR</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={badgeShowPhoto} onChange={(e) => setBadgeShowPhoto(e.target.checked)} className="w-4 h-4 accent-[#0D7B6C]" />
                    <span>Show Photo</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={badgeShowZone} onChange={(e) => setBadgeShowZone(e.target.checked)} className="w-4 h-4 accent-[#0D7B6C]" />
                    <span>Show Zone</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={badgeShowBuilding} onChange={(e) => setBadgeShowBuilding(e.target.checked)} className="w-4 h-4 accent-[#0D7B6C]" />
                    <span>Show Building</span>
                  </label>
                </div>
                <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    Retention archival anonymizes notes on closed visits older than {retentionDays} days (preserves audit history).
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={retentionLoading}
                      onClick={() => handleRetentionAction(true)}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-semibold text-xs cursor-pointer disabled:opacity-50"
                    >
                      {retentionLoading ? "Checking..." : "Preview Eligible"}
                    </button>
                    <button
                      type="button"
                      disabled={retentionLoading}
                      onClick={() => handleRetentionAction(false)}
                      className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                    >
                      Run Retention Archival
                    </button>
                  </div>
                </div>
                {retentionFeedback && (
                  <div className="p-2.5 rounded-xl bg-teal-50 border border-teal-200 text-[#0D7B6C] text-xs font-semibold">
                    {retentionFeedback}
                  </div>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                <div className="font-bold text-slate-900">Notification Templates (VC-15)</div>
                <input
                  type="text"
                  value={tplInvite}
                  onChange={(e) => setTplInvite(e.target.value)}
                  placeholder="Visitor invite template"
                  className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900"
                />
                <input
                  type="text"
                  value={tplArrived}
                  onChange={(e) => setTplArrived(e.target.value)}
                  placeholder="Host arrival notification template"
                  className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900"
                />
                <input
                  type="text"
                  value={tplOverstay}
                  onChange={(e) => setTplOverstay(e.target.value)}
                  placeholder="Overstay escalation template"
                  className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900"
                />
              </div>
            </div>
          </div>
          )}

          {!isVisitorSettings && (
          <div className="p-6 rounded-3xl bg-white border border-slate-200 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#0D7B6C]" />
                <h3 className="text-sm font-extrabold text-slate-900">Statutory Compliance Reminders &amp; Email Alerts</h3>
              </div>
              <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${reminderPreview?.smtpConfigured ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-amber-50 text-amber-700 border-amber-200"}`}>
                {reminderPreview?.smtpConfigured ? "SMTP Live Email Active" : "SMTP Not Configured"}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <label className="font-bold text-slate-900 block mb-1">Reminder Lead Window (Days Before Due)</label>
                <select
                  value={reminderLeadDays}
                  onChange={(e) => setReminderLeadDays(Number(e.target.value) || 30)}
                  className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900 font-semibold"
                >
                  <option value={7}>7 Days Before Expiry</option>
                  <option value={15}>15 Days Before Expiry</option>
                  <option value={30}>30 Days Before Expiry (Recommended)</option>
                  <option value={45}>45 Days Before Expiry</option>
                  <option value={60}>60 Days Before Expiry</option>
                </select>
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                <label className="font-bold text-slate-900 block mb-1">Alert Recipient Emails (comma-separated)</label>
                <input
                  type="text"
                  value={alertEmailsText}
                  onChange={(e) => setAlertEmailsText(e.target.value)}
                  placeholder="ehs@company.com, ops@company.com (plus owner email)"
                  className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
              <div className="text-slate-600">
                Pending dashboard &amp; email alerts right now:{" "}
                <span className="font-bold text-slate-900">{reminderPreview?.alertCount ?? 0}</span>
                {reminderPreview && reminderPreview.resolvedRecipients.length > 0 && (
                  <span className="text-slate-400"> · Sends to: {reminderPreview.resolvedRecipients.join(", ")}</span>
                )}
              </div>

              <button
                type="button"
                disabled={sendingReminder}
                onClick={handleSendTestReminder}
                className="px-4 py-2 rounded-xl bg-[#0D7B6C] hover:bg-[#0A6357] text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {sendingReminder ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{sendingReminder ? "Sending..." : "Send Reminder / Test Email Now"}</span>
              </button>
            </div>

            {reminderFeedback && (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{reminderFeedback}</span>
              </div>
            )}
          </div>
          )}

          <div className="p-6 rounded-3xl bg-white border border-slate-200 space-y-4 shadow-sm">
            <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
              <Bell className="w-4 h-4 text-amber-700" />
              <h3 className="text-sm font-extrabold text-slate-900">Notification Channels</h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                <span className="font-bold text-slate-900">Email Alerts</span>
                <input type="checkbox" checked={emailAlerts} onChange={(e) => setEmailAlerts(e.target.checked)} className="w-4 h-4 accent-blue-600" />
              </label>
              <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                <span className="font-bold text-slate-900">SMS Alerts</span>
                <input type="checkbox" checked={smsAlerts} onChange={(e) => setSmsAlerts(e.target.checked)} className="w-4 h-4 accent-blue-600" />
              </label>
              <label className="flex items-center justify-between p-3.5 rounded-2xl bg-slate-50 border border-slate-200 cursor-pointer">
                <span className="font-bold text-slate-900">WhatsApp Pass</span>
                <input type="checkbox" checked={whatsappAlerts} onChange={(e) => setWhatsappAlerts(e.target.checked)} className="w-4 h-4 accent-blue-600" />
              </label>
            </div>

            {!isComplianceSettings && (
              <div className="pt-3 border-t border-slate-200 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <label className="font-bold text-slate-900 block mb-1">Approval SLA Escalation (min)</label>
                    <input
                      type="number"
                      min={5}
                      max={480}
                      value={approvalSlaMins}
                      onChange={(e) => setApprovalSlaMins(parseInt(e.target.value, 10) || 30)}
                      className="w-full bg-white border border-slate-200 px-3 py-1.5 rounded-lg text-slate-900 font-mono"
                    />
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <label className="font-bold text-slate-900 block mb-1">Quiet Hours Window (Non-Urgent)</label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={quietHoursEnabled}
                        onChange={(e) => setQuietHoursEnabled(e.target.checked)}
                        className="w-4 h-4 accent-[#0D7B6C]"
                      />
                      <input
                        type="time"
                        value={quietHoursStart}
                        onChange={(e) => setQuietHoursStart(e.target.value)}
                        className="bg-white border border-slate-200 px-2 py-1 rounded text-slate-900 text-[11px]"
                      />
                      <span className="text-slate-400">–</span>
                      <input
                        type="time"
                        value={quietHoursEnd}
                        onChange={(e) => setQuietHoursEnd(e.target.value)}
                        className="bg-white border border-slate-200 px-2 py-1 rounded text-slate-900 text-[11px]"
                      />
                    </div>
                  </div>
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                    <label className="font-bold text-slate-900 block mb-1">Alert Snooze Window (min)</label>
                    <input
                      type="number"
                      min={5}
                      max={240}
                      value={snoozeMinutes}
                      onChange={(e) => setSnoozeMinutes(parseInt(e.target.value, 10) || 30)}
                      className="w-full bg-white border border-slate-200 px-3 py-1.5 rounded-lg text-slate-900 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div>
                    <label className="font-bold text-slate-900 block mb-1">Signed Webhook Endpoint URL (Section 12)</label>
                    <input
                      type="url"
                      value={webhookUrl}
                      onChange={(e) => setWebhookUrl(e.target.value)}
                      placeholder="https://your-system.com/webhooks/officex-visitors"
                      className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900 font-mono"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-900 block mb-1">HMAC-SHA256 Signing Secret (X-OfficeX-Signature)</label>
                    <input
                      type="password"
                      value={webhookSecret}
                      onChange={(e) => setWebhookSecret(e.target.value)}
                      placeholder="whsec_..."
                      className="w-full bg-white border border-slate-200 px-3 py-2 rounded-lg text-slate-900 font-mono"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

export default function VisitorComplianceSettingsPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-4xl mx-auto p-8 text-center text-slate-500 text-xs">
          Loading Settings...
        </div>
      }
    >
      <SettingsPageContent />
    </Suspense>
  );
}
