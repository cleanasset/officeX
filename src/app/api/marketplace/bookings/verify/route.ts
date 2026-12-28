import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { marketplaceBookings } from "@/db/marketplace-schema";
import { and, eq, ne } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { verifyRazorpayTransaction } from "@/lib/subscription-billing";
import { sendMarketplaceEventEmail } from "@/lib/email-service";
import { getCanonicalAppUrl } from "@/lib/app-url";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: NextRequest) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const bookingId = body.bookingId ? String(body.bookingId).trim() : "";
    const orderId = String(body.razorpay_order_id || "").trim();
    const paymentId = String(body.razorpay_payment_id || "").trim();
    const signature = String(body.razorpay_signature || "").trim();

    if (!orderId || !paymentId || !signature) {
      return NextResponse.json(
        { error: "razorpay_order_id, razorpay_payment_id, and razorpay_signature are required." },
        { status: 400 }
      );
    }

    let booking: any = null;
    if (bookingId && UUID_RE.test(bookingId)) {
      const [row] = await db
        .select()
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.id, bookingId))
        .limit(1);
      if (row) booking = row;
    }
    if (!booking) {
      const [row] = await db
        .select()
        .from(marketplaceBookings)
        .where(eq(marketplaceBookings.razorpayOrderId, orderId))
        .limit(1);
      if (row) booking = row;
    }

    if (!booking) {
      return NextResponse.json({ error: "Booking record not found." }, { status: 404 });
    }

    if (booking.razorpayOrderId && booking.razorpayOrderId !== orderId) {
      return NextResponse.json(
        { error: "Submitted Razorpay order ID does not match this booking." },
        { status: 400 }
      );
    }

    const [dup] = await db
      .select({ id: marketplaceBookings.id })
      .from(marketplaceBookings)
      .where(
        and(
          eq(marketplaceBookings.razorpayPaymentId, paymentId),
          ne(marketplaceBookings.id, booking.id)
        )
      )
      .limit(1);
    if (dup) {
      return NextResponse.json(
        { error: "Payment ID has already been applied to another booking." },
        { status: 409 }
      );
    }

    const minAmountPaise = Math.max(100, Math.round(Number(booking.totalInr || 0) * 100));
    const verification = await verifyRazorpayTransaction({
      orderId,
      paymentId,
      signature,
      minAmountPaise,
    });

    if (!verification.verified) {
      await db
        .update(marketplaceBookings)
        .set({
          paymentStatus: "failed",
          updatedAt: new Date(),
        })
        .where(eq(marketplaceBookings.id, booking.id));

      return NextResponse.json(
        { error: verification.error || "Payment signature or capture verification failed." },
        { status: 400 }
      );
    }

    const passCode =
      booking.passCode || `OXPASS-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;

    const [updated] = await db
      .update(marketplaceBookings)
      .set({
        paymentStatus: "paid",
        bookingStatus: "confirmed",
        razorpayPaymentId: paymentId,
        razorpaySignature: signature,
        passCode,
        updatedAt: new Date(),
      })
      .where(eq(marketplaceBookings.id, booking.id))
      .returning();

    const passUrl = `/api/marketplace/bookings/${updated.id}/pass?code=${encodeURIComponent(passCode)}`;
    const fullPassUrl = `${getCanonicalAppUrl()}${passUrl}`;

    // Non-blocking booking confirmation email
    if (updated.seekerEmail) {
      sendMarketplaceEventEmail({
        to: updated.seekerEmail,
        subject: `Booking Confirmed: ${updated.listingName} (${passCode})`,
        headline: "Your OfficeX Workspace Booking is Confirmed",
        bodyText: `Hi ${updated.seekerName || "there"},\n\nBooking Code: ${updated.bookingCode}\nSpace: ${updated.listingName}\nDate: ${updated.bookingDate}\nPass Code: ${passCode}\nAmount Paid: ₹${Number(updated.totalInr || 0).toLocaleString("en-IN")}`,
        ctaLabel: "View Digital Pass",
        ctaUrl: fullPassUrl,
      }).catch(() => {});
    }

    return NextResponse.json({
      success: true,
      booking: updated,
      passCode,
      passUrl,
      message: "Booking confirmed and workspace pass issued.",
    });
  } catch (error) {
    console.error("Marketplace bookings verify error:", error);
    return NextResponse.json({ error: "Failed to verify booking payment." }, { status: 500 });
  }
}
