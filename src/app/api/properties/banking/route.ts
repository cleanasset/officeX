import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { billingEntities } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { supabase } from "@/lib/supabase";
import { eq, desc } from "drizzle-orm";

export async function GET(req: NextRequest) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["occupant", "tenant", "property_manager", "facility_manager", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Owner/Finance role required for banking settings" }, { status: 403 });
    }

    // 1. Check billing_entities strictly scoped to auth.orgId
    try {
      const [be] = await db
        .select()
        .from(billingEntities)
        .where(eq(billingEntities.orgId, auth.orgId))
        .orderBy(desc(billingEntities.isDefault), desc(billingEntities.createdAt))
        .limit(1);

      if (be && be.bankAccountNumber) {
        return NextResponse.json({
          success: true,
          bank_details: {
            spvName: be.legalName || be.tradeName || "",
            bankName: be.bankName || "",
            bankAccount: be.bankAccountNumber,
            bankIfsc: be.bankIfsc || "",
            bankBranch: be.bankBranch || "",
          },
        });
      }
    } catch (e) {}

    // 2. Check org-scoped system_kv_store entry (never global across orgs)
    try {
      const { data: kv } = await supabase
        .from("system_kv_store")
        .select("data")
        .eq("key", `officex_landlord_bank_details_${auth.orgId}`)
        .maybeSingle();

      if (kv?.data && (kv.data as any).bankAccount) {
        return NextResponse.json({
          success: true,
          bank_details: kv.data,
        });
      }
    } catch (e) {}

    return NextResponse.json({
      success: true,
      bank_details: null,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["occupant", "tenant", "property_manager", "facility_manager", "leasing_manager", "auditor"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Only Owner or Finance Principal can modify banking details" }, { status: 403 });
    }

    const body = await req.json();
    const spvName = String(body.spvName || "").trim();
    const bankName = String(body.bankName || "").trim();
    const bankAccount = String(body.bankAccount || "").trim();
    const bankIfsc = String(body.bankIfsc || "").trim().toUpperCase();
    const bankBranch = String(body.bankBranch || "").trim();

    if (!bankAccount || !bankIfsc) {
      return NextResponse.json(
        { error: "Bank account number and IFSC code are required" },
        { status: 400 }
      );
    }

    const bankPayload = {
      orgId: auth.orgId,
      spvName: spvName || "Landlord SPV",
      bankName,
      bankAccount,
      bankIfsc,
      bankBranch,
      updatedAt: new Date().toISOString(),
    };

    // 1. Persist strictly scoped to auth.orgId in system_kv_store
    try {
      await supabase
        .from("system_kv_store")
        .upsert(
          {
            key: `officex_landlord_bank_details_${auth.orgId}`,
            data: bankPayload,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "key" }
        );
    } catch (e) {
      console.warn("Org KV store bank save failed:", e);
    }

    // 2. Persist/Upsert to billing_entities scoped to auth.orgId
    try {
      const [existing] = await db
        .select()
        .from(billingEntities)
        .where(eq(billingEntities.orgId, auth.orgId))
        .limit(1);

      if (existing) {
        await db
          .update(billingEntities)
          .set({
            ...(spvName ? { legalName: spvName } : {}),
            bankName,
            bankAccountNumber: bankAccount,
            bankIfsc,
            ...(bankBranch ? { bankBranch } : {}),
            updatedAt: new Date(),
          })
          .where(eq(billingEntities.id, existing.id));
      } else {
        await db.insert(billingEntities).values({
          orgId: auth.orgId,
          legalName: spvName || "Landlord SPV",
          tradeName: spvName || "Landlord SPV",
          pan: String(body.pan || ""),
          gstin: String(body.gstin || ""),
          stateCode: String(body.stateCode || ""),
          registeredAddress: String(body.registeredAddress || ""),
          bankName,
          bankAccountNumber: bankAccount,
          bankIfsc,
          bankBranch: bankBranch || null,
          isDefault: true,
        });
      }
    } catch (e) {
      console.warn("Billing entity upsert warning:", e);
    }

    return NextResponse.json({
      success: true,
      message: "Landlord bank details saved cleanly for your organization.",
      bank_details: bankPayload,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
