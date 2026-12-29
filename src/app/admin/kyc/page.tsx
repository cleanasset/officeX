"use client";
import React, { useState, useEffect } from "react";
import { CheckCircle, XCircle, ShieldCheck, Building2, Users, Wrench, Loader2, X, ExternalLink, Download, FileText } from "lucide-react";

type KycTab = "vendors" | "brokers" | "listings" | "leads";

function dataUrlToBlobUrl(url: string): { blobUrl: string; mime: string } | null {
  try {
    if (!url || !url.startsWith("data:")) return null;
    const [header, base64] = url.split(",");
    if (!base64) return null;
    const mimeMatch = header.match(/data:([^;]+);/i);
    const mime = mimeMatch ? mimeMatch[1].toLowerCase() : "application/octet-stream";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: mime });
    return { blobUrl: URL.createObjectURL(blob), mime };
  } catch {
    return null;
  }
}

export default function AdminUnifiedKYCDashboard() {
  const [tab, setTab] = useState<KycTab>("listings");
  const [vendors, setVendors] = useState<any[]>([]);
  const [brokers, setBrokers] = useState<any[]>([]);
  const [listings, setListings] = useState<any[]>([]);
  const [enquiries, setEnquiries] = useState<any[]>([]);
  const [assigningId, setAssigningId] = useState<string | null>(null);
  const [selectedItem, setSelectedItem] = useState<any | null>(null);
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ title: string; url: string; blobUrl: string | null; mime: string } | null>(null);

  function openDocumentPreview(title: string, rawUrl: string) {
    if (!rawUrl) {
      showToast("No document file URL attached.");
      return;
    }
    const converted = dataUrlToBlobUrl(rawUrl);
    if (converted) {
      setPreviewDoc({ title, url: rawUrl, blobUrl: converted.blobUrl, mime: converted.mime });
    } else {
      const lower = rawUrl.toLowerCase();
      const mime = lower.endsWith(".pdf") ? "application/pdf" : "image/*";
      setPreviewDoc({ title, url: rawUrl, blobUrl: null, mime });
    }
  }

  function closeDocumentPreview() {
    if (previewDoc?.blobUrl) {
      try { URL.revokeObjectURL(previewDoc.blobUrl); } catch {}
    }
    setPreviewDoc(null);
  }

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  async function loadAllKyc() {
    setLoading(true);
    try {
      const [vRes, bRes, lRes, eRes] = await Promise.all([
        fetch("/api/admin/marketplace?view=vendors"),
        fetch("/api/admin/marketplace?view=brokers"),
        fetch("/api/admin/marketplace?view=approvals"),
        fetch("/api/admin/marketplace?view=enquiries&limit=100"),
      ]);
      const [vData, bData, lData, eData] = await Promise.all([
        vRes.ok ? vRes.json() : { vendors: [] },
        bRes.ok ? bRes.json() : { brokers: [] },
        lRes.ok ? lRes.json() : { approvals: [] },
        eRes.ok ? eRes.json() : { enquiries: [] },
      ]);
      const vList = Array.isArray(vData.vendors) ? vData.vendors : [];
      const bList = Array.isArray(bData.brokers) ? bData.brokers : [];
      const lList = Array.isArray(lData.approvals) ? lData.approvals : [];
      const eList = Array.isArray(eData.enquiries) ? eData.enquiries : [];
      setVendors(vList);
      setBrokers(bList);
      setListings(lList);
      setEnquiries(eList);

      if (tab === "vendors") {
        setSelectedItem((prev: any) => vList.find((x: any) => x.id === prev?.id) || vList[0] || null);
      } else if (tab === "brokers") {
        setSelectedItem((prev: any) => bList.find((x: any) => x.id === prev?.id) || bList[0] || null);
      } else if (tab === "listings") {
        setSelectedItem((prev: any) => lList.find((x: any) => x.id === prev?.id) || lList[0] || null);
      }
    } catch {
      showToast("Failed to load KYC queues.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAllKyc();
  }, []);

  const approvedBrokers = brokers.filter((b) => b.kycStatus === "approved");

  async function handleAssignLead(enquiryId: string, brokerEmail: string) {
    setAssigningId(enquiryId);
    try {
      const res = await fetch("/api/admin/marketplace", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ view: "assign_lead", id: enquiryId, enquiryId, brokerEmail }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(brokerEmail ? `Lead assigned to ${brokerEmail}.` : "Lead unassigned (Direct Owner · 0% Brokerage).");
        await loadAllKyc();
      } else {
        showToast(data.error || "Lead assignment failed.");
      }
    } finally {
      setAssigningId(null);
    }
  }

  const currentList = tab === "vendors" ? vendors : tab === "brokers" ? brokers : listings;

  async function handleModeration(action: "approve" | "reject" | "revert") {
    if (!selectedItem?.id) return;
    setActionLoading(true);
    try {
      const view =
        tab === "vendors"
          ? "vendor_kyc"
          : tab === "brokers"
          ? "broker_kyc"
          : "moderation";

      const res = await fetch("/api/admin/marketplace", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          view,
          id: selectedItem.id,
          action: action === "reject" && view === "moderation" ? "revert" : action,
          adminNotes: notes.trim() || undefined,
          adminRemarks: notes.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(`KYC ${action.toUpperCase()} completed and saved to PostgreSQL.`);
        setNotes("");
        await loadAllKyc();
      } else {
        showToast(data.error || "Action failed.");
      }
    } catch {
      showToast("Network error performing KYC action.");
    } finally {
      setActionLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-5 font-sans max-w-7xl mx-auto pb-10">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 bg-gray-900 text-white text-xs font-bold px-4 py-3 rounded-xl shadow-2xl flex items-center gap-2">
          <CheckCircle size={16} className="text-emerald-400" />
          <span>{toast}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-black text-gray-900">Unified KYC &amp; Marketplace Moderation</h1>
          <p className="text-xs text-gray-500 mt-0.5">Verify FM Vendors, RERA Brokers, and Commercial Space Host Listings.</p>
        </div>
        <div className="flex gap-2 text-xs font-bold">
          {[
            { id: "listings" as KycTab, label: `P1 · Pending Spaces (${listings.length})`, icon: Building2 },
            { id: "brokers" as KycTab, label: `P1 · Brokers RERA (${brokers.length})`, icon: Users },
            { id: "leads" as KycTab, label: `P1 · Assign Leads (${enquiries.length})`, icon: Users },
            { id: "vendors" as KycTab, label: `P2 · FM Vendors (${vendors.length})`, icon: Wrench },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => {
                  setTab(t.id);
                  setNotes("");
                  const next = t.id === "vendors" ? vendors[0] : t.id === "brokers" ? brokers[0] : listings[0];
                  setSelectedItem(next || null);
                }}
                className={`px-3.5 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer ${
                  tab === t.id ? "bg-[#0F8B7D] text-white" : "bg-white border border-gray-200 text-gray-700"
                }`}
              >
                <Icon size={13} /> {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-gray-500">
          <Loader2 size={18} className="animate-spin text-[#0F8B7D]" /> Loading live KYC applications...
        </div>
      ) : tab === "leads" ? (
        <div className="bg-white rounded-2xl border border-gray-200 overflow-hidden shadow-2xs text-xs">
          <div className="p-4 border-b border-gray-100 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-black text-gray-900">Pillar 1 · Office Marketplace Lead Assignment</h2>
              <p className="text-[11px] text-gray-500">Assign direct enquiries to an approved RERA Broker, or leave as Direct Owner (0% Brokerage).</p>
            </div>
            <span className="text-[11px] font-bold text-[#0F8B7D]">{approvedBrokers.length} Approved Brokers</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-[10px] uppercase font-bold text-gray-400 border-b border-gray-200">
                <tr>
                  <th className="p-3.5 pl-5">Client / Seeker</th>
                  <th className="p-3.5">Property</th>
                  <th className="p-3.5">City</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 pr-5">Assigned Handler</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {enquiries.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="p-10 text-center text-gray-400">No Property Marketplace enquiries yet.</td>
                  </tr>
                ) : enquiries.map((eqRow) => (
                  <tr key={eqRow.id}>
                    <td className="p-3.5 pl-5">
                      <p className="font-bold text-gray-900">{eqRow.companyName || eqRow.seekerName}</p>
                      <p className="text-[11px] text-gray-500">{eqRow.seekerEmail} · {eqRow.seekerPhone}</p>
                    </td>
                    <td className="p-3.5 font-semibold text-gray-800">{eqRow.listingName || "Marketplace Space"}</td>
                    <td className="p-3.5 text-gray-600">{eqRow.city || "—"}</td>
                    <td className="p-3.5 uppercase font-bold text-[10px] text-[#0F8B7D]">{eqRow.status}</td>
                    <td className="p-3.5 pr-5">
                      <select
                        value={eqRow.brokerEmail || ""}
                        disabled={assigningId === eqRow.id}
                        onChange={(e) => handleAssignLead(eqRow.id, e.target.value)}
                        className="px-3 py-1.5 rounded-lg border border-gray-200 bg-slate-50 font-semibold text-xs"
                      >
                        <option value="">Direct Owner (0% Brokerage)</option>
                        {approvedBrokers.map((b) => (
                          <option key={b.id} value={b.email}>
                            {b.companyName || b.contactPerson} ({b.email})
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-6">
          <div className="bg-white rounded-2xl border border-gray-200 p-4 space-y-2.5 max-h-[600px] overflow-y-auto">
            {currentList.length === 0 ? (
              <p className="py-10 text-center text-xs text-gray-400">No applications in this queue.</p>
            ) : (
              currentList.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setSelectedItem(item)}
                  className={`w-full text-left p-4 rounded-xl border transition-all cursor-pointer ${
                    selectedItem?.id === item.id
                      ? "border-[#0F8B7D] bg-teal-50/40"
                      : "border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  <div className="flex justify-between items-center text-xs gap-2">
                    <span className="font-bold text-gray-900 truncate">{item.companyName || item.title}</span>
                    {(() => {
                      const rawSt = String(item.kycStatus || item.status || "").toLowerCase();
                      const isActive = rawSt === "approved" || rawSt === "active";
                      return (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                            isActive
                              ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
                              : rawSt === "rejected"
                              ? "bg-rose-100 text-rose-700"
                              : "bg-amber-50 text-amber-800 border border-amber-200"
                          }`}
                        >
                          {isActive ? "ACTIVE" : rawSt.replace(/_/g, " ")}
                        </span>
                      );
                    })()}
                  </div>
                  <p className="text-[11px] text-gray-500 mt-1 truncate">
                    {item.email || item.requesterName || item.details}
                  </p>
                </button>
              ))
            )}
          </div>

          <div className="bg-white rounded-2xl border border-gray-200 p-6 space-y-5">
            {!selectedItem ? (
              <div className="py-16 text-center text-xs text-gray-400">Select an application from the left queue to inspect credentials.</div>
            ) : (
              <>
                <div className="flex items-start justify-between border-b border-gray-100 pb-4">
                  <div>
                    <h2 className="text-lg font-black text-gray-900">{selectedItem.companyName || selectedItem.title}</h2>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {selectedItem.contactPerson || selectedItem.requesterName || "Applicant"} · {selectedItem.email || selectedItem.details || ""}
                    </p>
                  </div>
                  {(() => {
                    const rawSt = String(selectedItem.kycStatus || selectedItem.status || "").toLowerCase();
                    const isActive = rawSt === "approved" || rawSt === "active";
                    return (
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-bold uppercase border ${
                          isActive
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : rawSt === "rejected"
                            ? "bg-rose-50 text-rose-700 border-rose-200"
                            : "bg-amber-50 text-amber-800 border-amber-200"
                        }`}
                      >
                        {isActive ? "● ACTIVE · APPROVED" : rawSt.replace(/_/g, " ")}
                      </span>
                    );
                  })()}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-xs bg-slate-50 rounded-2xl p-4 border border-slate-200">
                  {selectedItem.gstin !== undefined && (
                    <div>
                      <span className="text-[10px] font-bold text-gray-400 uppercase block">GSTIN</span>
                      <span className="font-mono font-bold text-gray-900">{selectedItem.gstin || "—"}</span>
                    </div>
                  )}
                  {selectedItem.pan !== undefined && (
                    <div>
                      <span className="text-[10px] font-bold text-gray-400 uppercase block">PAN</span>
                      <span className="font-mono font-bold text-gray-900">{selectedItem.pan || "—"}</span>
                    </div>
                  )}
                  {selectedItem.reraRegistrationNo !== undefined && (
                    <div>
                      <span className="text-[10px] font-bold text-gray-400 uppercase block">RERA NO</span>
                      <span className="font-mono font-bold text-gray-900">{selectedItem.reraRegistrationNo || "Exempt"}</span>
                    </div>
                  )}
                  {selectedItem.bankAccountLast4 !== undefined && (
                    <div>
                      <span className="text-[10px] font-bold text-gray-400 uppercase block">BANK / IFSC</span>
                      <span className="font-mono font-bold text-gray-900">
                        {selectedItem.bankAccountLast4 ? `*${selectedItem.bankAccountLast4} · ${selectedItem.bankIfsc || ""}` : "—"}
                      </span>
                    </div>
                  )}
                  {Array.isArray(selectedItem.categories) && (
                    <div>
                      <span className="text-[10px] font-bold text-gray-400 uppercase block">TRADES</span>
                      <span className="font-semibold text-gray-800">{selectedItem.categories.join(", ")}</span>
                    </div>
                  )}
                  {(Array.isArray(selectedItem.operatingCities) || Array.isArray(selectedItem.citiesServed)) && (
                    <div>
                      <span className="text-[10px] font-bold text-gray-400 uppercase block">CITIES</span>
                      <span className="font-semibold text-gray-800">
                        {(selectedItem.operatingCities?.length ? selectedItem.operatingCities : selectedItem.citiesServed || []).join(", ") || "—"}
                      </span>
                    </div>
                  )}
                  {Array.isArray(selectedItem.docUrls) && selectedItem.docUrls.length > 0 && (
                    <div className="col-span-2 sm:col-span-3 pt-2 border-t border-slate-200 flex flex-wrap gap-2">
                      <span className="w-full text-[10px] font-bold text-gray-400 uppercase">UPLOADED CERTIFICATES (CLICK TO PREVIEW)</span>
                      {selectedItem.docUrls.map((d: any, idx: number) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => openDocumentPreview(`${d.type || "Document"}${d.number ? ` (${d.number})` : ""}`, d.url)}
                          className="px-3 py-1.5 rounded-lg bg-teal-50 border border-teal-200 text-teal-800 font-bold text-[11px] hover:bg-teal-100 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <FileText size={12} />
                          <span>{d.type || "Document"}{d.number ? ` (${d.number})` : ""}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {tab === "listings" && (
                    <div className="col-span-2 sm:col-span-3 pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-bold text-gray-400 uppercase block">
                          HOST ROLE · OWNERSHIP / SUB-LEASE NOC PROOF
                        </span>
                        <span className="font-semibold text-gray-800">
                          {selectedItem.requesterRole || "Space Host"}
                          {selectedItem.ownerEmail ? ` · ${selectedItem.ownerEmail}` : ""}
                        </span>
                      </div>
                      {selectedItem.complianceDocs?.ownershipDoc?.dataUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            openDocumentPreview(
                              selectedItem.complianceDocs.ownershipDoc.fileName || "Ownership Proof",
                              selectedItem.complianceDocs.ownershipDoc.dataUrl
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold text-[11px] hover:bg-emerald-100 inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <FileText size={12} /> View Proof: {selectedItem.complianceDocs.ownershipDoc.fileName}
                        </button>
                      ) : (
                        <span className="px-3 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[11px]">
                          ⚠ No Proof Document Attached
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1.5">ADMIN REVIEWER NOTES / REJECTION REASON</label>
                  <textarea
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Enter verification audit notes or requested corrections..."
                    className="w-full px-4 py-2.5 rounded-xl border border-gray-200 text-xs h-20 resize-none"
                  />
                </div>

                {(() => {
                  const rawSt = String(selectedItem.kycStatus || selectedItem.status || "").toLowerCase();
                  const isActive = rawSt === "approved" || rawSt === "active";
                  return isActive ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                      <div className="flex items-center gap-2 text-xs text-emerald-900">
                        <CheckCircle size={18} className="text-emerald-600 shrink-0" />
                        <span>
                          <b>Active &amp; Verified.</b> This {tab === "brokers" ? "broker can pitch spaces, register leads, and receive Round-Robin leads" : tab === "vendors" ? "vendor is active for RFQs" : "property is live on the Marketplace"}.
                        </span>
                      </div>
                      <button
                        disabled={actionLoading}
                        onClick={() => handleModeration("reject")}
                        className="px-4 py-2 rounded-xl border border-rose-200 bg-white text-rose-700 text-xs font-bold hover:bg-rose-50 flex items-center gap-1.5 cursor-pointer"
                      >
                        <XCircle size={13} /> {tab === "listings" ? "Revert Listing" : "Revoke / Reject KYC"}
                      </button>
                    </div>
                  ) : (
                    <div className="flex justify-end gap-3">
                      <button
                        disabled={actionLoading}
                        onClick={() => handleModeration("reject")}
                        className="px-5 py-2.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-xs font-bold hover:bg-rose-100 flex items-center gap-1.5 cursor-pointer"
                      >
                        <XCircle size={14} /> {tab === "listings" ? "Revert for Changes" : "Reject KYC"}
                      </button>
                      <button
                        disabled={actionLoading}
                        onClick={() => handleModeration("approve")}
                        className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-[#0D7A6E] text-white text-xs font-bold shadow-md flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldCheck size={14} /> {actionLoading ? "Saving..." : "Approve & Activate"}
                      </button>
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        </div>
      )}

      {/* Document Preview Modal (safe Blob URL for PDFs & Images) */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={closeDocumentPreview}
        >
          <div
            className="bg-white rounded-2xl border border-gray-200 max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <FileText size={16} className="text-teal-400 shrink-0" />
                <span className="font-bold text-sm truncate">{previewDoc.title}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-xs">
                <a
                  href={previewDoc.blobUrl || previewDoc.url}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 font-bold inline-flex items-center gap-1"
                >
                  <ExternalLink size={12} /> Open
                </a>
                <a
                  href={previewDoc.blobUrl || previewDoc.url}
                  download={previewDoc.title.replace(/[^a-z0-9._-]+/gi, "_")}
                  className="px-3 py-1.5 rounded-lg bg-[#0F8B7D] hover:bg-[#0D7A6E] font-bold inline-flex items-center gap-1"
                >
                  <Download size={12} /> Download
                </a>
                <button
                  type="button"
                  onClick={closeDocumentPreview}
                  className="p-1.5 rounded-lg hover:bg-white/10 cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="flex-1 bg-slate-100 p-4 overflow-auto flex items-center justify-center min-h-[420px]">
              {previewDoc.mime.includes("pdf") ? (
                <iframe
                  src={previewDoc.blobUrl || previewDoc.url}
                  title={previewDoc.title}
                  className="w-full h-[70vh] rounded-xl border border-gray-200 bg-white"
                />
              ) : (
                <img
                  src={previewDoc.blobUrl || previewDoc.url}
                  alt={previewDoc.title}
                  className="max-w-full max-h-[70vh] object-contain rounded-xl border border-gray-200 bg-white shadow-sm"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
