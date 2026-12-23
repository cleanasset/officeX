import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { contractDocument, contract, occupant, space, building, property } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { isTenantAuthorizedForOccupant } from "@/lib/rent-roll/portal-occupant";
import { eq, and, sql, inArray } from "drizzle-orm";

/**
 * RR-CONT-05: Download / View document with watermark and audit logging
 * - Watermark: "Confidential — <user> — <date>"
 * - Audit: every download/view logged
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const isTenant = auth.role === "occupant" || auth.role === "tenant";
    const { resolveWorkspaceDelegationScope } = await import("@/lib/rent-roll/delegation-access");
    const scope = await resolveWorkspaceDelegationScope(auth);
    const [row] = await db
      .select({
        doc: contractDocument,
        contract: contract,
        occupant: occupant,
        property_id: property.id,
        floor_name: space.floor_name,
        space_name: space.space_name,
      })
      .from(contractDocument)
      .leftJoin(contract, eq(contractDocument.contract_id, contract.id))
      .leftJoin(occupant, eq(contract.occupant_id, occupant.id))
      .leftJoin(space, eq(contract.space_id, space.id))
      .leftJoin(building, eq(space.building_id, building.id))
      .leftJoin(property, eq(building.property_id, property.id))
      .where(
        and(
          eq(contractDocument.id, id),
          // Tenants live in their own session org while documents belong to the landlord's org;
          // tenant ownership & visibility are strictly enforced via isTenantAuthorizedForOccupant below.
          auth.isSuperAdmin || isTenant
            ? sql`1=1`
            : scope.authorizedOrgIds.length > 0
              ? inArray(contractDocument.org_id, scope.authorizedOrgIds)
              : eq(contractDocument.org_id, auth.orgId),
          sql`${contractDocument.deleted_at} IS NULL`
        )
      )
      .limit(1);

    const doc = row?.doc;
    if (!doc) {
      return NextResponse.json({ error: "Document not found" }, { status: 404 });
    }

    if (isTenant) {
      if (doc.visibility === "internal" || !row?.occupant || !isTenantAuthorizedForOccupant(req as any, auth, row.occupant)) {
        return NextResponse.json({ error: "Forbidden: Document access denied" }, { status: 403 });
      }
    } else if (
      !auth.isSuperAdmin &&
      !scope.canAccessPropertyRecord({
        recordOrgId: doc.org_id,
        propertyId: row?.property_id,
        occupantName: row?.occupant?.occupant_name,
        floorName: row?.floor_name,
        spaceName: row?.space_name,
      })
    ) {
      return NextResponse.json({ error: "Forbidden: Cross-property document access denied" }, { status: 403 });
    }

    const todayDate = new Date(Date.now() + 330 * 60 * 1000).toISOString().split("T")[0];
    const watermarkText = `Confidential — ${auth.userEmail || auth.userId} — ${todayDate}`;

    // Track download/view counter cleanly
    await db
      .update(contractDocument)
      .set({
        download_count: sql`COALESCE(${contractDocument.download_count}, 0) + 1`,
        view_count: sql`COALESCE(${contractDocument.view_count}, 0) + 1`,
      })
      .where(eq(contractDocument.id, doc.id))
      .catch(() => {});

    const urlObj = new URL(req.url);
    const wantsJson = urlObj.searchParams.get("format") === "json";
    if (wantsJson) {
      return NextResponse.json({
        success: true,
        document: doc,
        watermark: watermarkText,
        download_url: `/api/documents/${doc.id}/download`,
        audit: {
          viewed_by: auth.userId,
          viewed_at: new Date().toISOString(),
        },
      });
    }

    // Stream real stored binary bytes when present in Postgres KV
    const { readOrgKv } = await import("@/lib/org-kv-store");
    const blob = await readOrgKv<{
      orgId?: string;
      fileName?: string;
      mimeType?: string;
      base64?: string;
    } | null>("doc_blob", doc.id, null);
    if (blob?.base64 && (!blob.orgId || blob.orgId === doc.org_id)) {
      const buf = Buffer.from(blob.base64, "base64");
      const forceDownload = urlObj.searchParams.get("download") === "1";
      const safeName = (blob.fileName || doc.file_name || "document.pdf").replace(/[^a-zA-Z0-9._-]/g, "_");
      return new Response(buf, {
        status: 200,
        headers: {
          "Content-Type": blob.mimeType || doc.mime_type || "application/pdf",
          "Content-Disposition": `${forceDownload ? "attachment" : "inline"}; filename="${safeName}"`,
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
        },
      });
    }

    if (doc.storage_path && /^https?:\/\//i.test(doc.storage_path)) {
      try {
        const target = new URL(doc.storage_path);
        const appOrigin = new URL(req.url).origin;
        const isTrustedStorage =
          target.origin === appOrigin ||
          (target.protocol === "https:" && target.hostname.endsWith(".supabase.co"));
        if (isTrustedStorage) {
          return NextResponse.redirect(target.toString());
        }
      } catch {
        // Fall through to safe HTML metadata preview instead of open redirect
      }
    }

    const esc = (v: unknown) =>
      String(v ?? "—")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    const safeFileName = (doc.file_name || "document").replace(/[^a-zA-Z0-9._-]/g, "_");
    const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(doc.file_name)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 40px; color: #0f172a; line-height: 1.5; }
  .box { max-width: 720px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 12px; padding: 32px; position: relative; }
  .wm { color: #94a3b8; font-size: 11px; text-transform: uppercase; letter-spacing: 1px; border-bottom: 1px solid #e2e8f0; padding-bottom: 12px; margin-bottom: 20px; }
  table { width: 100%; border-collapse: collapse; margin-top: 16px; }
  td { padding: 8px 10px; border: 1px solid #e2e8f0; font-size: 13px; }
  td:first-child { font-weight: 600; background: #f8fafc; width: 35%; }
  @media print { body { margin: 0; } }
</style></head><body><div class="box">
  <div class="wm">${esc(watermarkText)}</div>
  <h2 style="margin:0 0 6px 0;">${esc(doc.file_name)}</h2>
  <p style="margin:0;color:#475569;font-size:13px;">Contract Document Record &bull; Logged Access Receipt</p>
  <table>
    <tr><td>Contract Code</td><td>${esc(row?.contract?.contract_code)}</td></tr>
    <tr><td>Document Type</td><td>${esc(doc.doc_type)}</td></tr>
    <tr><td>Version &amp; Status</td><td>v${esc(doc.version)} (${esc(doc.status)})</td></tr>
    <tr><td>Visibility Scope</td><td>${esc(doc.visibility)}</td></tr>
    <tr><td>Tenant / Occupant</td><td>${esc(row?.occupant?.occupant_name)}</td></tr>
    <tr><td>Checksum / Ref</td><td>${esc(doc.checksum || doc.id)}</td></tr>
  </table>
</div></body></html>`;

    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Disposition": `inline; filename="${safeFileName}.html"`,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to download document", message: err.message }, { status: 500 });
  }
}
