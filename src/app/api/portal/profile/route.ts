import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { occupant, task } from "@/db/rent-roll-schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  parseJsonMeta,
  resolvePortalOccupant,
} from "@/lib/rent-roll/portal-occupant";
import { eq, and, sql } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { searchParams } = new URL(req.url);
    const requestedOccupantId = searchParams.get("occupant_id");

    const resolved = await resolvePortalOccupant(req, auth, {
      requestedOccupantId,
    });
    if (resolved.forbidden) {
      return NextResponse.json({ error: "Access denied to requested occupant profile" }, { status: 403 });
    }
    const occupantId = resolved.occupantId;

    if (!occupantId) {
      return NextResponse.json({ success: true, profile: null });
    }

    const [occ] = await db
      .select()
      .from(occupant)
      .where(and(eq(occupant.id, occupantId), sql`${occupant.deleted_at} IS NULL`));

    if (!occ) {
      return NextResponse.json({ error: "Occupant not found" }, { status: 404 });
    }

    // Derive real contacts & metadata from occupant + source_row_id
    const occMeta = parseJsonMeta(occ.source_row_id);
    const legalName = occMeta.legal_name || occ.occupant_name || "Corporate Tenant";
    const tradeName = occMeta.trade_name || occ.occupant_name || legalName;
    const primaryName = occMeta.signatory_name || legalName;
    const primaryDesignation = occMeta.signatory_designation || "Authorized Representative / Signatory";

    const contacts: any[] = [
      {
        id: "c-1",
        name: primaryName,
        designation: primaryDesignation,
        email: occ.email || "",
        phone: occ.phone || "",
        role: "primary_billing",
        receives_invoices: true,
      },
    ];

    if (occMeta.alt_contact_name || occMeta.alt_contact_phone) {
      contacts.push({
        id: "c-2",
        name: occMeta.alt_contact_name || "Alternate Representative",
        designation: "Alternate Contact / Operations",
        email: occ.email || "",
        phone: occMeta.alt_contact_phone || "",
        role: "operations_contact",
        receives_invoices: false,
      });
    }

    const notificationPreferences = {
      email: true, // mandatory for invoices per spec
      whatsapp: occMeta.whatsapp_enabled !== false,
      sms: false,
    };

    return NextResponse.json({
      success: true,
      profile: {
        id: occ.id,
        occupant_code: occ.occupant_code,
        occupant_name: legalName,
        legal_name: legalName,
        trade_name: tradeName,
        cin_number: occMeta.cin_number || occMeta.cin || null,
        occupant_type: occ.occupant_type,
        pan_number: occ.pan_number,
        gst_number: occ.gst_number,
        address: occ.address,
        city: occ.city || occMeta.city || null,
        state: occ.state || occMeta.state || null,
        postal_code: occ.postal_code || occMeta.postal_code || occMeta.pincode || null,
        industry_sector: occ.industry_sector || occMeta.industry_type || null,
        contacts: contacts,
        notification_preferences: notificationPreferences,
      },
    });
  } catch (err: any) {
    console.error("GET /api/portal/profile error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { validateCsrf } = await import("@/lib/csrf");
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await req.json();
    const { occupant_id, email, phone, requested_gstin_change, whatsapp_enabled } = body;

    if (!occupant_id) {
      return NextResponse.json({ error: "Occupant ID required" }, { status: 400 });
    }

    const resolved = await resolvePortalOccupant(req, auth, {
      requestedOccupantId: occupant_id,
    });
    if (resolved.forbidden || !resolved.occupant) {
      return NextResponse.json({ error: "Access denied to update this occupant profile" }, { status: 403 });
    }

    const targetOrgId = resolved.occupant.org_id;

    // Direct updates allowed for contact email, phone, and WhatsApp notification toggle in source_row_id JSON
    const updateData: any = { updated_at: new Date() };
    if (email) updateData.email = email;
    if (phone) updateData.phone = phone;
    if (typeof whatsapp_enabled === "boolean") {
      const prevMeta = parseJsonMeta(resolved.occupant.source_row_id);
      updateData.source_row_id = JSON.stringify({
        ...prevMeta,
        whatsapp_enabled,
      });
    }

    await db
      .update(occupant)
      .set(updateData)
      .where(and(eq(occupant.id, resolved.occupant.id), eq(occupant.org_id, targetOrgId)));

    // Per §T-08: "Changes to GSTIN or billing address are requests to Finance (not direct edits)."
    let requestNote = null;
    if (requested_gstin_change) {
      requestNote = `Change request for GSTIN (${requested_gstin_change}) submitted to Landlord Finance for legal validation.`;
      // Create workflow task for Finance team
      try {
        await db.insert(task).values({
          org_id: targetOrgId,
          client_account_id: auth.clientAccountId || targetOrgId,
          task_type: "dispute_followup",
          title: `GSTIN Change Request from Occupant`,
          description: `Occupant requested GSTIN update to: ${requested_gstin_change}`,
          status: "pending",
          priority: "high",
        });
      } catch (e) {
        // Safe task creation
      }
    }

    return NextResponse.json({
      success: true,
      message: requestNote || "Profile updated successfully",
    });
  } catch (err: any) {
    console.error("PATCH /api/portal/profile error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}
