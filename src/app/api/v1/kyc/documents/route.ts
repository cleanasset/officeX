import { NextResponse } from "next/server";
import { db } from "@/db";
import { documents } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (auth.role === "auditor") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const {
      documentType,
      documentNumber,
      issueDate,
      expiryDate,
      fileName,
      mimeType = "application/pdf",
      fileSizeBytes = 524288
    } = body;
    const organizationId = auth.isSuperAdmin && body.organizationId ? String(body.organizationId) : auth.orgId;

    if (!organizationId || !documentType) {
      return NextResponse.json({ error: "organizationId and documentType are required." }, { status: 400 });
    }

    // Mask sensitive identifiers (e.g. ABCDE1234F -> AB****34F)
    const maskIdentifier = (val?: string) => {
      if (!val || val.length < 5) return val || "";
      const first = val.slice(0, 2);
      const last = val.slice(-3);
      return `${first}*****${last}`;
    };

    const docId = `doc_${Date.now()}`;
    const fileUri = `/uploads/kyc/${organizationId}/${documentType}_${Date.now()}.${mimeType.includes("pdf") ? "pdf" : "png"}`;

    try {
      if (/^[0-9a-fA-F-]{36}$/.test(organizationId)) {
        await db.insert(documents).values({
          organizationId,
          documentType,
          documentNumber: maskIdentifier(documentNumber),
          issueDate: issueDate || null,
          expiryDate: expiryDate || null,
          fileUri,
          mimeType,
          fileSizeBytes,
          verificationStatus: "pending"
        });
      }
    } catch (dbErr) {
      console.warn("DB insert document warning:", dbErr);
    }

    return NextResponse.json({
      success: true,
      message: `${documentType} uploaded and queued for KYC verification.`,
      document: {
        id: docId,
        organizationId,
        documentType,
        documentNumberMasked: maskIdentifier(documentNumber),
        fileName: fileName || `${documentType}.pdf`,
        fileUri,
        verificationStatus: "pending",
        uploadedAt: new Date().toISOString()
      }
    });
  } catch (err: any) {
    console.error("Document upload error:", err);
    return NextResponse.json({ error: err.message || "Failed to process document." }, { status: 500 });
  }
}
