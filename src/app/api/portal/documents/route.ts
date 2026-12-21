import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  occupant,
  contract,
  contract_document,
} from "@/db/rent-roll-schema";
import { getAuthContext } from "@/lib/rent-roll/auth-context";
import { authorizePortalMutation, resolvePortalOccupant } from "@/lib/rent-roll/portal-occupant";
import { validateCsrf } from "@/lib/csrf";
import { eq, and, sql, desc, or } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized: Sign in required." }, { status: 401 });
    }
    const { searchParams } = new URL(req.url);
    const requestedOccupantId = searchParams.get("occupant_id");
    const requestedEmail = searchParams.get("email");

    const resolved = await resolvePortalOccupant(req, auth, {
      requestedOccupantId,
      requestedEmail,
    });
    if (resolved.forbidden) {
      return NextResponse.json({ error: "Access denied to requested documents" }, { status: 403 });
    }
    const occupantId = resolved.occupantId;

    if (!occupantId) {
      return NextResponse.json({ success: true, documents: [] });
    }

    // Find contracts for this occupant
    const occupantContracts = await db
      .select({
        id: contract.id,
        contract_code: contract.contract_code,
        created_at: contract.created_at,
        start_date: contract.start_date,
        end_date: contract.end_date,
      })
      .from(contract)
      .where(
        and(
          eq(contract.occupant_id, occupantId),
          sql`${contract.deleted_at} IS NULL`
        )
      );

    const contractIds = occupantContracts.map((c) => c.id);
    if (!contractIds.length) {
      return NextResponse.json({ success: true, documents: [] });
    }

    // Query documents visible to occupant
    const docs = await db
      .select({
        id: contract_document.id,
        contract_id: contract_document.contract_id,
        doc_type: contract_document.doc_type,
        file_name: contract_document.file_name,
        storage_path: contract_document.storage_path,
        version: contract_document.version,
        is_current: contract_document.is_current,
        status: contract_document.status,
        effective_date: contract_document.effective_date,
        expiry_date: contract_document.expiry_date,
        created_at: contract_document.created_at,
      })
      .from(contract_document)
      .where(
        and(
          sql`${contract_document.contract_id} IN ${contractIds}`,
          or(
            eq(contract_document.visibility, "occupant_visible"),
            eq(contract_document.visibility, "client_visible")
          ),
          sql`${contract_document.deleted_at} IS NULL`
        )
      )
      .orderBy(desc(contract_document.created_at));

    // If no custom documents uploaded yet, synthesize the primary Master Lease Agreement entry
    let finalDocs = docs.map((d) => ({
      ...d,
      file_url: d.storage_path || "/portal/contract",
    }));

    if (finalDocs.length === 0 && occupantContracts.length > 0) {
      const primaryC = occupantContracts[0];
      finalDocs = [
        {
          id: `doc_${primaryC.id}`,
          contract_id: primaryC.id,
          doc_type: "lease_agreement",
          file_name: `Master Commercial Lease Agreement (${primaryC.contract_code}).pdf`,
          storage_path: "/portal/contract",
          file_url: "/portal/contract",
          version: 1,
          is_current: true,
          status: "executed",
          effective_date: primaryC.start_date ? new Date(primaryC.start_date).toISOString() : new Date().toISOString(),
          expiry_date: primaryC.end_date ? new Date(primaryC.end_date).toISOString() : null,
          created_at: primaryC.created_at ? new Date(primaryC.created_at) : new Date(),
        },
      ];
    }

    return NextResponse.json({
      success: true,
      documents: finalDocs,
    });
  } catch (err: any) {
    console.error("GET /api/portal/documents error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed" }, { status: 403 });
    }
    const auth = getAuthContext(req);
    if (!auth.isAuthenticated) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const body = await req.json();
    const { contract_id, doc_type, file_name, file_url, file_data_base64, mime_type, expiry_date } = body;

    if (!contract_id || !file_name) {
      return NextResponse.json({ error: "Missing required document fields" }, { status: 400 });
    }
    const cleanFileName = String(file_name).replace(/[^a-zA-Z0-9._ -]/g, "_").trim().slice(0, 140) || "document.pdf";
    const allowedMime = new Set(["application/pdf", "image/png", "image/jpeg", "image/jpg"]);
    const resolvedMime = allowedMime.has(String(mime_type || "").toLowerCase())
      ? String(mime_type).toLowerCase()
      : cleanFileName.toLowerCase().endsWith(".png")
        ? "image/png"
        : cleanFileName.toLowerCase().match(/\.jpe?g$/)
          ? "image/jpeg"
          : "application/pdf";

    // Block arbitrary external URLs / javascript: / data: URIs on storage_path
    let safeStoragePath = `/documents/${contract_id}/${encodeURIComponent(cleanFileName)}`;
    if (file_url && typeof file_url === "string") {
      const trimmedUrl = file_url.trim();
      const isSafeLocal = trimmedUrl.startsWith("/") && !trimmedUrl.startsWith("//");
      if (isSafeLocal) {
        safeStoragePath = trimmedUrl;
      } else {
        try {
          const parsedUrl = new URL(trimmedUrl);
          if (parsedUrl.protocol === "https:" && parsedUrl.hostname.endsWith(".supabase.co")) {
            safeStoragePath = parsedUrl.toString();
          } else {
            return NextResponse.json({ error: "External document URLs are not permitted. Upload the actual file instead." }, { status: 400 });
          }
        } catch {
          return NextResponse.json({ error: "Invalid document URL." }, { status: 400 });
        }
      }
    }

    let decodedBytes: Buffer | null = null;
    if (typeof file_data_base64 === "string" && file_data_base64.trim()) {
      const rawB64 = file_data_base64.includes(",") ? file_data_base64.split(",").pop()! : file_data_base64;
      decodedBytes = Buffer.from(rawB64.trim(), "base64");
      if (decodedBytes.length === 0 || decodedBytes.length > 5 * 1024 * 1024) {
        return NextResponse.json({ error: "Uploaded file must be non-empty and at most 5 MB." }, { status: 400 });
      }
    }

    const authz = await authorizePortalMutation(req, auth, {
      contractId: contract_id,
    });
    if (!authz.allowed) {
      return NextResponse.json({ error: authz.error || "Access denied" }, { status: authz.status });
    }

    const [targetContract] = await db
      .select({
        org_id: contract.org_id,
        client_account_id: contract.client_account_id,
      })
      .from(contract)
      .where(eq(contract.id, contract_id))
      .limit(1);

    const docOrgId = targetContract?.org_id || auth.orgId;
    const docClientId = targetContract?.client_account_id || auth.clientAccountId || docOrgId;

    const [newDoc] = await db
      .insert(contract_document)
      .values({
        org_id: docOrgId,
        client_account_id: docClientId,
        contract_id: contract_id,
        doc_type: doc_type || "other",
        file_name: cleanFileName,
        storage_path: safeStoragePath,
        mime_type: resolvedMime,
        file_size_bytes: decodedBytes ? decodedBytes.length : undefined,
        status: "under_review",
        visibility: "occupant_visible",
        is_current: true,
        expiry_date: expiry_date || null,
      })
      .returning();

    if (decodedBytes && newDoc?.id) {
      const { writeOrgKv } = await import("@/lib/org-kv-store");
      await writeOrgKv("doc_blob", newDoc.id, {
        orgId: docOrgId,
        fileName: cleanFileName,
        mimeType: resolvedMime,
        sizeBytes: decodedBytes.length,
        base64: decodedBytes.toString("base64"),
        uploadedAt: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      success: true,
      message: "Document uploaded successfully for review",
      document: newDoc,
    });
  } catch (err: any) {
    console.error("POST /api/portal/documents error:", err);
    return NextResponse.json({ error: err?.message || "Internal server error" }, { status: 500 });
  }
}
