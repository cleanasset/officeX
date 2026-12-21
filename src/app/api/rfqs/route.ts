import { NextResponse } from "next/server";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { getAllRfqs, getRfqById, createRfq, submitQuoteToRfq, awardRfq } from "@/lib/rfq-store";

export async function GET(request: Request) {
  if (!isAuthenticated(request)) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const auth = getAuthContext(request);
  if (auth.role === "occupant" || auth.role === "tenant") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const category = searchParams.get("category") || undefined;
  const city = searchParams.get("city") || undefined;
  const id = searchParams.get("id") || undefined;
  const includeOpenForVendor = auth.role === "vendor" || (auth.role as string) === "contractor";

  const rfqs = await getAllRfqs({
    category,
    city,
    id,
    orgId: auth.orgId,
    includeOpenForVendor,
    isSuperAdmin: auth.isSuperAdmin,
  });
  const single = id
    ? await getRfqById(id, { orgId: auth.orgId, includeOpenForVendor, isSuperAdmin: auth.isSuperAdmin })
    : undefined;

  return NextResponse.json({
    success: true,
    count: rfqs.length,
    rfqs,
    rfq: single || (rfqs.length > 0 ? rfqs[0] : null)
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
    if (["occupant", "tenant", "auditor"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const data = await request.json();

    // 1. Action: Submit a vendor quotation on an existing RFQ
    if (data.action === "submit_quote") {
      if (!data.rfqId) {
        return NextResponse.json(
          { error: "Missing required rfqId to submit quotation." },
          { status: 400 }
        );
      }

      const result = await submitQuoteToRfq(data.rfqId, {
        orgId: auth.orgId,
        vendorName: data.vendorName || auth.userEmail || "Verified Vendor",
        vendorEmail: data.vendorEmail || auth.userEmail || undefined,
        bidAmount: data.bidAmount || (data.monthlyAmount ? `₹${Number(data.monthlyAmount).toLocaleString("en-IN")}` : "₹0"),
        monthlyAmount: data.monthlyAmount,
        boqItems: Array.isArray(data.boqItems) ? data.boqItems : undefined,
        manpower: data.manpower,
        materials: data.materials,
        emergencySla: data.emergencySla,
        statutoryCompliance: data.statutoryCompliance,
        timeline: data.timeline || "15 Days Mobilization",
        warranty: data.warranty || "12 Months OEM Warranty",
        notes: data.notes || "Official quotation submitted through OfficeX Marketplace.",
        status: data.status === "draft" ? "draft" : "submitted",
      });

      if (!result) {
        return NextResponse.json(
          { error: `RFQ with ID ${data.rfqId} not found.` },
          { status: 404 }
        );
      }

      return NextResponse.json(
        {
          success: true,
          quote: result.quote,
          rfq: result.rfq,
          message: `Quotation of ${result.quote.bidAmount} successfully registered for ${result.rfq.id}. Status updated to Evaluating.`
        },
        { status: 201 }
      );
    }

    // 2. Action: Award RFQ and generate official Work Order & Escrow PO
    if (data.action === "award") {
      if (["vendor", "contractor", "leasing_manager"].includes(auth.role)) {
        return NextResponse.json({ error: "Forbidden: Only property owner/management can award RFQs" }, { status: 403 });
      }
      if (!data.rfqId || !data.vendorName) {
        return NextResponse.json(
          { error: "Missing required rfqId or vendorName to award contract." },
          { status: 400 }
        );
      }

      const result = await awardRfq(
        data.rfqId,
        data.vendorName,
        data.auditNotes,
        data.milestoneSplit,
        data.escrowHold !== false,
        { orgId: auth.orgId, isSuperAdmin: auth.isSuperAdmin }
      );

      if (!result) {
        return NextResponse.json(
          { error: `RFQ with ID ${data.rfqId} not found or access denied.` },
          { status: 404 }
        );
      }

      return NextResponse.json(
        {
          success: true,
          rfq: result.rfq,
          workOrder: result.workOrder,
          message: `Contract officially awarded to ${data.vendorName}. Work Order ${result.workOrder.id} generated with Escrow PO.`
        },
        { status: 200 }
      );
    }

    // 3. Default: Create and publish a new RFQ to the marketplace
    if (["vendor", "contractor"].includes(auth.role)) {
      return NextResponse.json({ error: "Forbidden: Vendors cannot create owner RFQs" }, { status: 403 });
    }
    const title = data.title;
    const property = data.property || data.propertyId || "Commercial Campus";
    const category = data.category || "MEP";
    const scopeOfWork = data.scope || data.scopeOfWork || "General Facility Works";

    if (!title) {
      return NextResponse.json(
        { error: "Missing required field: title." },
        { status: 400 }
      );
    }

    const newRfq = await createRfq({
      orgId: auth.orgId,
      propertyId: data.propertyId,
      title,
      property,
      category,
      subCategory: data.subCategory || "General Maintenance",
      scopeOfWork,
      desc: scopeOfWork,
      manpowerRequired: data.manpower ? parseInt(data.manpower) : 3,
      frequency: data.frequency || "Monthly",
      contractDuration: data.contractDuration || "1 Year",
      deadline: data.deadline
    });

    return NextResponse.json(
      {
        success: true,
        rfq: newRfq,
        message: "RFQ published successfully and dispatched to verified vendor marketplace network."
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Error processing RFQ operation:", error);
    return NextResponse.json(
      { error: "Failed to process RFQ operation in marketplace database." },
      { status: 500 }
    );
  }
}
