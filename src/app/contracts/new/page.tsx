"use client";

import React from "react";
import { useRouter } from "next/navigation";
import PropertyHierarchyModal from "@/components/rent-roll/PropertyHierarchyModal";
import { usePermission } from "@/lib/rent-roll/use-permission";

export default function StandaloneNewContractPage() {
  const router = useRouter();
  const { isOwner, isAdmin } = usePermission();
  const targetRoute = isOwner || isAdmin ? "/properties/rent-roll" : "/contracts";

  return (
    <div className="min-h-screen bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-0 sm:p-4">
      <PropertyHierarchyModal
        isOpen={true}
        initialTab="contract"
        onClose={() => router.push(targetRoute)}
        onSuccess={() => router.push(targetRoute)}
      />
    </div>
  );
}
