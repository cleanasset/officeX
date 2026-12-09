"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  parseLocationFromAddress,
  INDIAN_STATES_CITIES,
  matchCanonicalIndianState,
  matchCanonicalIndianCity,
} from "@/lib/india-locations";
import {
  MapPin,
  Search,
  Loader2,
  X,
  CheckCircle2,
  Building2,
  Sparkles,
  Globe,
  Navigation,
} from "lucide-react";

export interface AddressAutofillResult {
  fullAddress: string;
  streetAddress: string;
  pincode: string;
  city: string;
  state: string;
  country: string;
  microMarket: string;
  latitude: number | null;
  longitude: number | null;
}

interface GoogleAddressAutocompleteProps {
  value: string;
  onChange: (val: string) => void;
  onAddressSelect: (result: AddressAutofillResult) => void;
  placeholder?: string;
  label?: string;
  required?: boolean;
  className?: string;
  hint?: string;
}

export default function GoogleAddressAutocomplete({
  value,
  onChange,
  onAddressSelect,
  placeholder = "Search property address, landmark, building...",
  label = "Property Address",
  required = false,
  className = "",
  hint = "Type any building, landmark, or street name. Selecting an address autofills City, State & Pincode.",
}: GoogleAddressAutocompleteProps) {
  const [query, setQuery] = useState(value || "");
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const [autofilledBadge, setAutofilledBadge] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceTimer = useRef<NodeJS.Timeout | null>(null);

  // Sync internal query if external value changes (e.g. from parent reset or edit)
  useEffect(() => {
    setQuery(value || "");
  }, [value]);

  // Click outside listener to dismiss dropdown
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Live search handler hitting our multi-engine / Google geocode endpoint
  const fetchSuggestions = async (searchQuery: string) => {
    if (!searchQuery || searchQuery.trim().length < 2) {
      setSuggestions([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(searchQuery.trim())}`);
      if (res.ok) {
        const data = await res.json();
        const results = Array.isArray(data.results) ? data.results : [];
        setSuggestions(results);
        setIsOpen(results.length > 0);
        setSelectedIndex(-1);
      }
    } catch (err) {
      console.warn("Geocode suggestions fetch error:", err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setQuery(val);
    onChange(val);
    setAutofilledBadge(null);

    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
    }

    if (val.trim().length < 2) {
      setSuggestions([]);
      setIsOpen(false);
      return;
    }

    debounceTimer.current = setTimeout(() => {
      fetchSuggestions(val);
    }, 280);
  };

  const handleClear = () => {
    setQuery("");
    onChange("");
    setSuggestions([]);
    setIsOpen(false);
    setAutofilledBadge(null);
    inputRef.current?.focus();
  };

  const handleSelect = async (item: any) => {
    // Extract clean street address vs complete display name
    const bName = item.buildingName || "";
    let fAddress = item.fullAddress || item.displayName || "";
    
    // Choose clean street address representation
    let streetAddress = fAddress;
    if (bName && !fAddress.toLowerCase().startsWith(bName.toLowerCase())) {
      streetAddress = `${bName}, ${fAddress}`;
    }

    let finalLat = item.latitude ?? null;
    let finalLng = item.longitude ?? null;
    let resolvedCity = item.city || "";
    let resolvedState = item.state || "";
    let resolvedPin = item.pincode || "";
    const isValidIndianPin = (pin?: string | null) =>
      Boolean(pin && /^(1[1-9]|2[0-8]|3[0-46-9]|4\d|5[0-36-9]|6[0-47-9]|7\d|8[0-5])\d{4}$/.test(pin.trim()));

    if (resolvedPin && !isValidIndianPin(resolvedPin) && (!item.country || /india/i.test(item.country))) {
      resolvedPin = "";
    }

    // 0. If item has a placeId (from Google Places API), fetch official coordinates & exact details
    if (item.placeId) {
      try {
        const detailRes = await fetch(`/api/geocode?place_id=${encodeURIComponent(item.placeId)}`);
        if (detailRes.ok) {
          const detailData = await detailRes.json();
          if (detailData.result) {
            const dr = detailData.result;
            if (dr.latitude !== null && dr.latitude !== undefined) finalLat = dr.latitude;
            if (dr.longitude !== null && dr.longitude !== undefined) finalLng = dr.longitude;
            if (dr.city) resolvedCity = dr.city;
            if (dr.state) resolvedState = dr.state;
            resolvedPin = dr.pincode && isValidIndianPin(dr.pincode) ? dr.pincode : "";
            if (dr.area && !item.area) item.area = dr.area;
            if (dr.fullAddress) {
              fAddress = dr.fullAddress;
              streetAddress = dr.fullAddress;
            }
          }
        }
      } catch (err) {
        console.warn("Place details query exception:", err);
      }
    }

    // 1. If city or state is missing, query geocode endpoint consistently for THIS place only
    if (!resolvedCity || !resolvedState) {
      if (finalLat && finalLng) {
        try {
          const revRes = await fetch(`/api/geocode?lat=${finalLat}&lon=${finalLng}`);
          if (revRes.ok) {
            const revData = await revRes.json();
            const first = revData.results?.[0];
            if (first) {
              if (!resolvedCity && first.city) resolvedCity = first.city;
              if (!resolvedState && first.state) resolvedState = first.state;
              if (!resolvedPin && isValidIndianPin(first.pincode)) resolvedPin = first.pincode;
            }
          }
        } catch (_) {}
      } else {
        try {
          const queryTerm = item.fullAddress || item.displayName || streetAddress;
          const res = await fetch(`/api/geocode?q=${encodeURIComponent(queryTerm)}`);
          if (res.ok) {
            const d = await res.json();
            const normTarget = (item.buildingName || streetAddress || "").toLowerCase().trim();
            const found = (d.results || []).find((r: any) => {
              const rName = (r.buildingName || r.fullAddress || "").toLowerCase();
              return normTarget && (rName.startsWith(normTarget) || rName.includes(normTarget));
            });
            if (found) {
              if (finalLat === null) finalLat = found.latitude;
              if (finalLng === null) finalLng = found.longitude;
              if (!resolvedCity && found.city) resolvedCity = found.city;
              if (!resolvedState && found.state) resolvedState = found.state;
              if (!resolvedPin && isValidIndianPin(found.pincode)) resolvedPin = found.pincode;
            }
          }
        } catch (_) {}
      }
    }

    // 2. High-precision address parser fallback
    const fullSearchStr = [streetAddress, fAddress, item.displayName, item.buildingName, item.area].filter(Boolean).join(", ");
    const parsedLoc = parseLocationFromAddress(fullSearchStr);
    if (!resolvedCity && parsedLoc.city) resolvedCity = parsedLoc.city;
    if (!resolvedState && parsedLoc.state) resolvedState = parsedLoc.state;
    if (!resolvedPin && isValidIndianPin(parsedLoc.pincode)) resolvedPin = parsedLoc.pincode || "";
    if (resolvedPin && !isValidIndianPin(resolvedPin)) resolvedPin = "";
    const resolvedMicroMarket = item.area || parsedLoc.microMarket || bName || "";

    // 3. Canonically normalize State
    if (resolvedState) {
      resolvedState = matchCanonicalIndianState(resolvedState) || resolvedState;
    }

    // 4. State & City cross-inference
    if (resolvedState && !resolvedCity) {
      const stateCities = INDIAN_STATES_CITIES[resolvedState] || [];
      if (stateCities.length > 0) resolvedCity = stateCities[0];
    } else if (resolvedCity && !resolvedState) {
      for (const [st, cList] of Object.entries(INDIAN_STATES_CITIES)) {
        if (cList.some((c) => c.toLowerCase() === resolvedCity.toLowerCase())) {
          resolvedState = st;
          break;
        }
      }
    }

    if (resolvedCity && resolvedState) {
      resolvedCity = matchCanonicalIndianCity(resolvedState, resolvedCity) || resolvedCity;
    }

    const payload: AddressAutofillResult = {
      fullAddress: fAddress,
      streetAddress: streetAddress,
      pincode: resolvedPin,
      city: resolvedCity,
      state: resolvedState,
      country: item.country || "India",
      microMarket: resolvedMicroMarket,
      latitude: finalLat,
      longitude: finalLng,
    };

    setQuery(streetAddress);
    setIsOpen(false);
    setSuggestions([]);
    setSelectedIndex(-1);

    // Call parent autofill directly with the fully resolved address payload
    onAddressSelect(payload);

    // Show confirmation badge
    const detailParts = [payload.city, payload.state, payload.pincode ? `PIN: ${payload.pincode}` : ""]
      .filter(Boolean)
      .join(", ");
    setAutofilledBadge(detailParts ? `Autofilled: ${detailParts}` : "Address Autofilled from Google Maps");
  };

  // Keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen || suggestions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
    } else if (e.key === "Enter") {
      if (selectedIndex >= 0 && selectedIndex < suggestions.length) {
        e.preventDefault();
        handleSelect(suggestions[selectedIndex]);
      }
    } else if (e.key === "Escape") {
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <div className="flex items-center justify-between mb-1.5">
          <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
            <MapPin size={13} className="text-red-500 shrink-0" />
            <span>{label.replace(/\s*\*+$/, "")}</span>
            {required && <span className="text-rose-500 font-bold">*</span>}
          </label>
        </div>
      )}

      {/* Main Autocomplete Input */}
      <div className="relative group">
        <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400 group-focus-within:text-[#0D7B6C] transition-colors">
          {isLoading ? (
            <Loader2 size={15} className="animate-spin text-[#0D7B6C]" />
          ) : (
            <MapPin size={15} className="text-red-500" />
          )}
        </div>

        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={handleInputChange}
          onFocus={() => {
            if (suggestions.length > 0) setIsOpen(true);
          }}
          onBlur={() => {
            setTimeout(() => {
              setIsOpen(false);
              if (query && query.trim().length > 3) {
                const parsed = parseLocationFromAddress(query);
                if (parsed.city || parsed.state || parsed.pincode) {
                  onAddressSelect({
                    fullAddress: query,
                    streetAddress: query,
                    pincode: parsed.pincode || "",
                    city: parsed.city || "",
                    state: parsed.state || "",
                    country: "India",
                    microMarket: parsed.microMarket || "",
                    latitude: null,
                    longitude: null,
                  });
                  const detailParts = [parsed.city, parsed.state, parsed.pincode ? `PIN: ${parsed.pincode}` : ""]
                    .filter(Boolean)
                    .join(", ");
                  if (detailParts) {
                    setAutofilledBadge(`Autofilled: ${detailParts}`);
                  }
                }
              }
            }, 250);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          required={required}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          data-form-type="other"
          title={query}
          className="w-full pl-9 pr-10 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:border-[#0D7B6C] focus:ring-2 focus:ring-[#0D7B6C]/10 outline-none transition shadow-2xs truncate"
        />

        {query && (
          <button
            type="button"
            onClick={handleClear}
            className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 transition"
            title="Clear address"
          >
            <X size={14} />
          </button>
        )}
      </div>

      {/* Helpful Hint / Success Autofill Badge */}
      <div className="mt-1 flex items-center justify-between">
        {autofilledBadge ? (
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-lg border border-emerald-200 animate-in fade-in duration-200">
            <CheckCircle2 size={12} className="shrink-0 text-emerald-600" />
            <span>{autofilledBadge}</span>
          </div>
        ) : (
          hint && <p className="text-[11px] text-slate-500 font-normal">{hint}</p>
        )}
      </div>

      {/* Google Maps Style Suggestions Popover */}
      {isOpen && suggestions.length > 0 && (
        <div className="absolute z-50 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden max-h-72 overflow-y-auto animate-in fade-in slide-in-from-top-1 duration-150">
          <div className="px-3 py-1.5 bg-slate-50/90 border-b border-slate-100 flex items-center justify-between text-[10px] font-bold text-slate-500">
            <span className="flex items-center gap-1">
              <Sparkles size={11} className="text-teal-600" />
              Official Google Maps Suggestions
            </span>
            <span>Click to autofill PIN, City & State</span>
          </div>

          <div className="divide-y divide-slate-100">
            {suggestions.map((item, idx) => {
              const isSelected = selectedIndex === idx;
              const title = item.buildingName || item.displayName?.split(",")?.[0] || "Location";
              const subtitle = item.fullAddress || item.displayName || "";

              return (
                <button
                  key={item.id || idx}
                  type="button"
                  onClick={() => handleSelect(item)}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`w-full text-left px-3.5 py-2.5 flex items-start gap-3 transition cursor-pointer ${
                    isSelected ? "bg-teal-50/80 text-teal-950" : "hover:bg-slate-50/80 text-slate-800"
                  }`}
                >
                  <div
                    className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      isSelected ? "bg-red-100 text-red-600" : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    <MapPin size={14} className="text-red-500" />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {title}
                      </span>
                      {item.city && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                          {item.city}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">
                      {subtitle}
                    </p>
                    {item.pincode && (
                      <span className="inline-block mt-1 text-[10px] font-mono font-bold text-teal-700 bg-teal-50 px-1.5 py-0.2 rounded border border-teal-200/50">
                        PIN: {item.pincode}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="px-3 py-1.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[10px] text-slate-400">
            <span>Powered by Google Maps & Global Geocoding</span>
            <kbd className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[9px] font-mono">
              ESC to close
            </kbd>
          </div>
        </div>
      )}
    </div>
  );
}
