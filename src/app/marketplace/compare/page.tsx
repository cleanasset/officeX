import { redirect } from "next/navigation";

export default async function LegacyMarketplaceCompareRedirect({
  searchParams,
}: {
  searchParams: Promise<{ id?: string; rfqId?: string }>;
}) {
  const sp = await searchParams;
  const id = sp.id || sp.rfqId;
  redirect(id ? `/fm-marketplace/compare?id=${encodeURIComponent(id)}` : "/fm-marketplace/compare");
}
