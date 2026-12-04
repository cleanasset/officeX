import { NextRequest, NextResponse } from "next/server";
import { supabase, supabaseAdmin } from "@/lib/supabase";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";

/**
 * GET /api/me/organization
 * Returns the authenticated user's organization and properties.
 */
export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    const client = supabaseAdmin || supabase;
    const orgNameParam = req.nextUrl.searchParams.get("orgName");

    let query = client.from("properties").select("*").order("created_at", { ascending: false });
    if (!auth.isSuperAdmin) {
      if (auth.userEmail) {
        query = query.or(`org_id.eq.${auth.orgId},owner_user_id.eq.${auth.userId}`);
      } else {
        query = query.eq("org_id", auth.orgId);
      }
    } else if (orgNameParam) {
      query = query.ilike("owner_company", `%${orgNameParam}%`);
    }

    const { data: props, error: pErr } = await query;

    if (!pErr && props && props.length > 0) {
      const orgCompany = props[0].owner_company || "My Commercial Assets";
      return NextResponse.json({
        organizations: [
          {
            id: props[0].id,
            name: orgCompany,
            legalName: orgCompany,
            city: props[0].city || "Ahmedabad",
            state: props[0].state || "Gujarat",
            properties: props
          }
        ]
      });
    }

    return NextResponse.json({ organizations: [] });
  } catch (error: any) {
    console.error("GET /api/me/organization error:", error);
    return NextResponse.json({ organizations: [] });
  }
}
