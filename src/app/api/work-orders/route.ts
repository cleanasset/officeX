import { NextResponse } from 'next/server';
import { getAllWorkOrders, getWorkOrderById, createWorkOrder, WorkOrderItem } from "@/lib/rfq-store";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import {
  resolveWorkspaceDelegationScope,
  resolvePropertyRightsForScope,
} from "@/lib/rent-roll/delegation-access";

export type { WorkOrderItem };

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");

  if (id) {
    const wo = getWorkOrderById(id);
    if (!wo) {
      return NextResponse.json({ error: "Work order not found" }, { status: 404 });
    }
    return NextResponse.json({ success: true, workOrder: wo });
  }

  const workOrders = getAllWorkOrders();
  return NextResponse.json({
    success: true,
    count: workOrders.length,
    workOrders
  });
}

export async function POST(request: Request) {
  try {
    const data = await request.json();

    if (isAuthenticated(request)) {
      const auth = getAuthContext(request);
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
    }

    const newWo = createWorkOrder(data);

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
