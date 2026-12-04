import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { canRoleReadCompliance } from "@/lib/cm-compliance-helpers";
import { parseComplianceDocumentText } from "@/lib/cm-document-parser";

export const dynamic = "force-dynamic";

// POST /api/cm/evidence/parse — Extract issue/expiry dates & metadata from uploaded certificate (PDF/DOCX/Text/Image)
export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (!canRoleReadCompliance(auth.role) && auth.role !== "vendor" && auth.role !== "tenant") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const contentType = req.headers.get("content-type") || "";
    let extractedText = "";
    let fileName = "certificate";
    let fileSize = 0;

    if (contentType.includes("application/json")) {
      const body = await req.json();
      extractedText = String(body.text || "");
      fileName = String(body.fileName || "certificate");
      fileSize = Number(body.fileSize || extractedText.length);
    } else {
      const formData = await req.formData();
      const file = formData.get("file") as File | null;
      if (!file) {
        return NextResponse.json({ success: false, message: "No file uploaded" }, { status: 400 });
      }
      fileName = file.name || "certificate";
      fileSize = file.size || 0;
      const buffer = Buffer.from(await file.arrayBuffer());
      const ext = fileName.split(".").pop()?.toLowerCase() || "";

      if (ext === "pdf") {
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const { PDFParse } = require("pdf-parse");
          const parser = new PDFParse({ data: buffer });
          await parser.load();
          const pdfRes = await parser.getText();
          await parser.destroy();
          extractedText = typeof pdfRes === "string" ? pdfRes : pdfRes?.text || "";
        } catch {
          extractedText = buffer.toString("latin1").replace(/[^\x20-\x7E\n\r\t]/g, " ");
        }
      } else if (ext === "docx" || ext === "doc") {
        try {
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          const mammoth = require("mammoth");
          const docRes = await mammoth.extractRawText({ buffer });
          extractedText = docRes?.value || "";
        } catch {
          extractedText = buffer.toString("utf-8");
        }
      } else if (["txt", "csv", "md", "json"].includes(ext)) {
        extractedText = buffer.toString("utf-8");
      } else {
        // Image (png/jpg/webp): let parser detect category/name from filename; client preview shows image for manual date entry
        extractedText = "";
      }
    }

    const parsed = parseComplianceDocumentText(extractedText, fileName);

    return NextResponse.json({
      success: true,
      fileName,
      fileSize,
      data: parsed,
    });
  } catch (err: any) {
    console.error("POST /api/cm/evidence/parse error:", err);
    return NextResponse.json(
      { success: false, message: err?.message || "Failed to parse certificate" },
      { status: 500 }
    );
  }
}
