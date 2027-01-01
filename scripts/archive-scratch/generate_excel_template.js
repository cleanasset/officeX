const XLSX = require('xlsx');
const path = require('path');

const data = [
  {
    "Property Name": "Shivalik Shilp",
    "Property Type": "Office",
    "Property Address": "SG Highway, Bodakdev",
    "City": "Ahmedabad",
    "State": "Gujarat",
    "Pincode": "380015",
    "Landlord SPV Name": "Shivalik Shilp Commercial SPV Pvt Ltd",
    "Landlord PAN": "AABCS1234F",
    "Landlord GSTIN": "24AABCS1234F1Z8",
    "Tower / Wing": "Main Tower",
    "Floor": "1 to 5",
    "Unit / Space": "Entire Building",
    "Chargeable Area (Sq.Ft)": 25000,
    "Tenant Company Name": "Scalezix Technologies Pvt Ltd",
    "Trade Name": "Scalezix",
    "Tenant PAN": "AABCS5678G",
    "Tenant GSTIN": "24AABCS5678G1Z2",
    "Tenant CIN": "U72900GJ2022PTC134567",
    "Tenant Billing Address": "Shivalik Shilp, SG Highway, Ahmedabad 380015",
    "Contact Person": "Jeel Patel",
    "Contact Email": "jeel@scalezix.com",
    "Contact Mobile": "9825358618",
    "Monthly Rent (₹)": 1625000,
    "CAM Rate (₹/sqft)": 10.0,
    "Security Deposit (₹)": 9750000,
    "Lease Start Date": "2026-12-01",
    "Lease End Date": "2028-11-30",
    "Rent Free Days": 30,
    "Lock-in Period (Months)": 12,
    "Notice Period (Months)": 3,
    "Annual Escalation (%)": 5
  },
  {
    "Property Name": "Westgate Commercial Tower",
    "Property Type": "Office",
    "Property Address": "Near YMCA Club, SG Highway",
    "City": "Ahmedabad",
    "State": "Gujarat",
    "Pincode": "380051",
    "Landlord SPV Name": "True Value Estates LLP",
    "Landlord PAN": "AAACT5566K",
    "Landlord GSTIN": "24AAACT5566K1ZT",
    "Tower / Wing": "Tower A",
    "Floor": "8",
    "Unit / Space": "Suite 801",
    "Chargeable Area (Sq.Ft)": 18500,
    "Tenant Company Name": "Cognitive Cloud Solutions Pvt Ltd",
    "Trade Name": "Cognitive Cloud",
    "Tenant PAN": "AAACC8899P",
    "Tenant GSTIN": "24AAACC8899P1Z3",
    "Tenant CIN": "U72200GJ2019PTC109876",
    "Tenant Billing Address": "Suite 801, Westgate, SG Highway, Ahmedabad",
    "Contact Person": "Rohit Verma",
    "Contact Email": "facilities@cognitivecloud.com",
    "Contact Mobile": "9824011223",
    "Monthly Rent (₹)": 1202500,
    "CAM Rate (₹/sqft)": 9.5,
    "Security Deposit (₹)": 7215000,
    "Lease Start Date": "2026-06-01",
    "Lease End Date": "2029-05-31",
    "Rent Free Days": 45,
    "Lock-in Period (Months)": 18,
    "Notice Period (Months)": 3,
    "Annual Escalation (%)": 5
  },
  {
    "Property Name": "Mondeal Heights",
    "Property Type": "Office",
    "Property Address": "Ramdev Nagar Junction, Satellite",
    "City": "Ahmedabad",
    "State": "Gujarat",
    "Pincode": "380015",
    "Landlord SPV Name": "HN Safal Realty Ltd",
    "Landlord PAN": "AABCH4433R",
    "Landlord GSTIN": "24AABCH4433R1Z4",
    "Tower / Wing": "Tower B",
    "Floor": "12",
    "Unit / Space": "Unit 1204",
    "Chargeable Area (Sq.Ft)": 12400,
    "Tenant Company Name": "Deloitte Shared Services India LLP",
    "Trade Name": "Deloitte",
    "Tenant PAN": "AAAAD1234L",
    "Tenant GSTIN": "24AAAAD1234L1Z9",
    "Tenant CIN": "AAK-8901",
    "Tenant Billing Address": "12th Floor, Mondeal Heights, Ahmedabad",
    "Contact Person": "Ananya Joshi",
    "Contact Email": "india.cre@deloitte.com",
    "Contact Mobile": "9825123456",
    "Monthly Rent (₹)": 930000,
    "CAM Rate (₹/sqft)": 11.0,
    "Security Deposit (₹)": 5580000,
    "Lease Start Date": "2026-01-01",
    "Lease End Date": "2030-12-31",
    "Rent Free Days": 60,
    "Lock-in Period (Months)": 24,
    "Notice Period (Months)": 6,
    "Annual Escalation (%)": 5
  },
  {
    "Property Name": "Titanium One",
    "Property Type": "Office",
    "Property Address": "Rajpath Club Road, Bodakdev",
    "City": "Ahmedabad",
    "State": "Gujarat",
    "Pincode": "380054",
    "Landlord SPV Name": "Goyal & Co Commercial Assets",
    "Landlord PAN": "AABCG9988M",
    "Landlord GSTIN": "24AABCG9988M1ZL",
    "Tower / Wing": "Wing A",
    "Floor": "4",
    "Unit / Space": "Suite 402",
    "Chargeable Area (Sq.Ft)": 14200,
    "Tenant Company Name": "Razorpay Software Pvt Ltd",
    "Trade Name": "Razorpay",
    "Tenant PAN": "AAACR9087J",
    "Tenant GSTIN": "24AAACR9087J1Z6",
    "Tenant CIN": "U72200KA2013PTC097389",
    "Tenant Billing Address": "Suite 402, Titanium One, Rajpath Road, Ahmedabad",
    "Contact Person": "Vikram Sethi",
    "Contact Email": "workplaces@razorpay.com",
    "Contact Mobile": "9898012345",
    "Monthly Rent (₹)": 1065000,
    "CAM Rate (₹/sqft)": 9.0,
    "Security Deposit (₹)": 6390000,
    "Lease Start Date": "2026-04-01",
    "Lease End Date": "2029-03-31",
    "Rent Free Days": 30,
    "Lock-in Period (Months)": 12,
    "Notice Period (Months)": 3,
    "Annual Escalation (%)": 5
  },
  {
    "Property Name": "One BKC",
    "Property Type": "Office",
    "Property Address": "G Block, Bandra Kurla Complex",
    "City": "Mumbai",
    "State": "Maharashtra",
    "Pincode": "400051",
    "Landlord SPV Name": "Radius Horizon SPV Ltd",
    "Landlord PAN": "AABCR2211D",
    "Landlord GSTIN": "27AABCR2211D1ZX",
    "Tower / Wing": "C Wing",
    "Floor": "6",
    "Unit / Space": "Unit 601",
    "Chargeable Area (Sq.Ft)": 32000,
    "Tenant Company Name": "Tata Consultancy Services Ltd",
    "Trade Name": "TCS",
    "Tenant PAN": "AAACT1122N",
    "Tenant GSTIN": "27AAACT1122N1Z8",
    "Tenant CIN": "L22210MH1995PLC084781",
    "Tenant Billing Address": "C Wing, One BKC, Bandra East, Mumbai 400051",
    "Contact Person": "Karan Malhotra",
    "Contact Email": "cre.facilities@tcs.com",
    "Contact Mobile": "9820011224",
    "Monthly Rent (₹)": 8960000,
    "CAM Rate (₹/sqft)": 18.0,
    "Security Deposit (₹)": 53760000,
    "Lease Start Date": "2026-03-01",
    "Lease End Date": "2031-02-28",
    "Rent Free Days": 60,
    "Lock-in Period (Months)": 36,
    "Notice Period (Months)": 6,
    "Annual Escalation (%)": 5
  },
  {
    "Property Name": "Mindspace Business Park",
    "Property Type": "IT Park",
    "Property Address": "Link Road, Malad West",
    "City": "Mumbai",
    "State": "Maharashtra",
    "Pincode": "400064",
    "Landlord SPV Name": "K Raheja Corp Real Estate REIT",
    "Landlord PAN": "AABCK7766S",
    "Landlord GSTIN": "27AABCK7766S1ZY",
    "Tower / Wing": "Building 5",
    "Floor": "3",
    "Unit / Space": "Wing 3A",
    "Chargeable Area (Sq.Ft)": 28000,
    "Tenant Company Name": "ICICI Securities Ltd",
    "Trade Name": "I-Sec",
    "Tenant PAN": "AAACI6655B",
    "Tenant GSTIN": "27AAACI6655B1Z1",
    "Tenant CIN": "L67120MH1995PLC086241",
    "Tenant Billing Address": "Building 5, Mindspace, Malad West, Mumbai",
    "Contact Person": "Siddharth Menon",
    "Contact Email": "admin.leases@icicisecurities.com",
    "Contact Mobile": "9820123456",
    "Monthly Rent (₹)": 3920000,
    "CAM Rate (₹/sqft)": 14.5,
    "Security Deposit (₹)": 23520000,
    "Lease Start Date": "2026-02-01",
    "Lease End Date": "2029-01-31",
    "Rent Free Days": 45,
    "Lock-in Period (Months)": 24,
    "Notice Period (Months)": 3,
    "Annual Escalation (%)": 5
  },
  {
    "Property Name": "Embassy TechVillage",
    "Property Type": "IT Park",
    "Property Address": "Outer Ring Road, Devarabisanahalli",
    "City": "Bengaluru",
    "State": "Karnataka",
    "Pincode": "560103",
    "Landlord SPV Name": "Embassy Office Parks REIT",
    "Landlord PAN": "AABCE3322E",
    "Landlord GSTIN": "29AABCE3322E1Z7",
    "Tower / Wing": "Block 2B",
    "Floor": "5",
    "Unit / Space": "Suite 501",
    "Chargeable Area (Sq.Ft)": 45000,
    "Tenant Company Name": "Infosys BPM Ltd",
    "Trade Name": "Infosys",
    "Tenant PAN": "AAACI8877Q",
    "Tenant GSTIN": "29AAACI8877Q1Z5",
    "Tenant CIN": "U72200KA2002PLC030310",
    "Tenant Billing Address": "Block 2B, Embassy TechVillage, Outer Ring Road, Bengaluru",
    "Contact Person": "Priya Nair",
    "Contact Email": "facilities_blr@infosys.com",
    "Contact Mobile": "9845012345",
    "Monthly Rent (₹)": 4275000,
    "CAM Rate (₹/sqft)": 12.0,
    "Security Deposit (₹)": 25650000,
    "Lease Start Date": "2026-05-01",
    "Lease End Date": "2031-04-30",
    "Rent Free Days": 60,
    "Lock-in Period (Months)": 36,
    "Notice Period (Months)": 6,
    "Annual Escalation (%)": 5
  },
  {
    "Property Name": "World Trade Center",
    "Property Type": "Office",
    "Property Address": "Brigade Gateway, Malleshwaram West",
    "City": "Bengaluru",
    "State": "Karnataka",
    "Pincode": "560055",
    "Landlord SPV Name": "Brigade Enterprises Commercial Ltd",
    "Landlord PAN": "AABCB6655W",
    "Landlord GSTIN": "29AABCB6655W1ZF",
    "Tower / Wing": "Tower 1",
    "Floor": "16",
    "Unit / Space": "Suite 1601",
    "Chargeable Area (Sq.Ft)": 21500,
    "Tenant Company Name": "KPMG Assurance and Consulting Services LLP",
    "Trade Name": "KPMG",
    "Tenant PAN": "AAACK9988H",
    "Tenant GSTIN": "29AAACK9988H1ZV",
    "Tenant CIN": "AAB-4321",
    "Tenant Billing Address": "Level 16, World Trade Center, Malleshwaram, Bengaluru",
    "Contact Person": "Amitabh Roy",
    "Contact Email": "procurement@kpmg.in",
    "Contact Mobile": "9845123456",
    "Monthly Rent (₹)": 3010000,
    "CAM Rate (₹/sqft)": 15.0,
    "Security Deposit (₹)": 18060000,
    "Lease Start Date": "2026-07-01",
    "Lease End Date": "2029-06-30",
    "Rent Free Days": 30,
    "Lock-in Period (Months)": 24,
    "Notice Period (Months)": 3,
    "Annual Escalation (%)": 5
  },
  {
    "Property Name": "Cybercity Magarpatta",
    "Property Type": "IT Park",
    "Property Address": "Hadapsar, Mundhwa Road",
    "City": "Pune",
    "State": "Maharashtra",
    "Pincode": "411028",
    "Landlord SPV Name": "Magarpatta Township Development Corp Ltd",
    "Landlord PAN": "AABCM1122T",
    "Landlord GSTIN": "27AABCM1122T1ZO",
    "Tower / Wing": "Tower 7",
    "Floor": "2",
    "Unit / Space": "Wing 2A",
    "Chargeable Area (Sq.Ft)": 36000,
    "Tenant Company Name": "HCL Technologies Ltd",
    "Trade Name": "HCL Tech",
    "Tenant PAN": "AAACH1133G",
    "Tenant GSTIN": "27AAACH1133G1Z9",
    "Tenant CIN": "L74140DL1991PLC046369",
    "Tenant Billing Address": "Tower 7, Cybercity Magarpatta, Hadapsar, Pune 411028",
    "Contact Person": "Gaurav Deshmukh",
    "Contact Email": "corporate.cre@hcl.com",
    "Contact Mobile": "9822011225",
    "Monthly Rent (₹)": 2700000,
    "CAM Rate (₹/sqft)": 11.5,
    "Security Deposit (₹)": 16200000,
    "Lease Start Date": "2026-08-01",
    "Lease End Date": "2031-07-31",
    "Rent Free Days": 45,
    "Lock-in Period (Months)": 36,
    "Notice Period (Months)": 6,
    "Annual Escalation (%)": 5
  },
  {
    "Property Name": "EON Free Zone",
    "Property Type": "IT Park",
    "Property Address": "Kharadi, Knowledge Park",
    "City": "Pune",
    "State": "Maharashtra",
    "Pincode": "411014",
    "Landlord SPV Name": "Panchshil Realty Infrastructure Ltd",
    "Landlord PAN": "AABCP5544J",
    "Landlord GSTIN": "27AABCP5544J1ZK",
    "Tower / Wing": "Cluster D",
    "Floor": "4",
    "Unit / Space": "Unit 401",
    "Chargeable Area (Sq.Ft)": 22000,
    "Tenant Company Name": "Persistent Systems Ltd",
    "Trade Name": "Persistent",
    "Tenant PAN": "AAACP4455K",
    "Tenant GSTIN": "27AAACP4455K1Z2",
    "Tenant CIN": "L72300PN1990PLC056696",
    "Tenant Billing Address": "Cluster D, EON Free Zone, Kharadi, Pune 411014",
    "Contact Person": "Nikhil Kulkarni",
    "Contact Email": "facilities@persistent.com",
    "Contact Mobile": "9822123456",
    "Monthly Rent (₹)": 1870000,
    "CAM Rate (₹/sqft)": 10.5,
    "Security Deposit (₹)": 11220000,
    "Lease Start Date": "2026-09-01",
    "Lease End Date": "2029-08-31",
    "Rent Free Days": 30,
    "Lock-in Period (Months)": 18,
    "Notice Period (Months)": 3,
    "Annual Escalation (%)": 5
  }
];

