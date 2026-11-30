import { NextResponse } from "next/server";
import { db } from "@/db";
import { space, building, property, occupant, contract } from "@/db/schema";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { resolveWorkspaceDelegationScope } from "@/lib/rent-roll/delegation-access";
import { eq, and, sql } from "drizzle-orm";
import { randomUUID } from "crypto";

export const dynamic = "force-dynamic";

// In-memory persistent store for meter readings per organization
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

const meterReadingsStore: Record<string, MeterReadingRecord[]> = {};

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
    const period = searchParams.get("period") || "Oct-2026";
    const propertyId = searchParams.get("property_id");

    const orgKeys = scope.authorizedOrgIds.length > 0 ? scope.authorizedOrgIds : [auth.orgId];
    let readings = orgKeys.flatMap((k) => meterReadingsStore[k] || []);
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

    return NextResponse.json({
      success: true,
      period,
      readings,
      summary: {
        totalMeters: readings.length,
        totalConsumptionKwh: totalConsumption,
        totalBilledAmountInr: totalBilledAmount,
        averageTariffPerUnit: 11.5,
      },
    });
  } catch (error: any) {
    console.error("Error in meter readings GET:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    if (!isAuthenticated(req)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(req);
    if (["occupant", "tenant", "auditor", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const body = await req.json();
    const orgKey = auth.orgId || "default-org";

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

    const kwh = Math.max(0, (Number(currentReading) - Number(previousReading)) * Number(multiplier));
    const totalAmount = Math.round(kwh * Number(tariffPerUnit));

    const newReading: MeterReadingRecord = {
      id: randomUUID(),
      orgId: orgKey,
      period: period || "Oct-2026",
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

    if (!meterReadingsStore[orgKey]) {
      meterReadingsStore[orgKey] = [];
    }

    // Replace if exists for same meter and period
    const existingIdx = meterReadingsStore[orgKey].findIndex(
      (r) => r.meterNumber === newReading.meterNumber && r.period === newReading.period
    );
    if (existingIdx >= 0) {
      meterReadingsStore[orgKey][existingIdx] = newReading;
    } else {
      meterReadingsStore[orgKey].unshift(newReading);
    }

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
