import { NextResponse } from "next/server";
import crypto from "crypto";
import { validateCsrfOrResponse } from "@/lib/csrf";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { readOrgKv, writeOrgKv } from "@/lib/org-kv-store";

const TICKETS_KV_NS = "helpdesk_tickets";

export type TicketPriority = "Critical" | "High" | "Medium" | "Low";
export type TicketStatus = "open" | "assigned" | "in-progress" | "resolved" | "closed";

export interface Ticket {
  id: string;
  title: string;
  category: string;
  priority: TicketPriority;
  status: TicketStatus;
  assignee: string;
  location: string;
  asset?: string;
  slaDeadline: string;
  slaRemaining: string;
  slaState: "Normal" | "At Risk" | "Breached";
  created: string;
  requester: string;
  description?: string;
  unit?: string;
  createdAtTimestamp: number;
  orgId?: string;
  userId?: string;
  userEmail?: string;
}

export async function GET(request: Request) {
  if (!isAuthenticated(request)) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }
  const auth = getAuthContext(request);
  const { searchParams } = new URL(request.url);
  const orgKey = auth.orgId || (auth.isSuperAdmin ? (searchParams.get("orgId") || "platform") : "");
  if (!orgKey) {
    return NextResponse.json({ error: "Organization context required" }, { status: 403 });
  }

  const status = searchParams.get("status");
  const priority = searchParams.get("priority");
  const unit = searchParams.get("unit");

  const stored = await readOrgKv<Ticket[]>(TICKETS_KV_NS, orgKey, []);
  let result = stored.filter((t) => auth.isSuperAdmin || !t.orgId || t.orgId === auth.orgId);

  // Strict role isolation: tenants only see tickets created by themselves or matching their email
  if (auth.role === "occupant" || auth.role === "tenant") {
    result = result.filter(
      (t) =>
        Boolean(auth.userEmail && t.userEmail?.toLowerCase() === auth.userEmail.toLowerCase()) ||
        (Boolean(auth.userId) && t.userId === auth.userId) ||
        Boolean(auth.userEmail && t.requester.toLowerCase().includes(auth.userEmail.toLowerCase()))
    );
  }

  if (status && status !== "all") {
    result = result.filter((t) => t.status === status);
  }
  if (priority && priority !== "all") {
    result = result.filter((t) => t.priority.toLowerCase() === priority.toLowerCase());
  }
  if (unit) {
    result = result.filter((t) => t.unit?.toLowerCase() === unit.toLowerCase());
  }

  // Sort newest first
  result.sort((a, b) => b.createdAtTimestamp - a.createdAtTimestamp);

  return NextResponse.json({
    success: true,
    count: result.length,
    tickets: result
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
    if (auth.role === "auditor") {
      return NextResponse.json({ error: "Forbidden: Auditors have read-only access" }, { status: 403 });
    }
    const body = await request.json();
    const { title, category, priority, unit, area, description, requester, propertyName } = body;

    const orgKey = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgKey) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    if (!title || !category) {
      return NextResponse.json(
        { error: "Missing required fields: title and category." },
        { status: 400 }
      );
    }

    const priorityVal: TicketPriority =
      priority === "Critical" || priority === "High" || priority === "Low"
        ? priority
        : "Medium";

    // SLA Remaining computation
    let slaHours = 4;
    if (priorityVal === "Critical") slaHours = 1;
    else if (priorityVal === "High") slaHours = 2;
    else if (priorityVal === "Low") slaHours = 24;

    const deadlineDate = new Date(Date.now() + slaHours * 3600 * 1000);
    const deadlineTimeStr = deadlineDate.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    });

    const locParts = [propertyName, unit, area].filter(Boolean);
    const newTicket: Ticket = {
      id: `TK-${crypto.randomInt(1000, 9999)}`,
      title,
      category: category.includes("HVAC")
        ? "HVAC"
        : category.includes("Electrical")
        ? "Electrical"
        : category.includes("Plumbing")
        ? "Plumbing"
        : category.includes("Security")
        ? "Security"
        : "Facility",
      priority: priorityVal,
      status: "open",
      assignee: "Unassigned",
      location: locParts.length > 0 ? locParts.join(" · ") : "General Area",
      asset: category.includes("HVAC") ? "HVAC-ZONE-01" : "FAC-ELEC-01",
      slaDeadline: deadlineTimeStr,
      slaRemaining: `${slaHours}h 00m remaining`,
      slaState: priorityVal === "Critical" ? "At Risk" : "Normal",
      created: new Date().toISOString(),
      requester: requester || auth.userEmail || "Tenant User",
      description: description || "Reported via Tenant Self-Service Portal.",
      unit: unit || "",
      createdAtTimestamp: Date.now(),
      orgId: orgKey,
      userId: auth.userId || undefined,
      userEmail: auth.userEmail || undefined,
    };

    const existing = await readOrgKv<Ticket[]>(TICKETS_KV_NS, orgKey, []);
    existing.unshift(newTicket);
    await writeOrgKv(TICKETS_KV_NS, orgKey, existing);

    return NextResponse.json(
      {
        success: true,
        message: "Ticket created and synced to FM Ops Command Centre queue.",
        ticket: newTicket
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("Error creating ticket:", error);
    return NextResponse.json({ error: "Failed to process ticket creation." }, { status: 500 });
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
    if (auth.role === "auditor") {
      return NextResponse.json({ error: "Forbidden: Auditors have read-only access" }, { status: 403 });
    }
    const body = await request.json();
    const { id, status, assignee } = body;

    const orgKey = auth.orgId || (auth.isSuperAdmin ? (body?.orgId || "platform") : "");
    if (!orgKey) {
      return NextResponse.json({ error: "Organization context required" }, { status: 403 });
    }

    const stored = await readOrgKv<Ticket[]>(TICKETS_KV_NS, orgKey, []);
    const ticket = stored.find((t) => t.id === id);
    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }

    if (ticket.orgId && auth.orgId && ticket.orgId !== auth.orgId && !auth.isSuperAdmin) {
      return NextResponse.json({ error: "Access denied to this ticket" }, { status: 403 });
    }

    // Role check: tenants can only update their own tickets and cannot reassign
    if (auth.role === "occupant" || auth.role === "tenant") {
      const isOwner = Boolean(auth.userEmail && ticket.userEmail?.toLowerCase() === auth.userEmail.toLowerCase()) || ticket.userId === auth.userId;
      if (!isOwner) {
        return NextResponse.json({ error: "Access denied to modify this ticket" }, { status: 403 });
      }
      if (assignee && assignee !== ticket.assignee) {
        return NextResponse.json({ error: "Tenants cannot reassign tickets" }, { status: 403 });
      }
    }

    if (status) ticket.status = status;
    if (assignee && auth.role !== "occupant" && auth.role !== "tenant") ticket.assignee = assignee;

    await writeOrgKv(TICKETS_KV_NS, orgKey, stored);

    return NextResponse.json({
      success: true,
      ticket
    });
  } catch (error) {
    console.error("Error updating ticket:", error);
    return NextResponse.json({ error: "Failed to update ticket" }, { status: 500 });
  }
}
