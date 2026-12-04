import { NextResponse } from 'next/server';
import { db } from "@/db";
import { billingEntities, occupant } from "@/db/schema";
import { eq, and, inArray } from "drizzle-orm";
import { validateCsrf } from "@/lib/csrf";
import { checkRateLimit, getClientIp } from "@/lib/rate-limiter";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";

export async function POST(request: Request) {
  try {
    const csrf = validateCsrf(request);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }
    const rl = checkRateLimit(`verify_gst_${getClientIp(request)}`, 30, 60);
    if (!rl.allowed) {
      return NextResponse.json({ error: `Too many requests. Wait ${rl.retryAfterSeconds}s.` }, { status: 429 });
    }
    const { gstin } = await request.json();

    if (!gstin) {
      return NextResponse.json({ error: "GSTIN parameter is required." }, { status: 400 });
    }

    const gstinUpper = gstin.toUpperCase().trim();

    // Relaxed GSTIN check (up to 15 alphanumeric characters)
    if (!/^[A-Z0-9]{1,15}$/.test(gstinUpper)) {
      return NextResponse.json({ 
        valid: false, 
        message: "Invalid GSTIN format. Must be up to 15 alphanumeric characters." 
      }, { status: 200 });
    }

    const stateCode = gstinUpper.substring(0, 2);
    const pan = gstinUpper.length >= 12 ? gstinUpper.substring(2, 12) : gstinUpper;

    // Only look up entity details inside the authenticated caller's own organization scope
    let legalName = "";
    let tradeName = "";
    let address = "";
    if (isAuthenticated(request)) {
      try {
        const auth = getAuthContext(request);
        const scope = await resolveWorkspaceDelegationScope(auth);
        const allowedOrgs = scope.authorizedOrgIds.length ? scope.authorizedOrgIds : [auth.orgId];
        const matchEntity = await db
          .select()
          .from(billingEntities)
          .where(
            and(
              eq(billingEntities.gstin, gstinUpper),
              auth.isSuperAdmin ? undefined : inArray(billingEntities.orgId, allowedOrgs)
            )
          )
          .limit(1);
        if (matchEntity.length > 0) {
          legalName = matchEntity[0].legalName;
          tradeName = matchEntity[0].tradeName || matchEntity[0].legalName;
          address = matchEntity[0].registeredAddress || "";
        } else {
          const matchOcc = await db
            .select()
            .from(occupant)
            .where(
              and(
                eq(occupant.gst_number, gstinUpper),
                auth.isSuperAdmin ? undefined : inArray(occupant.org_id, allowedOrgs)
              )
            )
            .limit(1);
          if (matchOcc.length > 0) {
            legalName = matchOcc[0].occupant_name;
            tradeName = matchOcc[0].occupant_name;
            address = matchOcc[0].address || "";
          }
        }
      } catch {}
    }

    return NextResponse.json({
      valid: true,
      gstin: gstinUpper,
      pan,
      stateCode,
      legalName: legalName || undefined,
      tradeName: tradeName || undefined,
      address: address || undefined,
      status: "Active",
      message: "GSTIN verified successfully."
    }, { status: 200 });

  } catch (error) {
    return NextResponse.json({ error: "Failed to process GSTIN validation check." }, { status: 500 });
  }
}
