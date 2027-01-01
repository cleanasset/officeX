import * as fs from "fs";
import * as path from "path";
import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
  AlignmentType,
  ShadingType,
} from "docx";

async function generateDocx() {
  const primaryColor = "0D7B6C"; // OfficeX Emerald Green
  const darkNavy = "0F172A";
  const slateGray = "475569";
  const lightBg = "F8FAFC";
  const borderColor = "CBD5E1";

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1440, // 1 inch
              right: 1440,
              bottom: 1440,
              left: 1440,
            },
          },
        },
        children: [
          // Document Header / Title
          new Paragraph({
            text: "OFFICEX COMMERCIAL REAL ESTATE PLATFORM",
            alignment: AlignmentType.LEFT,
            spacing: { after: 120 },
            style: "Subtitle",
            children: [
              new TextRun({
                text: "OFFICEX COMMERCIAL REAL ESTATE PLATFORM",
                size: 20, // 10pt
                bold: true,
                color: primaryColor,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            heading: HeadingLevel.TITLE,
            spacing: { after: 180 },
            children: [
              new TextRun({
                text: "Tenant Payment Methods & Settlement Architecture",
                size: 44, // 22pt
                bold: true,
                color: darkNavy,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 360 },
            children: [
              new TextRun({
                text: "Client Technical Specification  |  Target Audience: Clean Asset Services & Property Owners\n",
                size: 22,
                bold: true,
                color: slateGray,
                font: "Calibri",
              }),
              new TextRun({
                text: "Date: 24 November 2026   |   Module: Rent Roll, Billing Centre & Tenant Portal",
                size: 20,
                color: slateGray,
                font: "Calibri",
              }),
            ],
          }),

          // Divider / Border
          new Paragraph({
            spacing: { after: 300 },
            border: {
              bottom: {
                color: primaryColor,
                size: 12,
                style: BorderStyle.SINGLE,
              },
            },
          }),

          // 1. Executive Summary
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 240, after: 140 },
            children: [
              new TextRun({
                text: "1. Executive Summary",
                size: 28,
                bold: true,
                color: darkNavy,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 200 },
            children: [
              new TextRun({
                text: "In Grade-A commercial properties, tech parks, and corporate offices, monthly rent collections range from ",
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "₹2,00,000 to ₹50,00,000+ per unit",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: ". Corporate finance and accounts payable (AP) departments operate under strict treasury and compliance rules, requiring formal GST tax invoices, statutory TDS deduction (Section 194-I), and bank transaction references.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 300 },
            children: [
              new TextRun({
                text: "OfficeX delivers a ",
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "hybrid multi-channel settlement engine",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: " designed specifically for commercial landlords. It gives property owners complete control over transaction fees (saving tens of thousands in gateway charges), collection speed, and automated accounting reconciliation.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          // 2. All Payment Channels
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 240, after: 140 },
            children: [
              new TextRun({
                text: "2. The Four Payment Channels in OfficeX",
                size: 28,
                bold: true,
                color: darkNavy,
                font: "Calibri",
              }),
            ],
          }),

          // Channel 1
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 120 },
            children: [
              new TextRun({
                text: "Option 1: Direct Corporate Net Banking (RTGS / NEFT / IMPS)",
                size: 24,
                bold: true,
                color: primaryColor,
                font: "Calibri",
              }),
              new TextRun({
                text: "  —  ★ Standard for 95% of B2B Commercial Rent",
                size: 20,
                bold: true,
                color: slateGray,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 140 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "Where the transaction happens: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "Inside the tenant's own corporate internet banking portal (e.g. HDFC Corporate NetBanking, ICICI Corporate, SBI Corporate, Axis Bank).",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 140 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "How the Landlord sets it up: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "The Landlord configures their verified SPV Bank Coordinates (Bank Name, Current Account Number, IFSC Code, Branch, and Legal Beneficiary Name) once under Settings > Billing Entities.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 140 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "How the Tenant pays: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "Every GST Tax Invoice generated by OfficeX prints these verified bank coordinates. The tenant transfers funds via RTGS/NEFT and copies the 16-character bank UTR (Unique Transaction Reference) number.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 140 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "Reconciliation: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "The tenant opens the Tenant Portal (/portal/invoices), clicks 'Record Bank Transfer', and inputs the UTR number. The Landlord checks their bank statement, matches the UTR, and clicks 'Reconcile' in OfficeX to mark the invoice as PAID and issue an official digital receipt.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 260 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "Fee & Limits: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "₹0 Gateway Fees (100% of the rent goes to the owner). No upper transaction limits (readily handles ₹50 Lakhs to ₹5 Crores+).",
                bold: true,
                size: 22,
                color: primaryColor,
                font: "Calibri",
              }),
            ],
          }),

          // Channel 2
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 120 },
            children: [
              new TextRun({
                text: "Option 2: Website Gateway Net Banking & Online Checkout (Razorpay)",
                size: 24,
                bold: true,
                color: primaryColor,
                font: "Calibri",
              }),
              new TextRun({
                text: "  —  ★ Instant Online Payment inside OfficeX",
                size: 20,
                bold: true,
                color: slateGray,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 140 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "Where the transaction happens: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "Directly on the OfficeX Tenant Portal (/portal/invoices) via an embedded checkout modal.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 140 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "How the Landlord sets it up: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "The Landlord inputs their own Razorpay Key ID and Secret in OfficeX Settings. Payments settle directly into the Landlord's bank account on a T+1 business day cycle.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 140 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "How the Tenant pays: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "The tenant clicks 'Pay Online', selects Net Banking (or Corporate Card/UPI), authenticates with their bank OTP, and is redirected back. OfficeX marks the invoice PAID immediately in real time.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 140 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "The Gateway Fee (MDR) Reality: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "Third-party payment gateways charge ~1.5% to 2% MDR fee on credit cards/corporate banking (on a ₹10,00,000 rent invoice, a 2% fee equals ₹20,000 deducted by the gateway).",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 260 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "Owner Configuration Choice: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "OfficeX allows the landlord to either absorb the fee OR automatically pass the convenience surcharge to the tenant at checkout.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          // Channel 3
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 120 },
            children: [
              new TextRun({
                text: "Option 3: Smart Virtual Account (Bank CMS Auto-Match)",
                size: 24,
                bold: true,
                color: primaryColor,
                font: "Calibri",
              }),
              new TextRun({
                text: "  —  ★ Enterprise Standard: Zero Fees + Zero Manual Work",
                size: 20,
                bold: true,
                color: slateGray,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 140 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "How it works: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "Large multi-tenant tech parks utilize Bank Cash Management Systems (e.g. HDFC CMS or ICICI e-Collections). OfficeX assigns each tenant/leased unit a unique Virtual Account Number (VAN) such as CLEANACMEG01.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 260 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "Instant Reconciliation: ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "When the tenant sends NEFT/RTGS to their unique VAN, the partner bank sends a webhook to OfficeX, which automatically marks the invoice as PAID instantly with ₹0 gateway fees.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          // Channel 4
          new Paragraph({
            heading: HeadingLevel.HEADING_2,
            spacing: { before: 200, after: 120 },
            children: [
              new TextRun({
                text: "Option 4: Offline Settlement, Cheques & Deposit Offsets",
                size: 24,
                bold: true,
                color: primaryColor,
                font: "Calibri",
              }),
              new TextRun({
                text: "  —  ★ For Handover Periods, Exits & Physical Cheques",
                size: 20,
                bold: true,
                color: slateGray,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 140 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "Cheques / Demand Drafts (DD): ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "The Landlord logs the Cheque Number, Drawee Bank, and Clearing Date in OfficeX to record receipt.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 300 },
            bullet: { level: 0 },
            children: [
              new TextRun({
                text: "Security Deposit Adjustments (Formula F-24): ",
                bold: true,
                size: 22,
                font: "Calibri",
              }),
              new TextRun({
                text: "Upon lease exit or agreed handover, pending rent and utility charges are offset directly against the tenant's security deposit with zero cash movement.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          // 3. Comparison Table
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 240, after: 180 },
            children: [
              new TextRun({
                text: "3. Master Comparison Matrix",
                size: 28,
                bold: true,
                color: darkNavy,
                font: "Calibri",
              }),
            ],
          }),

          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              // Header Row
              new TableRow({
                children: [
                  createHeaderCell("Criteria", 22),
                  createHeaderCell("Option 1: Direct NetBanking", 26),
                  createHeaderCell("Option 2: Razorpay Gateway", 26),
                  createHeaderCell("Option 3: Virtual CMS", 26),
                ],
              }),
              // Row 1
              new TableRow({
                children: [
                  createCell("Where transaction happens", true),
                  createCell("Tenant's Corporate Bank Portal"),
                  createCell("Directly on OfficeX Website"),
                  createCell("Tenant's Bank Portal (to VAN)"),
                ],
              }),
              // Row 2
              new TableRow({
                children: [
                  createCell("Transaction Fee", true),
                  createCell("₹0 (100% to Landlord)", false, true),
                  createCell("1.5% - 2.0% MDR + GST", false, false, "DC2626"),
                  createCell("₹0 (100% to Landlord)", false, true),
                ],
              }),
              // Row 3
              new TableRow({
                children: [
                  createCell("Transaction Limit", true),
                  createCell("No Upper Limit (₹10 Cr+)"),
                  createCell("Limited by Card / UPI caps"),
                  createCell("No Upper Limit (₹10 Cr+)"),
                ],
              }),
              // Row 4
              new TableRow({
                children: [
                  createCell("Reconciliation", true),
                  createCell("1-Click UTR Verification"),
                  createCell("100% Automated Instant"),
                  createCell("100% Automated Instant"),
                ],
              }),
              // Row 5
              new TableRow({
                children: [
                  createCell("Accounting / Tally Sync", true),
                  createCell("1-Click Tally Prime & Zoho"),
                  createCell("1-Click Tally Prime & Zoho"),
                  createCell("1-Click Tally Prime & Zoho"),
                ],
              }),
              // Row 6
              new TableRow({
                children: [
                  createCell("Best Use Case", true),
                  createCell("Grade-A Commercial Leases", false, true),
                  createCell("Flex desks & small bills"),
                  createCell("Multi-building tech parks", false, true),
                ],
              }),
            ],
          }),

          // 4. Recommendation for Clean Asset Services
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 360, after: 140 },
            children: [
              new TextRun({
                text: "4. Concrete Recommendation for Clean Asset Services",
                size: 28,
                bold: true,
                color: darkNavy,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 160 },
            children: [
              new TextRun({
                text: "1. Primary Collection Rail (Recommended): ",
                bold: true,
                size: 22,
                color: primaryColor,
                font: "Calibri",
              }),
              new TextRun({
                text: "Use Option 1 (Direct Corporate NetBanking via RTGS/NEFT with UTR logging) as the primary payment method for commercial office tenants. This is the industry gold standard in India. It guarantees the property owner receives 100% of their billable rent without losing tens of thousands of rupees in third-party gateway deductions.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 160 },
            children: [
              new TextRun({
                text: "2. Optional Gateway Setup: ",
                bold: true,
                size: 22,
                color: primaryColor,
                font: "Calibri",
              }),
              new TextRun({
                text: "Enable Option 2 (Razorpay Gateway) with the setting 'Pass convenience fee to tenant'. If a tenant desires the convenience of paying via credit card or instant gateway netbanking, the processing fee is paid by the tenant, keeping the landlord whole.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            spacing: { after: 300 },
            children: [
              new TextRun({
                text: "3. Accounting Integration: ",
                bold: true,
                size: 22,
                color: primaryColor,
                font: "Calibri",
              }),
              new TextRun({
                text: "Regardless of which payment method the tenant uses, all settled invoices and payment receipts sync directly into Tally Prime XML and Zoho Books with 1 click, eliminating manual journal entries.",
                size: 22,
                font: "Calibri",
              }),
            ],
          }),
        ],
      },
    ],
  });

  function createHeaderCell(text: string, widthPercent: number): TableCell {
    return new TableCell({
      width: { size: widthPercent, type: WidthType.PERCENTAGE },
      shading: { type: ShadingType.CLEAR, fill: primaryColor },
      margins: { top: 140, bottom: 140, left: 140, right: 140 },
      children: [
        new Paragraph({
          alignment: AlignmentType.LEFT,
          children: [
            new TextRun({
              text,
              bold: true,
              size: 20,
              color: "FFFFFF",
              font: "Calibri",
            }),
          ],
        }),
      ],
    });
  }

  function createCell(
    text: string,
    isBold = false,
    highlightGreen = false,
    customColor?: string
  ): TableCell {
    return new TableCell({
      margins: { top: 120, bottom: 120, left: 140, right: 140 },
      shading: highlightGreen
        ? { type: ShadingType.CLEAR, fill: "F0FDF4" }
        : { type: ShadingType.CLEAR, fill: "FFFFFF" },
      children: [
        new Paragraph({
          children: [
            new TextRun({
              text,
              bold: isBold || highlightGreen,
              size: 20,
              color: customColor || (highlightGreen ? primaryColor : isBold ? darkNavy : slateGray),
              font: "Calibri",
            }),
          ],
        }),
      ],
    });
  }

  const buffer = await Packer.toBuffer(doc);
  const outDir = path.join(process.cwd(), "client response");
  const outPath = path.join(
    outDir,
    "OfficeX Tenant Payment & Settlement Architecture (Clean Asset Services).docx"
  );
  fs.writeFileSync(outPath, buffer);
  console.log("Successfully generated DOCX at:", outPath);
}

generateDocx().catch((err) => {
  console.error("Error generating docx:", err);
  process.exit(1);
});
