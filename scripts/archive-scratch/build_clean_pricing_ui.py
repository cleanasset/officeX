# coding: utf-8
import sys

code = '''
      {/* =========================================================================
          TAB: MASTER PRICING & TARIFFS CONTROL CENTER
          ========================================================================= */}
      {activeTab === "pricing" && (
        <div className="space-y-6">
          {/* Main Pricing Matrix Card */}
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-xs space-y-6">
            
            {/* Top Header & Save Control */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-100 pb-5">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-black text-slate-900 tracking-tight">Commercial Tariffs &amp; Statutory GST Architecture</h2>
                  <span className="px-2.5 py-0.5 rounded-full bg-teal-100 text-teal-800 text-[10px] font-black uppercase tracking-wider border border-teal-200">
                    Dual-Panel Matrix
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  Configure individual pricing on one side and dedicated GST taxation options on the other side for every Marketplace tier and SaaS subscription.
                </p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <button
                  disabled={pricingSaving || !pricingConfig}
                  onClick={handleSavePricing}
                  className="px-6 py-2.5 rounded-xl bg-[#0F8B7D] hover:bg-teal-700 text-white font-bold text-xs flex items-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-60"
                >
                  <Save size={15} />
                  <span>{pricingSaving ? "Persisting to Database..." : "Save & Activate All Tariffs"}</span>
                </button>
              </div>
            </div>

            {pricingLoading || !pricingConfig ? (
              <div className="p-16 text-center text-slate-400 space-y-2">
                <RefreshCw size={24} className="animate-spin mx-auto text-teal-600" />
                <p className="text-xs font-semibold">Loading commercial pricing matrix from system KV store...</p>
              </div>
            ) : (() => {
              const globalSacCode = pricingConfig.taxConfig?.sacCode || "997212";
              const globalGstEnabled = pricingConfig.taxConfig?.enabled !== false;
              const globalGstRate = Number(pricingConfig.taxConfig?.gstRatePct) || 18;
              const globalGstMode = pricingConfig.taxConfig?.gstMode || "exclusive";

              // Per-Item Tax Helper
              const getItemTax = (itemKey: string) => {
                const override = pricingConfig.taxConfig?.itemOverrides?.[itemKey];
                if (override) {
                  return {
                    enabled: override.enabled !== false,
                    gstRatePct: Number(override.gstRatePct) ?? globalGstRate,
                    gstMode: override.gstMode || globalGstMode,
                  };
                }
                return {
                  enabled: globalGstEnabled,
                  gstRatePct: globalGstRate,
                  gstMode: globalGstMode,
                };
              };

              const updateItemTax = (itemKey: string, patch: any) => {
                const current = getItemTax(itemKey);
                const updated = { ...current, ...patch };
                setPricingConfig({
                  ...pricingConfig,
                  taxConfig: {
                    ...pricingConfig.taxConfig,
                    itemOverrides: {
                      ...(pricingConfig.taxConfig?.itemOverrides || {}),
                      [itemKey]: updated,
                    },
                  },
                });
              };

              // Exact Tax Computation
              const calcItemTax = (basePrice: number, itemKey: string) => {
                const tax = getItemTax(itemKey);
                const isEnabled = tax.enabled;
                const rate = isEnabled ? (Number(tax.gstRatePct) || 0) : 0;
                const mode = tax.gstMode;

                let taxable = basePrice;
                let gstAmount = 0;
                let grossTotal = basePrice;

                if (!isEnabled || rate === 0) {
                  return { taxable: basePrice, gstAmount: 0, grossTotal: basePrice, rate: 0, mode, enabled: false };
                }

                if (mode === "inclusive") {
                  taxable = Math.round((basePrice / (1 + rate / 100)) * 100) / 100;
                  gstAmount = Math.round((basePrice - taxable) * 100) / 100;
                  grossTotal = basePrice;
                } else {
                  taxable = basePrice;
                  gstAmount = Math.round(((basePrice * rate) / 100) * 100) / 100;
                  grossTotal = taxable + gstAmount;
                }

                return { taxable, gstAmount, grossTotal, rate, mode, enabled: true };
              };

              // Quick Bulk Tax Applicator
              const applyBulkTax = (opts: { enabled?: boolean; rate?: number; mode?: "exclusive" | "inclusive" }) => {
                const newOverrides: Record<string, any> = { ...(pricingConfig.taxConfig?.itemOverrides || {}) };
                allCommercialItems.forEach((item) => {
                  const existing = getItemTax(item.key);
                  newOverrides[item.key] = {
                    enabled: opts.enabled !== undefined ? opts.enabled : existing.enabled,
                    gstRatePct: opts.rate !== undefined ? opts.rate : existing.gstRatePct,
                    gstMode: opts.mode !== undefined ? opts.mode : existing.gstMode,
                  };
                });
                setPricingConfig({
                  ...pricingConfig,
                  taxConfig: {
                    ...pricingConfig.taxConfig,
                    enabled: opts.enabled !== undefined ? opts.enabled : pricingConfig.taxConfig?.enabled,
                    gstRatePct: opts.rate !== undefined ? opts.rate : pricingConfig.taxConfig?.gstRatePct,
                    gstMode: opts.mode !== undefined ? opts.mode : pricingConfig.taxConfig?.gstMode,
                    itemOverrides: newOverrides,
                  },
                });
                setToast({ text: "Bulk GST options updated across all packages!", type: "success" });
              };

              // Master list of all commercial items
              const allCommercialItems = [
                // 1. Office Marketplace
                {
                  key: "hotDesk",
                  category: "Office Marketplace",
                  categoryType: "marketplace",
                  badge: "Coworking Desk",
                  icon: "Laptop",
                  title: "Hot Desk (Flexi Desk)",
                  desc: "Flexible shared desk in premium open coworking area with high-speed internet & coffee access.",
                  unit: "per desk / mo",
                  price: pricingConfig.officeMarketplace?.hotDeskMonthlyMin ?? 7999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    officeMarketplace: { ...pricingConfig.officeMarketplace, hotDeskMonthlyMin: v }
                  }),
                },
                {
                  key: "dedicatedDesk",
                  category: "Office Marketplace",
                  categoryType: "marketplace",
                  badge: "Assigned Workstation",
                  icon: "Laptop",
                  title: "Dedicated Desk",
                  desc: "Dedicated personal workstation with lockable storage pedestal and 24/7 biometric access.",
                  unit: "per desk / mo",
                  price: pricingConfig.officeMarketplace?.dedicatedDeskMonthlyMin ?? 11999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    officeMarketplace: { ...pricingConfig.officeMarketplace, dedicatedDeskMonthlyMin: v }
                  }),
                },
                {
                  key: "privateCabin",
                  category: "Office Marketplace",
                  categoryType: "marketplace",
                  badge: "Private Office",
                  icon: "Building2",
                  title: "Private Team Cabin",
                  desc: "Fully acoustic-insulated private team office suite with executive executive chairs and whiteboards.",
                  unit: "per cabin / mo",
                  price: pricingConfig.officeMarketplace?.privateCabinMonthlyMin ?? 15999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    officeMarketplace: { ...pricingConfig.officeMarketplace, privateCabinMonthlyMin: v }
                  }),
                },
                {
                  key: "managedOffice",
                  category: "Office Marketplace",
                  categoryType: "marketplace",
                  badge: "Enterprise Suite",
                  icon: "Building2",
                  title: "Managed Enterprise Office",
                  desc: "Custom bespoke buildout floor with dedicated reception, meeting rooms, pantry, and IT server rack.",
                  unit: "per seat / mo",
                  price: pricingConfig.officeMarketplace?.managedOfficeMonthlyMin ?? 18500,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    officeMarketplace: { ...pricingConfig.officeMarketplace, managedOfficeMonthlyMin: v }
                  }),
                },
                {
                  key: "dayPass",
                  category: "Office Marketplace",
                  categoryType: "marketplace",
                  badge: "Instant Access",
                  icon: "Calendar",
                  title: "Coworking Day Pass",
                  desc: "Single-day access ticket to workspace amenities, high-speed WiFi, and cafeteria lounge.",
                  unit: "per pass / day",
                  price: pricingConfig.officeMarketplace?.dayPassRate ?? 499,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    officeMarketplace: { ...pricingConfig.officeMarketplace, dayPassRate: v }
                  }),
                },
                {
                  key: "virtualOffice",
                  category: "Office Marketplace",
                  categoryType: "marketplace",
                  badge: "GST Compliance",
                  icon: "FileText",
                  title: "Virtual Office & Address",
                  desc: "Statutory commercial address registration with mail handling, courier forwarding, and GST NOC.",
                  unit: "per address / mo",
                  price: pricingConfig.officeMarketplace?.virtualOfficeMonthlyMin ?? 1499,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    officeMarketplace: { ...pricingConfig.officeMarketplace, virtualOfficeMonthlyMin: v }
                  }),
                },

                // 2. SaaS Bundles
                {
                  key: "cafmEssentials",
                  category: "All-in-One CAFM Suite",
                  categoryType: "saas_suites",
                  badge: "CAFM Core",
                  icon: "Zap",
                  title: "CAFM Essentials Bundle",
                  desc: "Complete operational foundation: 52-Week PPM, QR Maintenance, Asset Registry, and Visitor Flow.",
                  unit: "per property / mo",
                  price: pricingConfig.saasModules?.cafmEssentialsMonthly ?? 19999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, cafmEssentialsMonthly: v }
                  }),
                },
                {
                  key: "cafmPro",
                  category: "All-in-One CAFM Suite",
                  categoryType: "saas_suites",
                  badge: "CAFM Enterprise Scale",
                  icon: "Zap",
                  title: "CAFM Pro Bundle",
                  desc: "Essentials + Rent Roll automation, CAM reconciliation, and IoT sub-metering engine.",
                  unit: "base rate / mo",
                  price: pricingConfig.saasModules?.cafmProMonthly ?? 39999,
                  sqftPrice: pricingConfig.saasModules?.cafmProRatePerSqft ?? 2.0,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, cafmProMonthly: v }
                  }),
                  setSqftPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, cafmProRatePerSqft: v }
                  }),
                },
                {
                  key: "cafmEnterprise",
                  category: "All-in-One CAFM Suite",
                  categoryType: "saas_suites",
                  badge: "Full Portfolio Platform",
                  icon: "Zap",
                  title: "CAFM Enterprise Portfolio",
                  desc: "Unlimited multi-tower CAFM deployment with Custom ERP APIs, Lease CRM, and dedicated SLA support.",
                  unit: "portfolio base / mo",
                  price: pricingConfig.saasModules?.cafmEnterpriseMonthly ?? 79999,
                  sqftPrice: pricingConfig.saasModules?.cafmEnterpriseRatePerSqft ?? 3.5,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, cafmEnterpriseMonthly: v }
                  }),
                  setSqftPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, cafmEnterpriseRatePerSqft: v }
                  }),
                },

                // 3. SaaS Standalone Modules
                {
                  key: "rentRollStarter",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "Rent Roll Tier 1",
                  icon: "Table",
                  title: "Rent Roll Pro (Starter)",
                  desc: "Automated lease contracts, indexation escalations, and invoice runs for up to 50 active tenants.",
                  unit: "up to 50 tenants / mo",
                  price: pricingConfig.saasModules?.rentRollStarterMonthly ?? 9999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, rentRollStarterMonthly: v }
                  }),
                },
                {
                  key: "rentRollGrowth",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "Rent Roll Tier 2",
                  icon: "Table",
                  title: "Rent Roll Pro (Growth)",
                  desc: "Comprehensive lease tracking, dynamic utility invoicing, and rent collection for up to 200 tenants.",
                  unit: "up to 200 tenants / mo",
                  price: pricingConfig.saasModules?.rentRollGrowthMonthly ?? 24999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, rentRollGrowthMonthly: v }
                  }),
                },
                {
                  key: "rentRollEnterprise",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "Rent Roll Unlimited",
                  icon: "Table",
                  title: "Rent Roll Pro (Enterprise)",
                  desc: "Unlimited tenant leases, multi-entity GST invoicing, automated dunning, and payment gateway sync.",
                  unit: "unlimited tenants / mo",
                  price: pricingConfig.saasModules?.rentRollEnterpriseMonthly ?? 49999,
                  sqftPrice: pricingConfig.saasModules?.rentRollRatePerSqft ?? 1.0,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, rentRollEnterpriseMonthly: v }
                  }),
                  setSqftPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, rentRollRatePerSqft: v }
                  }),
                },
                {
                  key: "ppmModule",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "PPM & QR Asset",
                  icon: "QrCode",
                  title: "52-Week PPM & Asset QR Engine",
                  desc: "Preventive maintenance schedules, digital asset QR tags, mobile engineer checklists, and audit logs.",
                  unit: "per building / mo",
                  price: pricingConfig.saasModules?.ppmModuleMonthly ?? 6999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, ppmModuleMonthly: v }
                  }),
                },
                {
                  key: "visitorModule",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "Access Control",
                  icon: "UserCheck",
                  title: "Visitor Flow & Speed-Gates",
                  desc: "QR pre-invitations, facial recognition turnstile sync, contractor NDA capture, and OTP check-in.",
                  unit: "per speed-gate / mo",
                  price: pricingConfig.saasModules?.visitorModuleMonthly ?? 4999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, visitorModuleMonthly: v }
                  }),
                },
                {
                  key: "complianceModule",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "Statutory Shield",
                  icon: "FileCheck2",
                  title: "Statutory Compliance Calendar",
                  desc: "Fire safety NOCs, lift licenses, pollution control consents, and factory inspectorate compliance tracker.",
                  unit: "per property / mo",
                  price: pricingConfig.saasModules?.complianceModuleMonthly ?? 3999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, complianceModuleMonthly: v }
                  }),
                },
                {
                  key: "leaseCrm",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "Deal Pipeline",
                  icon: "Briefcase",
                  title: "Commercial Lease Dealflow CRM",
                  desc: "Broker lead tracking, RFP/LOI generation, tenant fit-out approvals, and space vacancy pipeline.",
                  unit: "per leasing team / mo",
                  price: pricingConfig.saasModules?.leaseCrmMonthly ?? 5999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, leaseCrmMonthly: v }
                  }),
                },
                {
                  key: "helpdeskModule",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "Tenant Experience",
                  icon: "MessageSquare",
                  title: "Tenant Helpdesk & Room Booking",
                  desc: "Multi-tenant ticketing with SLA breach alarms, conference room credit booking, and amenity passes.",
                  unit: "per building / mo",
                  price: pricingConfig.saasModules?.helpdeskModuleMonthly ?? 3499,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, helpdeskModuleMonthly: v }
                  }),
                },
                {
                  key: "camModule",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "CAM Auditor",
                  icon: "Receipt",
                  title: "CAM Reconciliation Engine",
                  desc: "Common area maintenance budgeting, proportionate tenant expense sharing, and audit certificates.",
                  unit: "per property / mo",
                  price: pricingConfig.saasModules?.camModuleMonthly ?? 3999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, camModuleMonthly: v }
                  }),
                },
                {
                  key: "submeteringModule",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "IoT Energy",
                  icon: "RotateCcw",
                  title: "Smart Sub-metering & Utilities",
                  desc: "Automated DG & Grid electric meter billing with dual-source tariffs and daily consumption alerts.",
                  unit: "per building / mo",
                  price: pricingConfig.saasModules?.submeteringModuleMonthly ?? 2499,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, submeteringModuleMonthly: v }
                  }),
                },
                {
                  key: "tenantPaymentGateway",
                  category: "Standalone SaaS Module",
                  categoryType: "saas_modules",
                  badge: "Fintech Fee",
                  icon: "CreditCard",
                  title: "Tenant Payment Gateway Fee",
                  desc: "Platform processing fee percentage charged on online tenant rent payments & card collections.",
                  unit: "% per transaction",
                  price: pricingConfig.saasModules?.tenantPaymentGatewayFeePct ?? 1.2,
                  isPercentage: true,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    saasModules: { ...pricingConfig.saasModules, tenantPaymentGatewayFeePct: v }
                  }),
                },

                // 4. FM Services & Rates
                {
                  key: "fmEmergencyCallout",
                  category: "FM Marketplace",
                  categoryType: "fm",
                  badge: "Rapid Response",
                  icon: "Wrench",
                  title: "Emergency Callout Fee",
                  desc: "Base emergency dispatch fee for 60-minute critical breakdown support (HVAC, electrical, or plumbing).",
                  unit: "per incident",
                  price: pricingConfig.fmMarketplace?.emergencyCalloutFee ?? 999,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    fmMarketplace: { ...pricingConfig.fmMarketplace, emergencyCalloutFee: v }
                  }),
                },
                {
                  key: "fmDeepCleaning",
                  category: "FM Marketplace",
                  categoryType: "fm",
                  badge: "Sanitization",
                  icon: "Wrench",
                  title: "Deep Cleaning Service",
                  desc: "Industrial grade floor scrubbing, carpet shampooing, facade cleaning, and workstation disinfection.",
                  unit: "per sq.ft (min ₹4,500)",
                  price: pricingConfig.fmMarketplace?.rateCards?.deepCleaningPerSqft ?? 1.8,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    fmMarketplace: {
                      ...pricingConfig.fmMarketplace,
                      rateCards: { ...pricingConfig.fmMarketplace?.rateCards, deepCleaningPerSqft: v }
                    }
                  }),
                },
                {
                  key: "fmHvacAmc",
                  category: "FM Marketplace",
                  categoryType: "fm",
                  badge: "Climate Control",
                  icon: "Wrench",
                  title: "HVAC Annual Maintenance (AMC)",
                  desc: "Comprehensive chiller, VRF/VRV, and AHU servicing including quarterly coil cleaning & gas refills.",
                  unit: "per TR ton / year",
                  price: pricingConfig.fmMarketplace?.rateCards?.hvacAmcPerTonAnnual ?? 2200,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    fmMarketplace: {
                      ...pricingConfig.fmMarketplace,
                      rateCards: { ...pricingConfig.fmMarketplace?.rateCards, hvacAmcPerTonAnnual: v }
                    }
                  }),
                },
                {
                  key: "fmElectricalAudit",
                  category: "FM Marketplace",
                  categoryType: "fm",
                  badge: "Power & Safety",
                  icon: "Wrench",
                  title: "Electrical Safety & Thermography",
                  desc: "Infrared thermal imaging, transformer oil tests, harmonic distortion audits, and earthing checks.",
                  unit: "per sq.ft",
                  price: pricingConfig.fmMarketplace?.rateCards?.electricalAuditPerSqft ?? 1.2,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    fmMarketplace: {
                      ...pricingConfig.fmMarketplace,
                      rateCards: { ...pricingConfig.fmMarketplace?.rateCards, electricalAuditPerSqft: v }
                    }
                  }),
                },
                {
                  key: "fmSecurityGuard",
                  category: "FM Marketplace",
                  categoryType: "fm",
                  badge: "Guarding Services",
                  icon: "ShieldCheck",
                  title: "Security Guard Deployment",
                  desc: "PSARA licensed 8-hour shift security guard with uniform, emergency drills, and perimeter surveillance.",
                  unit: "per guard / mo",
                  price: pricingConfig.fmMarketplace?.rateCards?.securityGuardPerMonth ?? 24000,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    fmMarketplace: {
                      ...pricingConfig.fmMarketplace,
                      rateCards: { ...pricingConfig.fmMarketplace?.rateCards, securityGuardPerMonth: v }
                    }
                  }),
                },
                {
                  key: "fmPlumbing",
                  category: "FM Marketplace",
                  categoryType: "fm",
                  badge: "Piping & Valves",
                  icon: "Wrench",
                  title: "Plumbing Base Callout Visit",
                  desc: "Scheduled master plumber inspection, pressure pump diagnosis, and restroom valve servicing.",
                  unit: "per visit",
                  price: pricingConfig.fmMarketplace?.rateCards?.plumbingBaseVisit ?? 1500,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    fmMarketplace: {
                      ...pricingConfig.fmMarketplace,
                      rateCards: { ...pricingConfig.fmMarketplace?.rateCards, plumbingBaseVisit: v }
                    }
                  }),
                },
                {
                  key: "fmPestControl",
                  category: "FM Marketplace",
                  categoryType: "fm",
                  badge: "Pest Shield",
                  icon: "Wrench",
                  title: "Commercial Pest Control",
                  desc: "Eco-friendly gel-based cockroach, rodent, and termite eradication for commercial offices.",
                  unit: "per sq.ft",
                  price: pricingConfig.fmMarketplace?.rateCards?.pestControlPerSqft ?? 0.75,
                  setPrice: (v: number) => setPricingConfig({
                    ...pricingConfig,
                    fmMarketplace: {
                      ...pricingConfig.fmMarketplace,
                      rateCards: { ...pricingConfig.fmMarketplace?.rateCards, pestControlPerSqft: v }
                    }
                  }),
                },
              ];

              // Filter based on active sub tab
              const filteredCommercialItems = allCommercialItems.filter((item) => {
                if (pricingSubTab === "all") return true;
                if (pricingSubTab === "marketplace") return item.categoryType === "marketplace";
                if (pricingSubTab === "saas_suites") return item.categoryType === "saas_suites";
                if (pricingSubTab === "saas_modules") return item.categoryType === "saas_modules";
                if (pricingSubTab === "fm") return item.categoryType === "fm";
                return true;
              });

              // Currently selected item for the Live Tax Invoice simulator
              const activeSimulatedItem = allCommercialItems.find((i) => i.key === selectedPricingItem) || allCommercialItems[0];
              const simulatedTax = calcItemTax(activeSimulatedItem.price, activeSimulatedItem.key);

              return (
                <div className="space-y-6">

                  {/* SUB-NAVIGATION BAR */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                    <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100/80 rounded-2xl border border-slate-200/80">
                      {[
                        { id: "all", label: "🌟 All Packages", count: allCommercialItems.length },
                        { id: "marketplace", label: "🏢 Office Marketplace", count: 6 },
                        { id: "saas_suites", label: "⚡ CAFM SaaS Suites", count: 3 },
                        { id: "saas_modules", label: "🧩 Standalone SaaS Modules", count: 11 },
                        { id: "fm", label: "🛠️ FM Marketplace", count: 7 },
                        { id: "coupons", label: "🏷️ Discounts & Grants" },
                      ].map((tab) => (
                        <button
                          key={tab.id}
                          onClick={() => setPricingSubTab(tab.id as any)}
                          className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${
                            pricingSubTab === tab.id
                              ? "bg-white text-slate-900 shadow-xs border border-slate-200"
                              : "text-slate-600 hover:text-slate-900 hover:bg-slate-200/60"
                          }`}
                        >
                          <span>{tab.label}</span>
                          {tab.count !== undefined && (
                            <span className={`text-[10px] px-1.5 py-0.2 rounded-md ${
                              pricingSubTab === tab.id ? "bg-teal-100 text-teal-800 font-black" : "bg-slate-200 text-slate-600"
                            }`}>
                              {tab.count}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>

                    {/* Quick Global Info Pill */}
                    <div className="flex items-center gap-3 text-xs text-slate-600">
                      <div className="flex items-center gap-1.5 bg-slate-50 px-3 py-1.5 rounded-xl border border-slate-200">
                        <Tag size={13} className="text-teal-600" />
                        <span>Default SAC Code: <strong className="text-slate-900">{globalSacCode}</strong></span>
                      </div>
                    </div>
                  </div>

                  {/* COUPOUNS TAB */}
                  {pricingSubTab === "coupons" ? (
                    <div className="space-y-6">
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">Discount Coupons &amp; Enterprise Grants</h3>
                          <p className="text-xs text-slate-500">Configure promotional vouchers, client-specific fee waivers, and introductory credits.</p>
                        </div>
                        <button
                          onClick={() => {
                            const code = prompt("Enter new Coupon Code (e.g. WELCOME20):");
                            if (!code) return;
                            const pct = prompt("Enter Discount Percentage (e.g. 20):", "20");
                            if (!pct) return;
                            const existing = pricingConfig.coupons || [];
                            setPricingConfig({
                              ...pricingConfig,
                              coupons: [...existing, { code: code.toUpperCase(), discountPct: Number(pct), active: true }]
                            });
                          }}
                          className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-bold text-xs flex items-center gap-1.5 shadow-xs cursor-pointer"
                        >
                          <Plus size={14} />
                          <span>Create New Coupon</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {(pricingConfig.coupons || [
                          { code: "OFFICEX20", discountPct: 20, active: true },
                          { code: "STARTUP50", discountPct: 50, active: true },
                          { code: "FOUNDERFREE", discountPct: 100, active: false },
                        ]).map((c: any, idx: number) => (
                          <div key={idx} className="p-4 rounded-2xl border border-slate-200 bg-white shadow-xs space-y-3">
                            <div className="flex items-center justify-between">
                              <span className="font-mono text-sm font-black text-teal-800 bg-teal-50 px-2.5 py-1 rounded-lg border border-teal-200">
                                {c.code}
                              </span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                c.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"
                              }`}>
                                {c.active ? "Active" : "Inactive"}
                              </span>
                            </div>
                            <div className="text-xs text-slate-600 flex items-center justify-between">
                              <span>Discount Rate:</span>
                              <span className="text-base font-black text-slate-900">{c.discountPct}% OFF</span>
                            </div>
                            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                              <button
                                onClick={() => {
                                  const list = [...(pricingConfig.coupons || [])];
                                  list[idx] = { ...list[idx], active: !list[idx].active };
                                  setPricingConfig({ ...pricingConfig, coupons: list });
                                }}
                                className="text-teal-700 hover:underline font-semibold"
                              >
                                {c.active ? "Deactivate" : "Activate"}
                              </button>
                              <button
                                onClick={() => {
                                  const list = (pricingConfig.coupons || []).filter((_: any, i: number) => i !== idx);
                                  setPricingConfig({ ...pricingConfig, coupons: list });
                                }}
                                className="text-rose-600 hover:underline font-semibold"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (

                    /* SPLIT DUAL-PANEL LAYOUT (LEFT: PRICING + GST SIDES, RIGHT: LIVE SIMULATOR) */
                    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">

                      {/* ============================================================== */}
                      {/* LEFT COLUMN: PACKAGES CARDS WITH TWO SIDES (PRICING & GST)     */}
                      {/* ============================================================== */}
                      <div className="xl:col-span-8 space-y-4">
                        
                        {/* Section Bar */}
                        <div className="flex items-center justify-between bg-slate-50 border border-slate-200/80 px-4 py-3 rounded-2xl">
                          <div>
                            <span className="text-xs font-black text-slate-800 uppercase tracking-wider">
                              Commercial Packages &amp; Dual-Side Configuration
                            </span>
                            <p className="text-[11px] text-slate-500">
                              Each card provides pricing inputs on the left and dedicated GST options on the right. Click any card to preview in the live invoice simulator.
                            </p>
                          </div>
                          <span className="text-xs font-bold text-teal-700 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-xl">
                            {filteredCommercialItems.length} Available
                          </span>
                        </div>

                        {/* Package Cards List */}
                        <div className="space-y-4">
                          {filteredCommercialItems.map((pkg) => {
                            const isSelected = selectedPricingItem === pkg.key;
                            const tax = getItemTax(pkg.key);
                            const itemPrice = pkg.price;
                            const math = calcItemTax(itemPrice, pkg.key);

                            return (
                              <div
                                key={pkg.key}
                                onClick={() => setSelectedPricingItem(pkg.key)}
                                className={`bg-white rounded-3xl border transition-all duration-200 overflow-hidden cursor-pointer ${
                                  isSelected
                                    ? "border-teal-500 ring-2 ring-teal-500/20 shadow-md"
                                    : "border-slate-200 hover:border-slate-300 shadow-xs"
                                }`}
                              >
                                <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-100">

                                  {/* -------------------------------------------------------- */}
                                  {/* SIDE 1: PRICINGS SIDE (LEFT)                             */}
                                  {/* -------------------------------------------------------- */}
                                  <div className="p-5 md:col-span-6 space-y-4 flex flex-col justify-between">
                                    <div className="space-y-2">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-slate-100 text-slate-700 border border-slate-200">
                                          {pkg.badge}
                                        </span>
                                        <span className="text-[10px] font-semibold text-slate-400">
                                          {pkg.category}
                                        </span>
                                      </div>

                                      <h3 className="text-sm font-black text-slate-900 tracking-tight flex items-center gap-2">
                                        <span>{pkg.title}</span>
                                        {isSelected && (
                                          <span className="w-2 h-2 rounded-full bg-teal-500 animate-pulse" title="Active in Invoice Simulator" />
                                        )}
                                      </h3>

                                      <p className="text-xs text-slate-500 leading-relaxed">
                                        {pkg.desc}
                                      </p>
                                    </div>

                                    {/* Base Price Input Box */}
                                    <div className="space-y-2 pt-2 border-t border-slate-100">
                                      <label className="text-[11px] font-bold text-slate-700 flex items-center justify-between">
                                        <span>Base Price (INR)</span>
                                        <span className="text-[10px] font-normal text-slate-500">{pkg.unit}</span>
                                      </label>

                                      <div className="relative">
                                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-sm">
                                          {pkg.isPercentage ? "%" : "₹"}
                                        </span>
                                        <input
                                          type="number"
                                          step={pkg.isPercentage ? "0.1" : "1"}
                                          value={pkg.price}
                                          onClick={(e) => e.stopPropagation()}
                                          onChange={(e) => pkg.setPrice(Number(e.target.value))}
                                          className="w-full pl-8 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-sm font-black text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500 shadow-2xs"
                                        />
                                      </div>

                                      {/* Secondary Sq.ft Surcharge for Pro / Enterprise Suites */}
                                      {pkg.sqftPrice !== undefined && (
                                        <div className="pt-2">
                                          <label className="text-[10px] font-bold text-slate-600 flex items-center justify-between mb-1">
                                            <span>Surcharge Per Sq.ft / Mo</span>
                                            <span className="text-slate-400">Area-based</span>
                                          </label>
                                          <div className="relative">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-xs">₹</span>
                                            <input
                                              type="number"
                                              step="0.1"
                                              value={pkg.sqftPrice}
                                              onClick={(e) => e.stopPropagation()}
                                              onChange={(e) => pkg.setSqftPrice && pkg.setSqftPrice(Number(e.target.value))}
                                              className="w-full pl-7 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20 focus:border-teal-500"
                                            />
                                          </div>
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  {/* -------------------------------------------------------- */}
                                  {/* SIDE 2: GST OPTIONS & TAX ENGINE (RIGHT)                 */}
                                  {/* -------------------------------------------------------- */}
                                  <div className="p-5 md:col-span-6 bg-slate-50/70 space-y-4 flex flex-col justify-between">
                                    <div className="space-y-3">
                                      <div className="flex items-center justify-between border-b border-slate-200/60 pb-2.5">
                                        <div className="flex items-center gap-1.5">
                                          <Receipt size={14} className="text-teal-600" />
                                          <span className="text-xs font-black text-slate-800">GST Options</span>
                                        </div>

                                        {/* Individual GST YES / NO Toggle Button */}
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            updateItemTax(pkg.key, { enabled: !tax.enabled });
                                          }}
                                          className={`px-3 py-1 rounded-xl text-xs font-black transition flex items-center gap-1.5 cursor-pointer shadow-2xs ${
                                            tax.enabled
                                              ? "bg-emerald-600 text-white hover:bg-emerald-700"
                                              : "bg-slate-200 text-slate-600 hover:bg-slate-300"
                                          }`}
                                        >
                                          {tax.enabled ? (
                                            <>
                                              <CheckCircle2 size={13} />
                                              <span>GST: YES (Taxable)</span>
                                            </>
                                          ) : (
                                            <>
                                              <X size={13} />
                                              <span>GST: NO (Exempt)</span>
                                            </>
                                          )}
                                        </button>
                                      </div>

                                      {/* GST Rate & Mode Selectors (Visible when GST is Enabled) */}
                                      {tax.enabled ? (
                                        <div className="space-y-3">
                                          {/* GST Rate Preset Buttons */}
                                          <div>
                                            <div className="flex items-center justify-between mb-1.5">
                                              <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">GST Rate %</span>
                                              <span className="text-[10px] font-black text-teal-700">{tax.gstRatePct}% Applied</span>
                                            </div>
                                            <div className="grid grid-cols-4 gap-1.5" onClick={(e) => e.stopPropagation()}>
                                              {[18, 12, 5, 0].map((rate) => (
                                                <button
                                                  key={rate}
                                                  type="button"
                                                  onClick={() => updateItemTax(pkg.key, { gstRatePct: rate })}
                                                  className={`py-1 rounded-lg text-xs font-black transition cursor-pointer ${
                                                    tax.gstRatePct === rate
                                                      ? "bg-[#0F8B7D] text-white shadow-xs"
                                                      : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
                                                  }`}
                                                >
                                                  {rate}%
                                                </button>
                                              ))}
                                            </div>
                                          </div>

                                          {/* GST Calculation Mode Toggle */}
                                          <div>
                                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1.5">Tax Mode</span>
                                            <div className="grid grid-cols-2 gap-1.5 p-1 bg-white rounded-xl border border-slate-200" onClick={(e) => e.stopPropagation()}>
                                              <button
                                                type="button"
                                                onClick={() => updateItemTax(pkg.key, { gstMode: "exclusive" })}
                                                className={`py-1 text-[11px] font-bold rounded-lg transition cursor-pointer text-center ${
                                                  tax.gstMode === "exclusive"
                                                    ? "bg-slate-900 text-white shadow-2xs"
                                                    : "text-slate-600 hover:text-slate-900"
                                                }`}
                                              >
                                                + Exclusive (+GST)
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => updateItemTax(pkg.key, { gstMode: "inclusive" })}
                                                className={`py-1 text-[11px] font-bold rounded-lg transition cursor-pointer text-center ${
                                                  tax.gstMode === "inclusive"
                                                    ? "bg-slate-900 text-white shadow-2xs"
                                                    : "text-slate-600 hover:text-slate-900"
                                                }`}
                                              >
                                                Inclusive (Taxes In)
                                              </button>
                                            </div>
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-xl text-amber-900 text-xs space-y-1">
                                          <div className="flex items-center gap-1.5 font-black text-[11px]">
                                            <ShieldCheck size={14} className="text-amber-600" />
                                            <span>Tax Exempt / Zero-Rated</span>
                                          </div>
                                          <p className="text-[10px] text-amber-800 leading-normal">
                                            No GST is levied on this package. Invoices will be generated at 0% tax.
                                          </p>
                                        </div>
                                      )}
                                    </div>

                                    {/* Live Price Breakdown Tag for this Item */}
                                    <div className="pt-2 border-t border-slate-200/60">
                                      {math.enabled ? (
                                        <div className="bg-white p-2.5 rounded-xl border border-slate-200/80 space-y-1 text-xs">
                                          <div className="flex items-center justify-between text-slate-500 text-[11px]">
                                            <span>Taxable Value:</span>
                                            <span className="font-semibold text-slate-700">₹{math.taxable.toLocaleString("en-IN")}</span>
                                          </div>
                                          <div className="flex items-center justify-between text-teal-700 text-[11px]">
                                            <span>GST ({math.rate}% {math.mode}):</span>
                                            <span className="font-bold">+ ₹{math.gstAmount.toLocaleString("en-IN")}</span>
                                          </div>
                                          <div className="flex items-center justify-between pt-1 border-t border-slate-100 font-black text-slate-900">
                                            <span>Total Customer Price:</span>
                                            <span className="text-teal-800 font-black">₹{math.grossTotal.toLocaleString("en-IN")}</span>
                                          </div>
                                        </div>
                                      ) : (
                                        <div className="bg-emerald-50 p-2.5 rounded-xl border border-emerald-200 space-y-0.5 text-xs text-emerald-900">
                                          <div className="flex items-center justify-between font-black">
                                            <span>Net Payable (0% Tax):</span>
                                            <span className="text-emerald-950 font-black text-sm">₹{math.grossTotal.toLocaleString("en-IN")}</span>
                                          </div>
                                          <span className="text-[10px] text-emerald-700 block">Exempt from statutory GST</span>
                                        </div>
                                      )}
                                    </div>

                                  </div>

                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {/* City Multipliers & Bulk Pricing (If viewing Marketplace or All) */}
                        {(pricingSubTab === "all" || pricingSubTab === "marketplace") && (
                          <div className="mt-8 bg-white border border-slate-200 rounded-3xl p-6 shadow-xs space-y-4">
                            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                              <div>
                                <h3 className="text-sm font-black text-slate-900">Tier-1 &amp; Tier-2 City Rate Multipliers</h3>
                                <p className="text-xs text-slate-500">Marketplace minimum tariffs scale automatically based on regional commercial real estate benchmarks.</p>
                              </div>
                              <span className="text-xs font-bold text-slate-600 bg-slate-100 px-3 py-1 rounded-xl">
                                9 Cities Configured
                              </span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                              {Object.entries(pricingConfig.officeMarketplace?.cityMultipliers || {}).map(([cityName, data]: [string, any]) => (
                                <div key={cityName} className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2">
                                  <div className="flex items-center justify-between">
                                    <span className="text-xs font-black text-slate-900">{cityName}</span>
                                    <span className="text-[10px] font-bold text-teal-800 bg-teal-100 px-2 py-0.5 rounded-md">
                                      {data.multiplier}x Multiplier
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <div className="flex-1">
                                      <label className="text-[10px] text-slate-400 block mb-0.5">Factor</label>
                                      <input
                                        type="number"
                                        step="0.05"
                                        value={data.multiplier}
                                        onChange={(e) => {
                                          const mult = Number(e.target.value);
                                          setPricingConfig({
                                            ...pricingConfig,
                                            officeMarketplace: {
                                              ...pricingConfig.officeMarketplace,
                                              cityMultipliers: {
                                                ...pricingConfig.officeMarketplace.cityMultipliers,
                                                [cityName]: { ...data, multiplier: mult }
                                              }
                                            }
                                          });
                                        }}
                                        className="w-full px-2.5 py-1 text-xs font-bold bg-white border border-slate-200 rounded-lg text-slate-900"
                                      />
                                    </div>
                                    <div className="flex-1">
                                      <label className="text-[10px] text-slate-400 block mb-0.5">Floor (₹)</label>
                                      <input
                                        type="number"
                                        step="500"
                                        value={data.minPrice}
                                        onChange={(e) => {
                                          const floor = Number(e.target.value);
                                          setPricingConfig({
                                            ...pricingConfig,
                                            officeMarketplace: {
                                              ...pricingConfig.officeMarketplace,
                                              cityMultipliers: {
                                                ...pricingConfig.officeMarketplace.cityMultipliers,
                                                [cityName]: { ...data, minPrice: floor }
                                              }
                                            }
                                          });
                                        }}
                                        className="w-full px-2.5 py-1 text-xs font-bold bg-white border border-slate-200 rounded-lg text-slate-900"
                                      />
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                      </div>

                      {/* ============================================================== */}
                      {/* RIGHT COLUMN: STICKY COMMERCIAL INSPECTOR & INVOICE SIMULATOR   */}
                      {/* ============================================================== */}
                      <div className="xl:col-span-4 space-y-4 xl:sticky xl:top-6">
                        
                        {/* 1. LIVE CUSTOMER TAX INVOICE SIMULATOR */}
                        <div className="bg-slate-900 text-white rounded-3xl p-5 shadow-lg border border-slate-800 space-y-4">
                          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                            <div className="flex items-center gap-2">
                              <Receipt size={16} className="text-teal-400" />
                              <h3 className="text-xs font-black uppercase tracking-wider text-teal-400">Live Customer Tax Invoice</h3>
                            </div>
                            <span className="text-[9px] font-black px-2 py-0.5 rounded-md bg-teal-500/20 text-teal-300 border border-teal-500/30 uppercase">
                              Active Preview
                            </span>
                          </div>

                          {/* Invoice Header */}
                          <div className="text-[11px] space-y-1 text-slate-400">
                            <div className="flex justify-between">
                              <span>Billed By:</span>
                              <strong className="text-slate-200">OfficeX Technologies Pvt Ltd</strong>
                            </div>
                            <div className="flex justify-between">
                              <span>Statutory SAC Code:</span>
                              <span className="font-mono text-teal-300">{globalSacCode}</span>
                            </div>
                            <div className="flex justify-between">
                              <span>Selected Package:</span>
                              <strong className="text-white truncate max-w-[180px]">{activeSimulatedItem.title}</strong>
                            </div>
                          </div>

                          {/* Invoice Line Item Card */}
                          <div className="p-3.5 bg-slate-800/80 rounded-2xl border border-slate-700/80 space-y-2">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-slate-200">{activeSimulatedItem.title}</span>
                              <span className="font-mono text-slate-300">₹{simulatedTax.taxable.toLocaleString("en-IN")}</span>
                            </div>

                            {/* Tax Breakdown Rows */}
                            {simulatedTax.enabled && simulatedTax.rate > 0 ? (
                              <div className="space-y-1 text-[11px] pt-2 border-t border-slate-700 text-slate-400">
                                <div className="flex justify-between">
                                  <span>CGST ({(simulatedTax.rate / 2)}%):</span>
                                  <span className="font-mono text-slate-300">+ ₹{(simulatedTax.gstAmount / 2).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between">
                                  <span>SGST ({(simulatedTax.rate / 2)}%):</span>
                                  <span className="font-mono text-slate-300">+ ₹{(simulatedTax.gstAmount / 2).toLocaleString("en-IN", { minimumFractionDigits: 2 })}</span>
                                </div>
                                <div className="flex justify-between text-teal-400 font-bold">
                                  <span>Total GST ({simulatedTax.rate}% {simulatedTax.mode}):</span>
                                  <span className="font-mono">+ ₹{simulatedTax.gstAmount.toLocaleString("en-IN")}</span>
                                </div>
                              </div>
                            ) : (
                              <div className="pt-2 border-t border-slate-700 text-[10px] text-amber-400 flex items-center gap-1">
                                <ShieldCheck size={12} />
                                <span>Zero-Rated / Exempt from GST</span>
                              </div>
                            )}

                            {/* Grand Total Row */}
                            <div className="pt-2.5 border-t border-slate-600 flex items-center justify-between text-sm font-black">
                              <span className="text-white">Net Total Payable:</span>
                              <span className="text-lg font-black text-teal-300 font-mono">
                                ₹{simulatedTax.grossTotal.toLocaleString("en-IN")}
                              </span>
                            </div>
                          </div>

                          <p className="text-[10px] text-slate-500 text-center">
                            Calculations are simulated in real-time according to statutory CGST/SGST rules.
                          </p>
                        </div>

                        {/* 2. STATUTORY DEFAULTS & GLOBAL SAC CONTROLLER */}
                        <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-xs space-y-4">
                          <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                            <Tag size={15} className="text-teal-600" />
                            <h3 className="text-xs font-black uppercase tracking-wider text-slate-900">Statutory Tax Defaults</h3>
                          </div>

                          {/* SAC Code Input */}
                          <div className="space-y-1.5">
                            <label className="text-[11px] font-bold text-slate-700 flex items-center justify-between">
                              <span>Master SAC / HSN Code</span>
                              <span className="text-[10px] font-normal text-slate-500">Real Estate / IT</span>
                            </label>
                            <input
                              type="text"
                              value={pricingConfig.taxConfig?.sacCode || "997212"}
                              onChange={(e) => setPricingConfig({
                                ...pricingConfig,
                                taxConfig: { ...pricingConfig.taxConfig, sacCode: e.target.value }
                              })}
                              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500/20"
                            />
                          </div>

                          {/* Global Default Rate */}
                          <div className="space-y-1.5">
                            <label className="text-[11px] font-bold text-slate-700">Default GST Rate (%)</label>
                            <div className="grid grid-cols-3 gap-2">
                              {[18, 12, 5].map((rate) => (
                                <button
                                  key={rate}
                                  type="button"
                                  onClick={() => setPricingConfig({
                                    ...pricingConfig,
                                    taxConfig: { ...pricingConfig.taxConfig, gstRatePct: rate }
                                  })}
                                  className={`py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                                    (Number(pricingConfig.taxConfig?.gstRatePct) || 18) === rate
                                      ? "bg-slate-900 text-white"
                                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                  }`}
                                >
                                  {rate}%
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>

                        {/* 3. BATCH QUICK ACTIONS */}
                        <div className="bg-slate-50 border border-slate-200 rounded-3xl p-5 shadow-xs space-y-3">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">
                            Quick Batch Tax Actions
                          </span>
                          
                          <div className="space-y-2">
                            <button
                              type="button"
                              onClick={() => applyBulkTax({ enabled: true, rate: 18, mode: "exclusive" })}
                              className="w-full py-2 px-3 rounded-xl bg-white border border-slate-200 hover:border-teal-500 text-xs font-bold text-slate-800 transition flex items-center justify-between shadow-2xs cursor-pointer"
                            >
                              <span>⚡ Set All Packages to 18% Exclusive</span>
                              <ChevronRight size={14} className="text-slate-400" />
                            </button>

                            <button
                              type="button"
                              onClick={() => applyBulkTax({ enabled: false, rate: 0 })}
                              className="w-full py-2 px-3 rounded-xl bg-white border border-slate-200 hover:border-amber-500 text-xs font-bold text-slate-800 transition flex items-center justify-between shadow-2xs cursor-pointer"
                            >
                              <span>⚪ Set All Packages to Zero GST (Exempt)</span>
                              <ChevronRight size={14} className="text-slate-400" />
                            </button>

                            <button
                              type="button"
                              onClick={() => applyBulkTax({ mode: "inclusive" })}
                              className="w-full py-2 px-3 rounded-xl bg-white border border-slate-200 hover:border-slate-400 text-xs font-bold text-slate-800 transition flex items-center justify-between shadow-2xs cursor-pointer"
                            >
                              <span>🔄 Switch All to Inclusive (Tax Included)</span>
                              <ChevronRight size={14} className="text-slate-400" />
                            </button>
                          </div>
                        </div>

                        {/* 4. PERSISTENCE SAVE BUTTON */}
                        <div className="pt-2">
                          <button
                            disabled={pricingSaving || !pricingConfig}
                            onClick={handleSavePricing}
                            className="w-full py-3.5 rounded-2xl bg-[#0F8B7D] hover:bg-teal-700 text-white font-black text-xs flex items-center justify-center gap-2 shadow-md transition cursor-pointer disabled:opacity-60"
                          >
                            <Save size={16} />
                            <span>{pricingSaving ? "Persisting Changes..." : "Save All Tariffs & GST Options"}</span>
                          </button>
                        </div>

                      </div>

                    </div>
                  )}

                </div>
              );
            })()}
          </div>
        </div>
      )}
'''

with open('src/app/admin/page.tsx', 'r', encoding='utf-8') as f:
    content = f.read()

start_marker = '{/* =========================================================================\n          TAB: MASTER PRICING & TARIFFS CONTROL CENTER\n          ========================================================================= */}'
end_marker = '{/* =========================================================================\n          TAB: OFFICE MARKETPLACE MANAGER & MODERATION\n          ========================================================================= */}'

start_idx = content.find(start_marker)
end_idx = content.find(end_marker)

if start_idx == -1 or end_idx == -1:
    print(f"Error: Could not find markers. start_idx={start_idx}, end_idx={end_idx}")
    sys.exit(1)

new_content = content[:start_idx] + code.strip() + "\n\n      " + content[end_idx:]

with open('src/app/admin/page.tsx', 'w', encoding='utf-8') as f:
    f.write(new_content)

print(f"Successfully replaced pricing UI! New file length: {len(new_content)} characters.")
