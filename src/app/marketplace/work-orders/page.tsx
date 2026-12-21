import { redirect } from "next/navigation";

export default function LegacyMarketplaceWorkOrdersRedirect() {
  redirect("/fm-marketplace/work-orders");
}
