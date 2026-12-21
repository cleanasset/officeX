import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { marketplaceBookings, marketplaceOwners } from "@/db/marketplace-schema";
import { eq, or } from "drizzle-orm";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function escHtml(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: "Invalid booking ID" }, { status: 400 });
    }

    const [booking] = await db
      .select()
      .from(marketplaceBookings)
      .where(eq(marketplaceBookings.id, id))
      .limit(1);

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    const { searchParams } = new URL(request.url);
    const codeParam = String(searchParams.get("code") || "").trim();
    const hasPassToken =
      Boolean(codeParam && booking.passCode && codeParam === booking.passCode && booking.paymentStatus === "paid");

    let authorized = hasPassToken;
    if (!authorized && isAuthenticated(request)) {
      const auth = getAuthContext(request);
      if (auth.role === "super_admin" || auth.isSuperAdmin) {
        authorized = true;
      } else if (
        (auth.userId && booking.userId === auth.userId) ||
        (auth.userEmail && booking.seekerEmail === auth.userEmail.trim().toLowerCase())
      ) {
        authorized = true;
      } else if (booking.marketplaceOwnerId) {
        const ownerConds = [];
        if (auth.userId && UUID_RE.test(auth.userId)) {
          ownerConds.push(eq(marketplaceOwners.userId, auth.userId));
        }
        if (auth.userEmail) {
          ownerConds.push(eq(marketplaceOwners.email, auth.userEmail.trim().toLowerCase()));
        }
        if (ownerConds.length > 0) {
          const owners = await db
            .select({ id: marketplaceOwners.id })
            .from(marketplaceOwners)
            .where(ownerConds.length === 1 ? ownerConds[0] : or(...ownerConds));
          if (owners.some((o) => o.id === booking.marketplaceOwnerId)) {
            authorized = true;
          }
        }
      }
    }

    if (!authorized) {
      return NextResponse.json(
        { error: "Unauthorized to access this workspace pass." },
        { status: 403 }
      );
    }

    const typeLabel =
      booking.bookingType === "meeting_room"
        ? "Meeting Room Booking"
        : booking.bookingType === "virtual_office"
        ? "Virtual Office Plan"
        : "Instant Day Pass";

    const isPaid = booking.paymentStatus === "paid";
    const watermark = isPaid ? "" : `<div class="watermark">PAYMENT PENDING / NOT VALID FOR ENTRY</div>`;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>OfficeX Pass - ${escHtml(booking.bookingCode)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; padding: 32px; margin: 0; }
    .card { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 16px; overflow: hidden; position: relative; box-shadow: 0 10px 30px rgba(15,23,42,0.06); }
    .header { background: #0f766e; color: #fff; padding: 24px 32px; display: flex; justify-content: space-between; align-items: center; }
    .badge { background: rgba(255,255,255,0.2); padding: 6px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
    .body { padding: 28px 32px; }
    .pass-box { background: #f0fdfa; border: 2px dashed #0d9488; border-radius: 12px; padding: 18px 24px; display: flex; justify-content: space-between; align-items: center; margin-bottom: 24px; }
    .pass-code { font-family: ui-monospace, monospace; font-size: 24px; font-weight: 800; color: #0f766e; letter-spacing: 0.08em; }
    .grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; margin-bottom: 24px; }
    .label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; font-weight: 700; margin-bottom: 4px; }
    .val { font-size: 14px; font-weight: 600; color: #0f172a; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 14px; }
    th, td { padding: 10px 8px; border-bottom: 1px solid #e2e8f0; text-align: left; }
    .right { text-align: right; }
    .total { font-weight: 800; font-size: 16px; color: #0f766e; }
    .watermark { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 28px; font-weight: 900; color: rgba(225, 29, 72, 0.16); transform: rotate(-18deg); pointer-events: none; }
    .actions { max-width: 720px; margin: 16px auto 0; text-align: right; }
    .btn { background: #0f172a; color: #fff; border: none; padding: 10px 18px; border-radius: 8px; font-weight: 600; cursor: pointer; }
    @media print { .actions { display: none; } body { background: #fff; padding: 0; } .card { box-shadow: none; } }
  </style>
</head>
<body>
  <div class="card">
    ${watermark}
    <div class="header">
      <div>
        <div style="font-size:12px;opacity:0.85;font-weight:600;">OFFICEX MARKETPLACE</div>
        <h1 style="margin:4px 0 0;font-size:22px;">${escHtml(typeLabel)} & GST Receipt</h1>
      </div>
      <span class="badge">${escHtml(booking.bookingStatus)}</span>
    </div>
    <div class="body">
      <div class="pass-box">
        <div>
          <div class="label">Entry Verification Code</div>
          <div class="pass-code">${escHtml(booking.passCode || "UNPAID")}</div>
        </div>
        <div style="text-align:right">
          <div class="label">Booking Reference</div>
          <div class="val">${escHtml(booking.bookingCode)}</div>
        </div>
      </div>

      <div class="grid">
        <div>
          <div class="label">Workspace</div>
          <div class="val">${escHtml(booking.listingName)}${booking.city ? ` (${escHtml(booking.city)})` : ""}</div>
        </div>
        <div>
          <div class="label">Date & Time</div>
          <div class="val">${escHtml(booking.bookingDate)}${booking.startTime ? ` · ${escHtml(booking.startTime)}${booking.endTime ? ` - ${escHtml(booking.endTime)}` : ""}` : ""}</div>
        </div>
        <div>
          <div class="label">Member Name</div>
          <div class="val">${escHtml(booking.seekerName)}${booking.companyName ? ` (${escHtml(booking.companyName)})` : ""}</div>
        </div>
        <div>
          <div class="label">Contact</div>
          <div class="val">${escHtml(booking.seekerEmail)} · ${escHtml(booking.seekerPhone)}</div>
        </div>
      </div>

      <table>
        <thead>
          <tr><th>Description</th><th class="right">Qty</th><th class="right">Unit Rate</th><th class="right">Amount</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>${escHtml(typeLabel)} — ${escHtml(booking.listingName)}</td>
            <td class="right">${escHtml(booking.quantity)}</td>
            <td class="right">INR ${Number(booking.unitPriceInr || 0).toLocaleString("en-IN")}</td>
            <td class="right">INR ${Number(booking.subtotalInr || 0).toLocaleString("en-IN")}</td>
          </tr>
          <tr>
            <td colspan="3">GST @ 18%</td>
            <td class="right">INR ${Number(booking.gstInr || 0).toLocaleString("en-IN")}</td>
          </tr>
          <tr>
            <td colspan="3" class="total">Total Paid (${escHtml(booking.paymentStatus.toUpperCase())})</td>
            <td class="right total">INR ${Number(booking.totalInr || 0).toLocaleString("en-IN")}</td>
          </tr>
        </tbody>
      </table>
      ${booking.razorpayPaymentId ? `<p style="margin-top:16px;font-size:12px;color:#64748b;">Razorpay Payment ID: <strong>${escHtml(booking.razorpayPaymentId)}</strong></p>` : ""}
    </div>
  </div>
  <div class="actions"><button class="btn" onclick="window.print()">Print / Save PDF Pass</button></div>
</body>
</html>`;

    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("Booking pass GET error:", error);
    return NextResponse.json({ error: "Failed to render booking pass" }, { status: 500 });
  }
}
