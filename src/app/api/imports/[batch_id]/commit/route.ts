import { NextRequest, NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { isAuthenticated } from "@/lib/rent-roll/auth-context";

/**
 * Legacy non-transactional import commit endpoint retired (RR-43 / RR-44 / RR-47).
 * All bulk imports run atomically inside /api/rent-roll/bulk-import.
 */
export async function POST(req: NextRequest) {
  const csrfError = validateCsrfOrResponse(req);
  if (csrfError) return csrfError;

  if (!isAuthenticated(req)) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  return NextResponse.json(
    {
      error: "Legacy import commit endpoint is deprecated.",
      message:
        "Use the Rent Roll Excel/CSV Bulk Importer (/api/rent-roll/bulk-import), which runs atomically with full overlap, multi-unit, multi-area, and validation checks.",
    },
    { status: 410 }
  );
}
