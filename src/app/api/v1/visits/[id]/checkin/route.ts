import { NextRequest } from "next/server";
import { POST as checkinHandler } from "@/app/api/vc/visitors/check-in/route";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const body = await req.json().catch(() => ({}));
  const proxyReq = new NextRequest(req.url, {
    method: "POST",
    headers: req.headers,
    body: JSON.stringify({
      ...body,
      visitId: id,
    }),
  });
  return checkinHandler(proxyReq);
}
