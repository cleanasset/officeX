import { NextResponse } from "next/server";
import { getAllWorkOrders, getWorkOrderById, createWorkOrder, updateWorkOrderStatus } from "@/lib/rfq-store";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";

export async function GET(request: Request) {
  if (!isAuthenticated(request)) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const auth = getAuthContext(request);
  if (auth.role === "occupant" || auth.role === "tenant") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");

  if (id) {
    const wo = await getWorkOrderById(id, {
      orgId: auth.orgId,
      isSuperAdmin: auth.isSuperAdmin,
      vendorEmail: auth.userEmail,
      role: auth.role,
    });
    if (!wo) {
      return NextResponse.json({ error: "Work order not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, workOrder: wo });
  }

  const workOrders = await getAllWorkOrders({
    orgId: auth.orgId,
    isSuperAdmin: auth.isSuperAdmin,
    vendorEmail: auth.userEmail,
    role: auth.role,
  });
  return NextResponse.json({
    success: true,
    count: workOrders.length,
    workOrders
  });
}

export async function POST(request: Request) {
  try {
    const csrfError = validateCsrfOrResponse(request);
    if (csrfError) return csrfError;

    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }

    const auth = getAuthContext(request);
    if (["occupant", "tenant", "auditor", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const data = await request.json();
    const scope = await resolveWorkspaceDelegationScope(auth);

    if (!auth.isSuperAdmin && scope.hasDelegatedAccess) {
      const rawPropName = String(data.property || "").trim().toLowerCase();
      const matchedDel =
        (data.property_id
          ? scope.delegatedProperties.find((d) => d.propertyId === data.property_id)
          : undefined) ||
        (rawPropName
          ? scope.delegatedProperties.find((d) => d.propertyName.toLowerCase() === rawPropName)
          : undefined) ||
        (scope.delegatedProperties.length === 1 ? scope.delegatedProperties[0] : undefined);

      if (matchedDel) {
        const pmRights = resolvePropertyRightsForScope(scope, {
          propertyId: matchedDel.propertyId,
          recordOrgId: matchedDel.ownerOrgId,
          isSuperAdmin: auth.isSuperAdmin,
        });
        const rawSpend =
          data.contractValue ?? data.amount ?? data.estimatedCost ?? data.totalCost ?? "0";
        const numericSpend = Number(String(rawSpend).replace(/[^0-9.]/g, "")) || 0;
        if (pmRights && numericSpend > pmRights.spendingThreshold) {
          return NextResponse.json(
            {
              error: `Work order expenditure (₹${numericSpend.toLocaleString("en-IN")}) exceeds your operational spending limit of ₹${pmRights.spendingThreshold.toLocaleString("en-IN")} / order. Owner sign-off required.`,
            },
            { status: 403 }
          );
        }
      }
    }

    const newWo = await createWorkOrder({
      ...data,
      orgId: auth.orgId,
    });

    return NextResponse.json(
      {
        success: true,
        workOrder: newWo,
        message: `Work Order ${newWo.id} created successfully.`
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Error creating work order:", error);
    return NextResponse.json(
      { error: "Failed to create work order." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const csrfError = validateCsrfOrResponse(request);
    if (csrfError) return csrfError;

    if (!isAuthenticated(request)) {
      return NextResponse.json({ error: "Authentication required" }, { status: 401 });
    }
    const auth = getAuthContext(request);
    if (["occupant", "tenant", "auditor", "leasing_manager"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const id = String(body.id || "").trim();
    if (!id) {
      return NextResponse.json({ error: "Work Order id is required." }, { status: 400 });
    }

    const existing = await getWorkOrderById(id, {
      orgId: auth.orgId,
      isSuperAdmin: auth.isSuperAdmin,
      vendorEmail: auth.userEmail,
      role: auth.role,
    });
    if (!existing) {
      return NextResponse.json({ error: "Work order not found or access denied." }, { status: 404 });
    }

    const allowedStatuses = new Set(["Active", "Mobilising", "Completed", "Closed"]);
    const nextStatus = body.status && allowedStatuses.has(body.status) ? body.status : existing.status;
    const nextPct = body.pct !== undefined ? Math.min(100, Math.max(0, Math.round(Number(body.pct) || 0))) : existing.pct;

    const updated = await updateWorkOrderStatus(id, {
      status: nextStatus,
      pct: nextPct,
      progress: body.progress ? String(body.progress) : existing.progress,
    });

    return NextResponse.json({ success: true, workOrder: updated });
  } catch (error) {
    console.error("Error updating work order:", error);
    return NextResponse.json({ error: "Failed to update work order." }, { status: 500 });
  }
}
