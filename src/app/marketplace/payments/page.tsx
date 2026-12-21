import { redirect } from "next/navigation";

export default function LegacyMarketplacePaymentsRedirect() {
  redirect("/fm-marketplace/payments");
}
