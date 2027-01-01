import { NextResponse } from "next/server";
import { getAuthContext, isAuthenticated } from "@/lib/rent-roll/auth-context";
import { hasAllowedRole, RR_FINANCIAL_READ_ROLES } from "@/lib/rent-roll/permissions";

export const revalidate = 0;

/**
 * GET /api/sync/tally/connector
 * Downloads a zero-dependency Node.js TallyPrime sync agent tailored to the current OfficeX origin.
 * End users run it on their own Windows TallyPrime PC with their own per-org Sync Token.
 */
export async function GET(req: Request) {
  if (!isAuthenticated(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const auth = getAuthContext(req);
  if (!hasAllowedRole(auth, RR_FINANCIAL_READ_ROLES)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const origin = new URL(req.url).origin;
  const format = new URL(req.url).searchParams.get("format") || "mjs";

  if (format === "bat") {
    const bat = [
      "@echo off",
      "title OfficeX TallyPrime Sync Bridge",
      "echo ================================================",
      "echo   OfficeX -^> TallyPrime Local Sync Bridge",
      "echo ================================================",
      "if \"%OFFICEX_TALLY_TOKEN%\"==\"\" (",
      "  set /p OFFICEX_TALLY_TOKEN=Paste your OfficeX Tally Sync Token: ",
      ")",
      "node \"%~dp0officex-tally-sync.mjs\"",
      "pause",
    ].join("\r\n");

    return new NextResponse(bat, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="run-officex-tally.bat"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const script = `// OfficeX -> TallyPrime Local Sync Bridge (zero dependencies, Node.js 18+)
// Usage: set OFFICEX_TALLY_TOKEN=oxt_... && node officex-tally-sync.mjs
const OFFICEX_URL = process.env.OFFICEX_URL || ${JSON.stringify(origin)};
const TOKEN = (process.env.OFFICEX_TALLY_TOKEN || "").trim();
const TALLY_URL = process.env.TALLY_URL || "http://localhost:9000";
const PERIOD = process.env.OFFICEX_PERIOD || "all";

if (!TOKEN) {
  console.error("ERROR: Set OFFICEX_TALLY_TOKEN (generated inside OfficeX -> Tally Sync).");
  process.exit(1);
}

function parseNum(xml, tag) {
  const m = xml.match(new RegExp("<" + tag + ">(\\\\d+)</" + tag + ">", "i"));
  return m ? Number(m[1]) : 0;
}

function parseLineError(xml) {
  const m = xml.match(/<LINEERROR>([\\\\s\\\\S]*?)<\\\\/LINEERROR>/i);
  return m ? m[1].trim() : "";
}

async function postToTally(xmlPayload) {
  const res = await fetch(TALLY_URL, {
    method: "POST",
    headers: { "Content-Type": "text/xml; charset=utf-8" },
    body: xmlPayload,
  });
  const text = await res.text();
  return {
    status: res.status,
    text,
    created: parseNum(text, "CREATED"),
    altered: parseNum(text, "ALTERED"),
    errors: parseNum(text, "ERRORS"),
    lineError: parseLineError(text),
  };
}

async function run() {
  console.log("Fetching pending vouchers from", OFFICEX_URL, "...");
  const pull = await fetch(\`\${OFFICEX_URL}/api/sync/tally/bridge?period=\${encodeURIComponent(PERIOD)}\`, {
    headers: { "X-OfficeX-Tally-Token": TOKEN },
  });
  const data = await pull.json();
  if (!pull.ok || !data.success) {
    console.error("OfficeX pull failed:", data.error || pull.status);
    process.exit(1);
  }
  console.log(\`Company: \${data.company_name} | Pending: \${data.pending_count} | Already synced skipped: \${data.skipped_already_synced}\`);
  if (data.pending_count === 0) {
    console.log("Everything is already up to date in TallyPrime.");
    return;
  }

  console.log("Step 1/2: Ensuring Tally Ledger Masters exist...");
  const mRes = await postToTally(data.masters_xml);
  console.log(\`Masters -> CREATED=\${mRes.created} ALTERED=\${mRes.altered} ERRORS=\${mRes.errors}\${mRes.lineError ? " | " + mRes.lineError : ""}\`);

  console.log("Step 2/2: Importing Vouchers into TallyPrime...");
  const vRes = await postToTally(data.vouchers_xml);
  console.log(\`Vouchers -> CREATED=\${vRes.created} ALTERED=\${vRes.altered} ERRORS=\${vRes.errors}\${vRes.lineError ? " | " + vRes.lineError : ""}\`);

  await fetch(\`\${OFFICEX_URL}/api/sync/tally/bridge\`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-OfficeX-Tally-Token": TOKEN },
    body: JSON.stringify({
      ids: data.ids,
      created: vRes.created,
      altered: vRes.altered,
      errors: vRes.errors,
      summary: \`Masters(C:\${mRes.created},E:\${mRes.errors}) Vouchers(C:\${vRes.created},A:\${vRes.altered},E:\${vRes.errors})\${vRes.lineError ? " " + vRes.lineError : ""}\`,
    }),
  });

  if (vRes.errors > 0) {
    console.error("Completed with TallyPrime errors. Check Tally Company Name & Day Book.");
    process.exit(1);
  }
  console.log("SUCCESS: All pending vouchers synced into TallyPrime!");
}

run().catch((err) => {
  console.error("FATAL:", err.message || err);
  console.error("Make sure TallyPrime is open with Port 9000 enabled (F1 -> Settings -> Connectivity -> Client/Server -> Both).");
  process.exit(1);
});
`;

  return new NextResponse(script, {
    status: 200,
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Content-Disposition": `attachment; filename="officex-tally-sync.mjs"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
