import "dotenv/config";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { signSessionToken } from "@/lib/auth-server";
import { GET as getInvoicePdf } from "@/app/api/invoices/[id]/pdf/route";

const EMAIL = "jiyapatel181224@gmail.com";
const INVOICE_ID = "e406d99a-4800-41e4-9d8b-b0ed013ecbc3";

async function main() {
  const token = signSessionToken({ email: EMAIL, roleKey: "owner", isSuperAdmin: false });

  const makeReq = (qs = "") =>
    new NextRequest(`http://localhost:3000/api/invoices/${INVOICE_ID}/pdf${qs}`, {
      method: "GET",
      headers: {
        cookie: `officex_session_token=${token}; officex_user_email=${encodeURIComponent(EMAIL)}`,
      },
    });

  const htmlRes = await getInvoicePdf(makeReq(""), { params: Promise.resolve({ id: INVOICE_ID }) });
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();

  assert.ok(!html.includes("8.63%"), "Must not print misleading 8.63% TDS label");
  assert.ok(!html.includes("Commercial Escrow Bank"), "Must not print placeholder Commercial Escrow Bank");
  assert.ok(!html.includes("Contact:</span> —"), "Must not print Contact: —");
  assert.ok(!html.includes("ahmedabad, Ahmedabad"), "Must not duplicate Ahmedabad");
  assert.ok(!html.includes("bhakti towers, bhakti towers Tower 1"), "Must not repeat bhakti towers 3 times");

  assert.ok(html.includes("Commercial Space Lease — Base Rent"), "Missing clean Base Rent label");
  assert.ok(html.includes("Common Area Maintenance (CAM)"), "Missing clean CAM label");
  assert.ok(html.includes("Parking Allocation Charges"), "Missing clean Parking label");
  assert.ok(html.includes("996743"), "Missing 6-digit Parking SAC 996743");
  assert.ok(html.includes("Rent 10%"), "Missing Rent 10% TDS label");

  const jsonRes = await getInvoicePdf(makeReq("?format=json"), { params: Promise.resolve({ id: INVOICE_ID }) });
  assert.equal(jsonRes.status, 200);
  const json = await jsonRes.json();
  console.log("JSON lines:", json.lines.map((l: any) => ({ sl: l.sl_no, desc: l.description, sac: l.sac_code })));
  console.log("Supplier address:", json.supplier.address);
  console.log("Supplier bank:", json.supplier.bank);
  console.log("INVOICE PDF UNIVERSAL FORMATTING CHECK PASSED!");
  process.exit(0);
}

main().catch((err) => {
  console.error("PDF CHECK FAILED:", err);
  process.exit(1);
});
