import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "OfficeX Property Marketplace — Commercial Spaces & Leasing",
  description: "Discover verified commercial office spaces, coworking hubs, and managed floors across Delhi NCR. Direct enquiries, guided site visits, LOIs, and leases.",
};

export default function MarketplaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
