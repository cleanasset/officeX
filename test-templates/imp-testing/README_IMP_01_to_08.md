# IMP-01 to IMP-08 Ready-to-Upload Test Files

All Excel/CSV files in this folder use the **exact 49-column template** matching `RentRollExcelImporterModal.tsx` and `/api/rent-roll/bulk-import`.

| QA ID | File to Use | Rows | What It Tests |
| :--- | :--- | :--- | :--- |
| **IMP-01** | *(No file needed)* | — | Open all 5 triggers: `/properties/rent-roll` → *Import Excel / CSV*, `/properties/registry` header → *Upload in Bulk*, empty-state → *Upload via Excel Sheet*, `/dashboard/owner` → *Upload in Bulk*, and `PropertyHierarchyModal` → *Upload in Bulk*. Confirm non-Owner/Admin roles cannot see them. |
| **IMP-02 (.xlsx)** | `IMP-02_Valid_and_Invalid_Mix.xlsx` | 3 valid + 1 invalid | 3 valid rows (Office Lease, Retail Leave & Licence w/ MG + Turnover %, Flex Managed Office by Seats) + 1 intentionally broken row (bad PIN, PAN, GSTIN, CIN, email, phone, date, end < start). |
| **IMP-02 (.xls)** | `IMP-02_Valid_and_Invalid_Mix.xls` | 3 valid + 1 invalid | Same data in legacy `.xls` (BIFF8) format to confirm `.xls` parsing works cleanly. |
| **IMP-02 (.csv)** | `IMP-02_Valid_and_Invalid_Mix_DDMMYYYY.csv` | 3 valid + 1 invalid | Same data in UTF-8 `.csv` with Indian `DD/MM/YYYY` dates on valid rows (verify dates don't swap month/day). |
| **IMP-03** | `IMP-03_All_49_Headers_Mapping_Test.xlsx` | 5 rows | Every single one of the 49 headers populated across Office (2-unit `Lease Group Key`), Retail (`MG Rent` fallback with blank `Monthly Rent` + `Turnover Share %`), Industrial Shed, and Vacant Unit. Verify 49/49 auto-mapping & blocking when `propertyName` is cleared. |
| **IMP-04** | `IMP-04_Inline_Preview_Error_Badges.xlsx` | 6 error + 1 valid | Triggers every red inline `Err` badge in Step 3 Preview: Area = 0, bad email & phone, Rent = 0 & Escalation = 75%, End < Start, Turnover = 150% & bad RCD, Missing Property Name — plus 1 clean row for testing Search filter, `+ Add Row`, inline editing, and `X` delete. |
| **IMP-05** | `IMP-05_Commit_Idempotency_and_IssuesCSV.xlsx` | 3 valid + 2 server-reject | 3 valid rows (Office w/ 60d fitout & RCD, Retail MG + Turnover + 36m escalation cycle, Vacant Suite) + 2 server-rejected rows (GSTIN/PAN mismatch & overlapping dates on `Suite 201`). Commit → check 4 summary cards → click **Download Issues CSV** → **re-upload the exact same file** to verify idempotency (no duplicates). |
| **IMP-06** | *(No file needed)* | — | Open `/operate/imports` via Sidebar *Bulk Import Centre*, `/import`, and empty-state *Import Excel* on `/properties/rent-roll`. Confirm PM/Finance/Tenant are blocked. |
| **IMP-07** | `IMP-07_DataImportView_5Step_Pipeline.xlsx` | 2 valid | Use inside `/operate/imports` 5-step pipeline: Upload → Map (+ Save Mapping Template) → Validate → Diff → Signoff. Verify Past Batches table & legacy auto-commit retirement notice. |
| **IMP-08** | `IMP-08_Profile_Complete_Bulk_Upload.xlsx` | 2 valid | Clean fresh property (`IMP08 Zenith Business Hub`) for `/profile/complete` Bulk Excel/CSV toggle so it doesn't collide with `IMP-02`–`IMP-07` units. |

> **Note:** Each file uses its own unique property name prefix (`IMP02 ...`, `IMP03 ...`, `IMP04 ...`, `IMP05 ...`, `IMP07 ...`, `IMP08 ...`), so you can run all tests back-to-back without unit conflicts.
> **Important:** Remember to commit & push the latest 49-column template/API edits before testing live on `officex.pro`.
