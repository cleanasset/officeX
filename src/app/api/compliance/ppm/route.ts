import { NextRequest, NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { GET as opsPpmGet, PATCH as opsPpmPatch } from "@/app/api/ops/ppm/route";
import { requirePpmSubscription, resolvePpmOrgIdForCaller } from "@/lib/ppm/ppm-engine";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isAuthenticated(req)) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const auth = getAuthContext(req);
  const { searchParams } = new URL(req.url);
  const orgId = await resolvePpmOrgIdForCaller(auth, searchParams.get("orgId"));
  const subErr = await requirePpmSubscription(orgId, auth.isSuperAdmin);
  if (subErr) return subErr;
  return opsPpmGet(req);
}

export async function PATCH(req: NextRequest) {
  const csrfError = validateCsrfOrResponse(req);
  if (csrfError) return csrfError;
  if (!isAuthenticated(req)) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  return opsPpmPatch(req);
}
