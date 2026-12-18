import { NextResponse } from "next/server";
import { db } from "@/db";
import { space, building, property, occupant, contract } from "@/db/schema";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { getCurrentBillingPeriodLabelIst } from "@/lib/rent-roll/billing/lease-financial-engine";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";
import { eq, and, sql } from "drizzle-orm";
import { randomUUID } from "crypto";

export const dynamic = "force-dynamic";

const METER_KV_NS = "rr_meter_readings";

interface MeterReadingRecord {
  id: string;
  orgId: string;
  period: string; // e.g. "Oct-2026"
  meterNumber: string;
  utilityType: "electricity" | "water" | "gas" | "dg_power";
  spaceId: string;
  spaceName: string;
  occupantName: string;
  propertyName: string;
  previousReading: number;
  currentReading: number;
  multiplier: number;
  consumptionKwh: number;
  tariffPerUnit: number; // in INR
  totalAmount: number;
  status: "draft" | "submitted" | "billed";
  recordedAt: string;
  recordedBy: string;
}

/**
 * §S-31: Meter Readings API
 * Captures sub-meter utility consumption prior to Day 1 billing run.
 */
export async function GET(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (auth.role === "occupant" || auth.role === "tenant") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const scope = await resolveWorkspaceDelegationScope(auth);
    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") || getCurrentBillingPeriodLabelIst();
    const propertyId = searchParams.get("property_id");

    const orgKeys = (scope.authorizedOrgIds.length > 0 ? scope.authorizedOrgIds : [auth.orgId]).filter(Boolean);
    if (orgKeys.length === 0 && auth.isSuperAdmin) {
      orgKeys.push("platform");
    }
    if (orgKeys.length === 0) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const perOrgReadings = await Promise.all(
      orgKeys.map((k) => readOrgKv<MeterReadingRecord[]>(METER_KV_NS, k, []))
    );
    let readings = perOrgReadings.flat();
    readings = readings.filter((r) => {
      if (r.period !== period) return false;
      if (auth.isSuperAdmin || r.orgId === scope.ownOrgId) return true;
      return scope.delegatedProperties.some(
        (d) =>
          d.ownerOrgId === r.orgId &&
          d.propertyName.trim().toLowerCase() === r.propertyName.trim().toLowerCase()
      );
    });

    // RR-08: NEVER invent or auto-generate fake meter readings.
    // Return empty list until readings are actually captured or uploaded.

    if (propertyId && propertyId !== "all") {
      readings = readings.filter((r) => r.spaceId === propertyId);
    }

    const totalConsumption = readings.reduce((sum, r) => sum + r.consumptionKwh, 0);
    const totalBilledAmount = readings.reduce((sum, r) => sum + r.totalAmount, 0);
    const avgTariff = totalConsumption > 0 ? Number((totalBilledAmount / totalConsumption).toFixed(2)) : 0;

    return NextResponse.json({
      success: true,
      period,
      readings,
      summary: {
        totalMeters: readings.length,
        totalConsumptionKwh: totalConsumption,
        totalBilledAmountInr: totalBilledAmount,
        averageTariffPerUnit: avgTariff,
      },
    });
  } catch (error: any) {
    console.error("Error in meter readings GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const csrfError = validateCsrfOrResponse(req);
    if (csrfError) return csrfError;

    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["occupant", "tenant", "auditor", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const scope = await resolveWorkspaceDelegationScope(auth);
    const body = await req.json();

    const {
      period,
      meterNumber,
      utilityType = "electricity",
      spaceId,
      spaceName,
      occupantName,
      propertyName,
      previousReading,
      currentReading,
      multiplier = 1.0,
      tariffPerUnit = 11.5,
    } = body;

    if (!auth.isSuperAdmin && scope.hasDelegatedAccess && !(scope.ownOrgId && scope.ownOrgId === auth.orgId)) {
      const matchedProp = propertyName
        ? scope.delegatedProperties.find(
            (d) => d.propertyName.trim().toLowerCase() === String(propertyName).trim().toLowerCase()
          )
        : scope.delegatedProperties[0];
      const rights = matchedProp?.rightsConfig;
      if (rights?.utilitySubmetering === "state_tariff_only" && Number(tariffPerUnit) > 12) {
        return NextResponse.json(
          { error: "Delegation Policy Violation: Third-party PM utility billing is restricted to standard state utility tariff rates without commercial markup." },
          { status: 403 }
        );
      }
    }

    const isDelegatedOnly =
      !auth.isSuperAdmin && scope.hasDelegatedAccess && !(scope.ownOrgId && scope.ownOrgId === auth.orgId);
    const matchedProp = propertyName
      ? scope.delegatedProperties.find(
          (d) => d.propertyName.trim().toLowerCase() === String(propertyName).trim().toLowerCase()
        )
      : isDelegatedOnly
      ? scope.delegatedProperties[0]
      : undefined;
    if (isDelegatedOnly && !matchedProp) {
      return NextResponse.json(
        { error: "Forbidden: Property not delegated to your workspace." },
        { status: 403 }
      );
    }

    const orgKey =
      matchedProp?.ownerOrgId ||
      auth.orgId ||
      (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgKey) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const kwh = Math.max(0, (Number(currentReading) - Number(previousReading)) * Number(multiplier));
    const totalAmount = Math.round(kwh * Number(tariffPerUnit));

    const newReading: MeterReadingRecord = {
      id: randomUUID(),
      orgId: orgKey,
      period: period || getCurrentBillingPeriodLabelIst(),
      meterNumber: meterNumber || `MTR-${Date.now().toString().slice(-4)}`,
      utilityType,
      spaceId: spaceId || "general-space",
      spaceName: spaceName || "Commercial Space",
      occupantName: occupantName || "Commercial Tenant",
      propertyName: propertyName || "Commercial Property",
      previousReading: Number(previousReading) || 0,
      currentReading: Number(currentReading) || 0,
      multiplier: Number(multiplier) || 1.0,
      consumptionKwh: kwh,
      tariffPerUnit: Number(tariffPerUnit),
      totalAmount,
      status: "submitted",
      recordedAt: new Date().toISOString(),
      recordedBy: auth.userEmail || "Property Manager",
    };

    const existing = await readOrgKv<MeterReadingRecord[]>(METER_KV_NS, orgKey, []);

    // Replace if exists for same meter and period
    const existingIdx = existing.findIndex(
      (r) => r.meterNumber === newReading.meterNumber && r.period === newReading.period
    );
    if (existingIdx >= 0) {
      existing[existingIdx] = newReading;
    } else {
      existing.unshift(newReading);
    }
    await writeOrgKv(METER_KV_NS, orgKey, existing);

    return NextResponse.json({
      success: true,
      message: "Meter reading captured successfully and queued for Day 1 billing run.",
      reading: newReading,
    });
  } catch (error: any) {
    console.error("Error saving meter reading:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