// 1. Create a new workbook
const wb = XLSX.utils.book_new();

// 2. Convert json data to worksheet
const ws = XLSX.utils.json_to_sheet(data);

// 3. Set column widths for neat rendering in Microsoft Excel
const colWidths = [
  { wch: 28 }, // Property Name
  { wch: 15 }, // Property Type
  { wch: 35 }, // Property Address
  { wch: 16 }, // City
  { wch: 15 }, // State
  { wch: 10 }, // Pincode
  { wch: 38 }, // Landlord SPV Name
  { wch: 14 }, // Landlord PAN
  { wch: 18 }, // Landlord GSTIN
  { wch: 16 }, // Tower / Wing
  { wch: 10 }, // Floor
  { wch: 18 }, // Unit / Space
  { wch: 22 }, // Chargeable Area (Sq.Ft)
  { wch: 42 }, // Tenant Company Name
  { wch: 20 }, // Trade Name
  { wch: 14 }, // Tenant PAN
  { wch: 18 }, // Tenant GSTIN
  { wch: 26 }, // Tenant CIN
  { wch: 45 }, // Tenant Billing Address
  { wch: 22 }, // Contact Person
  { wch: 30 }, // Contact Email
  { wch: 16 }, // Contact Mobile
  { wch: 18 }, // Monthly Rent
  { wch: 18 }, // CAM Rate
  { wch: 20 }, // Security Deposit
  { wch: 16 }, // Lease Start Date
  { wch: 16 }, // Lease End Date
  { wch: 16 }, // Rent Free Days
  { wch: 22 }, // Lock-in Period (Months)
  { wch: 22 }, // Notice Period (Months)
  { wch: 20 }  // Annual Escalation (%)
];
ws['!cols'] = colWidths;

// 4. Append sheet to workbook
XLSX.utils.book_append_sheet(wb, ws, "Rent Roll Master Template");

// 5. Write to both standard template filenames in workspace root and public folder
const outPath1 = path.join(__dirname, '..', 'OfficeX_Bulk_Rent_Roll_Template_10_Properties.xlsx');
const outPath2 = path.join(__dirname, '..', 'OfficeX_Bulk_Rent_Roll_Template.xlsx');
const outPath3 = path.join(__dirname, '..', 'public', 'OfficeX_Bulk_Rent_Roll_Template.xlsx');

XLSX.writeFile(wb, outPath1);
XLSX.writeFile(wb, outPath2);
XLSX.writeFile(wb, outPath3);

console.log("SUCCESS: Generated 3 template files matching 100% of OfficeX schema:");
console.log("1. " + outPath1);
console.log("2. " + outPath2);
console.log("3. " + outPath3);
