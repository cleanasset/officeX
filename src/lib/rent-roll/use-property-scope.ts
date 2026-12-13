"use client";

import { useEffect, useState } from "react";

export interface PropertyScopeState {
  propertyId: string;
  propertyName: string;
  isAll: boolean;
  scopeReady: boolean;
}

/**
 * Subscribes a client page to the global Topbar PropertySelector (`officex-property-change`
 * and `officex_selected_property` localStorage), avoiding an unfiltered initial flash.
 */
export function usePropertyScope(): PropertyScopeState {
  const [propertyId, setPropertyId] = useState<string>("all");
  const [propertyName, setPropertyName] = useState<string>("All Properties");
  const [scopeReady, setScopeReady] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const syncFromStorage = () => {
      const savedId = (localStorage.getItem("officex_selected_property") || "all").trim() || "all";
      const savedName = (localStorage.getItem("officex_selected_property_name") || "All Properties").trim() || "All Properties";
      setPropertyId(savedId);
      setPropertyName(savedId === "all" ? "All Properties" : savedName);
      setScopeReady(true);
    };

    syncFromStorage();

    const handlePropertyChange = (e: Event) => {
      const detail = (e as CustomEvent<{ propertyId?: string; propertyName?: string }>).detail;
      if (detail?.propertyId) {
        const nextId = detail.propertyId.trim() || "all";
        setPropertyId(nextId);
        setPropertyName(nextId === "all" ? "All Properties" : (detail.propertyName || "Selected Property"));
        setScopeReady(true);
      } else {
        syncFromStorage();
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === "officex_selected_property" || e.key === "officex_selected_property_name") {
        syncFromStorage();
      }
    };

    window.addEventListener("officex-property-change", handlePropertyChange);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("officex-property-change", handlePropertyChange);
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  return {
    propertyId,
    propertyName,
    isAll: propertyId === "all",
    scopeReady,
  };
}
