"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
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

export default function VisitorComplianceSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [requireWalkinApproval, setRequireWalkinApproval] = useState(true);
  const [requirePreregApproval, setRequirePreregApproval] = useState(false);
  const [autoApproveVip, setAutoApproveVip] = useState(true);
  const [blockDuplicates, setBlockDuplicates] = useState(false);
  const [maxVisitHours, setMaxVisitHours] = useState(8);
  const [earlyGraceMins, setEarlyGraceMins] = useState(30);
  const [overstayGraceMins, setOverstayGraceMins] = useState(15);
  const [accessZonesText, setAccessZonesText] = useState("Main Lobby, Executive Floors, Meeting Suites, Service Core");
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
          fetch("/api/cm/reminders", { headers }),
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
          setOverstayGraceMins(Number(rules.overstay_grace_minutes ?? 15));
          setReminderLeadDays(Number(rules.compliance_reminder_days ?? 30));
          if (Array.isArray(rules.compliance_alert_emails)) {
            setAlertEmailsText(rules.compliance_alert_emails.join(", "));
          }
          if (Array.isArray(json.data.accessZones)) {
            setAccessZonesText(json.data.accessZones.join(", "));
          }
          const ch = json.data.notificationChannels || {};
          setEmailAlerts(Boolean(ch.email ?? true));
          setSmsAlerts(Boolean(ch.sms ?? false));
          setWhatsappAlerts(Boolean(ch.whatsapp ?? true));
        }
        if (remRes.ok) {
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
      const alertEmails = alertEmailsText
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);

      const res = await fetch("/api/vc/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getClientAuthHeaders() },
        body: JSON.stringify({
          accessZones: zones,
          approvalRules: {
            require_host_approval_walkin: requireWalkinApproval,
            require_host_approval_prereg: requirePreregApproval,
            auto_approve_vip: autoApproveVip,
            block_duplicate_visits: blockDuplicates,
            max_visit_hours: maxVisitHours,
            early_arrival_minutes: earlyGraceMins,
            overstay_grace_minutes: overstayGraceMins,
            compliance_reminder_days: reminderLeadDays,
            compliance_alert_emails: alertEmails,
          },
          notificationChannels: {
            email: emailAlerts,
            sms: smsAlerts,
            whatsapp: whatsappAlerts,
          },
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
            <Link href="/vc/dashboard" className="hover:text-[#0D7B6C]">Dashboard</Link>
            <span>/</span>
            <span className="text-slate-800 font-bold">System Configuration</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 mt-1">Facility Rules &amp; Policy Configuration</h1>
          <p className="text-xs text-slate-500">
            Configure gate approval workflows, grace windows, access zones, and alert channels.
          </p>
        </div>

        <button
          type="button"
          disabled={saving || loading}
          onClick={handleSave}
          className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center gap-2 shadow-lg shadow-blue-600/30 disabled:opacity-50"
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
          <div className="p-6 rounded-3xl bg-white border border-slate-200 space-y-4 shadow-xl">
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
          </div>

          <div className="p-6 rounded-3xl bg-white border border-slate-200 space-y-4 shadow-xl">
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

          <div className="p-6 rounded-3xl bg-white border border-slate-200 space-y-4 shadow-xl">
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
          </div>
        </form>
      )}
    </div>
  );
}
