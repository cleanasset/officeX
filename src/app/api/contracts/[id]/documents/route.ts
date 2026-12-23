import { isValidUuid } from "@/lib/rent-roll/uuid";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { contract, contractDocument } from "@/db/schema";
import { validateRequiredFields } from "@/db/validation";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { eq, and, sql, desc } from "drizzle-orm";

/**
 * RR-CONT-05, §S-23: Contract Documents Repository
 * - List documents
 * - Upload new version: keeps all historical versions; only one current per type except "other"
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const isTenant = auth.role === "occupant" || auth.role === "tenant";
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const docs = await db
      .select()
      .from(contractDocument)
      .where(
        and(
          eq(contractDocument.contract_id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : (await (async () => {
                const { resolveWorkspaceDelegationScope } = await import("@/lib/rent-roll/delegation-access");
                const { inArray } = await import("drizzle-orm");
                const scope = await resolveWorkspaceDelegationScope(auth);
                return scope.authorizedOrgIds.length > 0
                  ? inArray(contractDocument.org_id, scope.authorizedOrgIds)
                  : eq(contractDocument.org_id, auth.orgId);
              })()),
          isTenant ? sql`${contractDocument.visibility} != 'internal'` : sql`1=1`,
          sql`${contractDocument.deleted_at} IS NULL`
        )
      )
      .orderBy(desc(contractDocument.version), desc(contractDocument.created_at));

    return NextResponse.json({ success: true, data: docs });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to fetch documents", message: err.message }, { status: 500 });
  }
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const ALLOWED_DOC_UPLOAD_ROLES = new Set([
      "owner",
      "org_admin",
      "owner_principal",
      "client_principal",
      "asset_manager",
      "property_manager",
      "leasing_manager",
      "finance_manager",
      "finance_checker",
      "finance_controller",
      "finance",
      "super_admin",
    ]);
    if (!auth.isSuperAdmin && !ALLOWED_DOC_UPLOAD_ROLES.has(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Insufficient permissions to upload contract documents" }, { status: 403 });
    }
    const { id } = await params;
    if (!isValidUuid(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const body = await req.json();

    const [c] = await db
      .select()
      .from(contract)
      .where(
        and(
          eq(contract.id, id),
          auth.isSuperAdmin
            ? sql`1=1`
            : (await (async () => {
                const { resolveWorkspaceDelegationScope } = await import("@/lib/rent-roll/delegation-access");
                const { inArray } = await import("drizzle-orm");
                const scope = await resolveWorkspaceDelegationScope(auth);
                return scope.authorizedOrgIds.length > 0
                  ? inArray(contract.org_id, scope.authorizedOrgIds)
                  : eq(contract.org_id, auth.orgId);
              })()),
          sql`${contract.deleted_at} IS NULL`
        )
      );

    if (!c) {
      return NextResponse.json({ error: "Contract not found" }, { status: 404 });
    }

    const DOC_TYPE_ALIASES: Record<string, string> = {
      executed_lease: "lease_agreement",
      lease: "lease_agreement",
      renewal: "renewal_agreement",
      loi_signed: "loi",
      termsheet: "term_sheet",
    };
    const VALID_DOC_TYPES = new Set([
      "term_sheet", "loi", "lease_agreement", "leave_and_licence", "amendment",
      "renewal_agreement", "termination", "possession_letter", "deposit_receipt",
      "noc", "insurance", "fitout", "other",
    ]);
    const VISIBILITY_ALIASES: Record<string, string> = {
      shared: "occupant_visible",
      tenant: "occupant_visible",
      tenant_visible: "occupant_visible",
      client: "client_visible",
      owner: "client_visible",
    };
    const VALID_VISIBILITIES = new Set(["internal", "client_visible", "occupant_visible"]);
    const VALID_STATUSES = new Set(["draft", "under_review", "approved", "signed", "executed", "expired", "superseded"]);

    const rawType = String(body.doc_type || "lease_agreement").trim().toLowerCase();
    const normalizedType = DOC_TYPE_ALIASES[rawType] || rawType;
    if (!VALID_DOC_TYPES.has(normalizedType)) {
      return NextResponse.json({ error: `Invalid doc_type '${body.doc_type}'.` }, { status: 400 });
    }

    const rawVis = String(body.visibility || "internal").trim().toLowerCase();
    const normalizedVisibility = VISIBILITY_ALIASES[rawVis] || rawVis;
    if (!VALID_VISIBILITIES.has(normalizedVisibility)) {
      return NextResponse.json({ error: `Invalid visibility '${body.visibility}'.` }, { status: 400 });
    }

    const rawStatus = String(body.status || "executed").trim().toLowerCase();
    const normalizedStatus = VALID_STATUSES.has(rawStatus) ? rawStatus : "executed";

    const payload = {
      ...body,
      org_id: c.org_id,
      client_account_id: c.client_account_id,
      contract_id: id,
      doc_type: normalizedType,
      file_name: body.file_name || "Document.pdf",
    };

    const reqVal = validateRequiredFields("contract_document", payload);
    if (!reqVal.isValid) {
      return NextResponse.json({ error: "Validation failed", details: reqVal.errors }, { status: 422 });
    }

    // Determine current version number for this doc_type
    const existingForType = await db
      .select({ version: contractDocument.version })
      .from(contractDocument)
      .where(
        and(
          eq(contractDocument.contract_id, id),
          eq(contractDocument.doc_type, payload.doc_type)
        )
      )
      .orderBy(desc(contractDocument.version))
      .limit(1);

    const nextVersion = existingForType.length > 0 ? (existingForType[0].version || 1) + 1 : 1;

    // If not "other", set previous versions to is_current = false
    if (payload.doc_type !== "other") {
      await db
        .update(contractDocument)
        .set({ is_current: false })
        .where(
          and(
            eq(contractDocument.contract_id, id),
            eq(contractDocument.doc_type, payload.doc_type)
          )
        );
    }

    const cleanFileName = String(payload.file_name || "Document.pdf").replace(/[^a-zA-Z0-9._ -]/g, "_").trim().slice(0, 140) || "Document.pdf";
    let safeStoragePath = `/documents/${id}/${encodeURIComponent(cleanFileName)}`;
    if (body.storage_path && typeof body.storage_path === "string") {
      const trimmed = body.storage_path.trim();
      if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
        safeStoragePath = trimmed;
      } else {
        try {
          const parsedUrl = new URL(trimmed);
          if (parsedUrl.protocol === "https:" && parsedUrl.hostname.endsWith(".supabase.co")) {
            safeStoragePath = parsedUrl.toString();
          } else {
            return NextResponse.json({ error: "External document URLs are not permitted." }, { status: 400 });
          }
        } catch {
          return NextResponse.json({ error: "Invalid storage_path." }, { status: 400 });
        }
      }
    }
    let decodedBytes: Buffer | null = null;
    if (typeof body.file_data_base64 === "string" && body.file_data_base64.trim()) {
      const rawB64 = body.file_data_base64.includes(",") ? body.file_data_base64.split(",").pop()! : body.file_data_base64;
      decodedBytes = Buffer.from(rawB64.trim(), "base64");
      if (decodedBytes.length === 0 || decodedBytes.length > 5 * 1024 * 1024) {
        return NextResponse.json({ error: "Uploaded file must be non-empty and at most 5 MB." }, { status: 400 });
      }
    }

    const [inserted] = await db
      .insert(contractDocument)
      .values({
        org_id: c.org_id,
        client_account_id: c.client_account_id,
        contract_id: id,
        doc_type: payload.doc_type,
        file_name: cleanFileName,
        storage_path: safeStoragePath,
        file_size_bytes: decodedBytes ? decodedBytes.length : body.file_size_bytes || 0,
        mime_type: body.mime_type || "application/pdf",
        checksum: body.checksum || body.sha256_hash || null,
        version: nextVersion,
        is_current: true,
        status: normalizedStatus as any,
        visibility: normalizedVisibility as any,
        created_by: auth.userId,
        updated_by: auth.userId,
      })
      .returning();

    if (decodedBytes && inserted?.id) {
      const { writeOrgKv } = await import("@/lib/org-kv-store");
      await writeOrgKv("doc_blob", inserted.id, {
        orgId: c.org_id,
        fileName: cleanFileName,
        mimeType: body.mime_type || "application/pdf",
        sizeBytes: decodedBytes.length,
        base64: decodedBytes.toString("base64"),
        uploadedAt: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      success: true,
      message: `Document uploaded as version ${nextVersion}`,
      data: inserted,
    }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json({ error: "Failed to upload document", message: err.message }, { status: 500 });
  }
}
