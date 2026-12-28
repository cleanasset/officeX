import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import QRCode from "qrcode";

export interface SendOtpOptions {
  to: string;
  otp: string;
  name?: string;
  purpose?: "registration" | "login" | "recovery";
}

export interface SendEmailResult {
  success: boolean;
  messageId?: string;
  simulated?: boolean;
  error?: string;
}

/**
 * Configure Nodemailer Transporter from standard environment variables
 */
let cachedTransporter: Transporter | null = null;

function getTransporter() {
  if (cachedTransporter) {
    return cachedTransporter;
  }

  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const port = parseInt(process.env.SMTP_PORT || "465", 10);
  const secure = process.env.SMTP_SECURE === "true" || port === 465;
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS ? process.env.SMTP_PASS.replace(/\s+/g, "") : undefined;

  if (!user || !pass) {
    return null;
  }

  cachedTransporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: {
      user,
      pass,
    },
    pool: true,
    maxConnections: 5,
    maxMessages: 100,
  });

  return cachedTransporter;
}

/**
 * Sends a real 6-digit verification code to the recipient's email address
 */
export async function sendOtpEmail({
  to,
  otp,
  name = "Valued Customer",
  purpose = "registration",
}: SendOtpOptions): Promise<SendEmailResult> {
  const transporter = getTransporter();

  const title =
    purpose === "registration"
      ? "Verify your OfficeX Account"
      : purpose === "recovery"
      ? "Reset your OfficeX Password"
      : "Your OfficeX Sign-In Code";

  // Fallback if SMTP credentials are not yet entered in .env.local
  if (!transporter) {
    console.warn(
      `\n=========================================================\n` +
      `📧 [OfficeX EMAIL SERVICE ALERT]\n` +
      `SMTP credentials are not configured in .env.local yet!\n` +
      `Recipient: ${to}\n` +
      `Purpose:   ${purpose}\n` +
      `REAL OTP:  👉 ${otp} 👈\n` +
      `Add SMTP_USER and SMTP_PASS to .env.local to send to real inboxes.\n` +
      `=========================================================\n`
    );

    return {
      success: true,
      simulated: true,
    };
  }

  const fromAddress =
    process.env.SMTP_FROM || `"OfficeX Security" <${process.env.SMTP_USER}>`;

  const htmlContent = `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; padding: 40px 16px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 540px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.05);">
          
          <!-- Header Banner -->
          <tr>
            <td style="padding: 28px 32px; background: linear-gradient(135deg, #0b1f3a 0%, #1e3a8a 100%); text-align: left;">
              <table width="100%" border="0" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <span style="color: #ffffff; font-size: 22px; font-weight: 900; letter-spacing: -0.5px;">Office<span style="color: #60a5fa;">X</span></span>
                    <span style="color: #93c5fd; font-size: 11px; margin-left: 8px; font-weight: 600; text-transform: uppercase; letter-spacing: 1px;">· Gateway</span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Body -->
          <tr>
            <td style="padding: 36px 32px 28px 32px;">
              <h1 style="font-size: 20px; font-weight: 800; color: #0f172a; margin: 0 0 12px 0; line-height: 1.3;">
                ${title}
              </h1>
              
              <p style="font-size: 14px; color: #475569; margin: 0 0 24px 0; line-height: 1.6;">
                Hello <strong>${name}</strong>,<br>
                Please use the following 6-digit verification code to complete your security authentication.
              </p>

              <!-- OTP Display Box -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin: 24px 0;">
                <tr>
                  <td align="center" style="background-color: #eff6ff; border: 1.5px dashed #3b82f6; border-radius: 16px; padding: 24px;">
                    <div style="font-family: 'Courier New', Courier, monospace; font-size: 38px; font-weight: 900; letter-spacing: 10px; color: #1d4ed8; text-indent: 10px;">
                      ${otp}
                    </div>
                    <div style="margin-top: 10px; font-size: 12px; font-weight: 600; color: #64748b;">
                      ⏱️ Valid for 10 minutes · Single use only
                    </div>
                  </td>
                </tr>
              </table>

              <p style="font-size: 13px; color: #64748b; line-height: 1.5; margin: 0 0 20px 0;">
                <strong>Security Notice:</strong> OfficeX will never call or message you asking for your verification code or password. If you did not make this request, you can safely disregard this email.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding: 24px 32px; background-color: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center;">
              <p style="font-size: 11px; color: #94a3b8; margin: 0; line-height: 1.5;">
                &copy; ${new Date().getFullYear()} OfficeX Ecosystem. All rights reserved.<br>
                Workspaces, simplified · Enterprise Commercial Real Estate
              </p>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to,
      subject: `${otp} is your OfficeX verification code`,
      html: htmlContent,
      text: `Your OfficeX verification code is: ${otp}. It expires in 10 minutes. Do not share this code with anyone.`,
    });

    console.log(`[OfficeX Email Service] OTP email successfully delivered to ${to} (MessageId: ${info.messageId})`);
    return {
      success: true,
      messageId: info.messageId,
    };
  } catch (error: any) {
    console.error(`[OfficeX Email Service Error] Failed to send email to ${to}:`, error);
    return {
      success: false,
      error: error.message || "Failed to deliver email via SMTP.",
    };
  }
}

export interface SendInvoiceEmailOptions {
  to: string;
  tenantName: string;
  invoiceNumber: string;
  propertyName?: string;
  spaceName?: string;
  grossTotal: number | string;
  dueDate: string;
  invoiceDate?: string;
  brandName?: string;
  brandLogo?: string;
  portalUrl?: string;
  bankName?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  beneficiaryName?: string;
}

/**
 * Dispatches a statutory tax invoice notification email to the tenant
 */
export async function sendInvoiceNotificationEmail({
  to,
  tenantName,
  invoiceNumber,
  propertyName = "Commercial Centre",
  spaceName = "Commercial Space",
  grossTotal,
  dueDate,
  invoiceDate = new Date().toISOString().split("T")[0],
  brandName = "OfficeX Asset Management",
  portalUrl = "https://www.officex.pro/portal/invoices",
  bankName,
  bankAccountNumber,
  bankIfsc,
  beneficiaryName,
}: SendInvoiceEmailOptions): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const formattedAmount = Number(grossTotal).toLocaleString("en-IN", { minimumFractionDigits: 2 });
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Finance" <${process.env.SMTP_USER}>`;

  if (!transporter) {
    console.warn(`[OfficeX Email] Transporter not ready. Would send invoice ${invoiceNumber} to ${to}`);
    return { success: true, simulated: true };
  }

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Tax Invoice ${invoiceNumber}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="padding: 30px 16px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.06);">
          <!-- Header -->
          <tr>
            <td style="padding: 28px 32px; background: linear-gradient(135deg, #091e3a 0%, #1e3a8a 100%);">
              <table width="100%" border="0" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <span style="color: #ffffff; font-size: 20px; font-weight: 900; letter-spacing: -0.5px;">${brandName}</span>
                    <span style="color: #93c5fd; font-size: 11px; display: block; margin-top: 4px; text-transform: uppercase; font-weight: 600;">Statutory GST Tax Invoice · Rule 46</span>
                  </td>
                  <td align="right">
                    <span style="background: rgba(255,255,255,0.15); color: #ffffff; font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; text-transform: uppercase;">
                      Due ${dueDate}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding: 32px;">
              <p style="font-size: 14px; color: #475569; margin: 0 0 16px 0;">
                Dear <strong>${tenantName}</strong>,
              </p>
              <p style="font-size: 14px; color: #334155; line-height: 1.6; margin: 0 0 24px 0;">
                Your commercial lease invoice for <strong>${propertyName} &middot; ${spaceName}</strong> has been generated and issued. Please review the itemized breakdown below.
              </p>

              <!-- Invoice Summary Box -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; margin-bottom: 24px;">
                <tr>
                  <td style="padding: 16px 20px; border-bottom: 1px solid #e2e8f0;">
                    <span style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700;">Invoice Number</span>
                    <div style="font-size: 15px; font-weight: 800; font-family: monospace; color: #0f172a; margin-top: 2px;">${invoiceNumber}</div>
                  </td>
                  <td style="padding: 16px 20px; border-bottom: 1px solid #e2e8f0; text-align: right;">
                    <span style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700;">Invoice Date</span>
                    <div style="font-size: 14px; font-weight: 600; color: #0f172a; margin-top: 2px;">${invoiceDate}</div>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 20px;" colspan="2">
                    <span style="font-size: 12px; text-transform: uppercase; color: #64748b; font-weight: 700;">Gross Invoice Amount (incl. 18% GST)</span>
                    <div style="font-size: 32px; font-weight: 900; color: #1e3a8a; margin-top: 4px;">
                      ₹${formattedAmount}
                    </div>
                    <div style="font-size: 12px; color: #047857; font-weight: 600; margin-top: 4px;">
                      Payment Due on or before: <strong>${dueDate}</strong> (10-Day Advance Notice Window)
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Remittance Instructions -->
              <div style="background-color: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 12px; padding: 16px; margin-bottom: 24px; font-size: 12px; color: #065f46;">
                <strong>Bank Wire Remittance (Corporate RTGS/NEFT):</strong><br>
                Bank: <strong>${bankName || "Registered Commercial Bank"}</strong> &middot; Account: <strong>${bankAccountNumber || "Provided on Tenant Portal"}</strong> &middot; IFSC: <strong>${bankIfsc || "N/A"}</strong><br>
                Beneficiary: <strong>${beneficiaryName || brandName}</strong> &middot; SAC: 997212 (TDS §194-I Applicable)
              </div>

              <!-- Button CTA -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-bottom: 24px;">
                <tr>
                  <td align="center">
                    <a href="${portalUrl}" style="background-color: #1e3a8a; color: #ffffff; display: inline-block; padding: 14px 32px; font-size: 14px; font-weight: 800; text-decoration: none; border-radius: 12px; box-shadow: 0 4px 12px rgba(30,58,138,0.3);">
                      View & Settle Invoice Online &rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin: 0;">
                If you have already initiated this wire transfer, please input your bank UTR transaction number directly in your portal to receive instant automated settlement receipt.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding: 20px 32px; background-color: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center; font-size: 11px; color: #94a3b8;">
              &copy; ${new Date().getFullYear()} ${brandName} &middot; Managed via OfficeX Commercial Asset Operations
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to,
      subject: `Tax Invoice ${invoiceNumber} issued for ${propertyName} (Due: ${dueDate})`,
      html: htmlContent,
      text: `Tax Invoice ${invoiceNumber} issued for ${propertyName} (${spaceName}). Gross Amount: ₹${formattedAmount}. Payment Due: ${dueDate}. Please settle online at: ${portalUrl}`,
    });

    console.log(`[OfficeX Email] Invoice ${invoiceNumber} delivered to ${to} (MessageId: ${info.messageId})`);
    return { success: true, messageId: info.messageId };
  } catch (error: any) {
    console.error(`[OfficeX Email Error] Failed to send invoice email to ${to}:`, error);
    return { success: false, error: error.message };
  }
}

export interface SendReminderEmailOptions {
  to: string;
  tenantName: string;
  invoiceNumber: string;
  propertyName?: string;
  spaceName?: string;
  balanceDue: number | string;
  dueDate: string;
  senderName?: string;
  message?: string;
  brandName?: string;
  portalUrl?: string;
}

/**
 * Dispatches a collection / overdue payment reminder email to the tenant
 */
export async function sendPaymentReminderEmail({
  to,
  tenantName,
  invoiceNumber,
  propertyName = "Commercial Centre",
  spaceName = "Commercial Space",
  balanceDue,
  dueDate,
  senderName = "Property Management",
  message,
  brandName = "OfficeX Asset Management",
  portalUrl = "https://www.officex.pro/portal/invoices",
}: SendReminderEmailOptions): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const formattedBalance = Number(balanceDue).toLocaleString("en-IN", { minimumFractionDigits: 2 });
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Collections" <${process.env.SMTP_USER}>`;

  if (!transporter) {
    console.warn(`[OfficeX Email] Transporter not ready. Would send reminder to ${to}`);
    return { success: true, simulated: true };
  }

  const customNote = message || `This is an official notice regarding outstanding invoice ${invoiceNumber} for ${propertyName} &middot; ${spaceName}. Please remit payment to maintain your account in good standing.`;

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Payment Reminder — ${invoiceNumber}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="padding: 30px 16px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 10px 30px rgba(0,0,0,0.06);">
          <!-- Header -->
          <tr>
            <td style="padding: 24px 32px; background: linear-gradient(135deg, #7c2d12 0%, #b45309 100%);">
              <table width="100%" border="0" cellspacing="0" cellpadding="0">
                <tr>
                  <td>
                    <span style="color: #ffffff; font-size: 18px; font-weight: 900;">⚠️ Payment Notice &middot; ${senderName}</span>
                    <span style="color: #fde68a; font-size: 11px; display: block; margin-top: 4px; text-transform: uppercase; font-weight: 700;">Account Receivables & Collections</span>
                  </td>
                  <td align="right">
                    <span style="background: rgba(255,255,255,0.2); color: #ffffff; font-size: 11px; font-weight: 800; padding: 4px 10px; border-radius: 999px;">
                      DUE: ${dueDate}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Body -->
          <tr>
            <td style="padding: 32px;">
              <p style="font-size: 14px; color: #475569; margin: 0 0 16px 0;">
                Dear <strong>${tenantName}</strong>,
              </p>
              
              <div style="background-color: #fef3c7; border-left: 4px solid #f59e0b; padding: 16px; border-radius: 0 12px 12px 0; margin-bottom: 24px;">
                <p style="font-size: 13px; color: #92400e; margin: 0; line-height: 1.6; font-weight: 500;">
                  ${customNote}
                </p>
              </div>

              <!-- Balance Card -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; margin-bottom: 24px;">
                <tr>
                  <td style="padding: 20px;">
                    <span style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700;">Current Balance Outstanding</span>
                    <div style="font-size: 32px; font-weight: 900; color: #b45309; margin-top: 4px;">
                      ₹${formattedBalance}
                    </div>
                    <div style="font-size: 12px; color: #475569; margin-top: 4px;">
                      Invoice: <strong>${invoiceNumber}</strong> &middot; Property: <strong>${propertyName} (${spaceName})</strong>
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Button CTA -->
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="margin-bottom: 24px;">
                <tr>
                  <td align="center">
                    <a href="${portalUrl}" style="background-color: #b45309; color: #ffffff; display: inline-block; padding: 14px 32px; font-size: 14px; font-weight: 800; text-decoration: none; border-radius: 12px; box-shadow: 0 4px 12px rgba(180,83,9,0.3);">
                      Click Here to Settle Balance Now &rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <p style="font-size: 12px; color: #64748b; line-height: 1.5; margin: 0;">
                If your accounting team has already remitted via RTGS/NEFT, please log your bank UTR on the portal so our finance team can instantly match and issue your settlement receipt.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="padding: 20px 32px; background-color: #f8fafc; border-top: 1px solid #e2e8f0; text-align: center; font-size: 11px; color: #94a3b8;">
              Dispatched by ${senderName} on behalf of ${brandName} via OfficeX
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to,
      subject: `Payment Reminder: Invoice ${invoiceNumber} for ${propertyName} (₹${formattedBalance})`,
      html: htmlContent,
      text: `Payment Reminder: Outstanding balance of ₹${formattedBalance} for Invoice ${invoiceNumber} (${propertyName}). Please settle promptly via: ${portalUrl}`,
    });

    console.log(`[OfficeX Email] Payment reminder for ${invoiceNumber} delivered to ${to} (MessageId: ${info.messageId})`);
    return { success: true, messageId: info.messageId };
  } catch (error: any) {
    console.error(`[OfficeX Email Error] Failed to send reminder email to ${to}:`, error);
    return { success: false, error: error.message };
  }
}

export interface SendOwnerPreBillingEmailOptions {
  to: string;
  ownerName?: string;
  tenantName: string;
  propertyName: string;
  spaceName?: string;
  contractCode: string;
  billingPeriod: string;
  triggerDate: string;
  dueDate: string;
  estimatedTaxable: number;
  estimatedGst: number;
  estimatedGross: number;
  reviewUrl?: string;
}

/**
 * Dispatches the 24-hour advance notification to the Property Owner / PM before
 * an automated monthly invoice is generated and queued for Tenant dispatch.
 */
export async function sendOwnerPreBillingNoticeEmail({
  to,
  ownerName = "Property Owner",
  tenantName,
  propertyName,
  spaceName = "Commercial Space",
  contractCode,
  billingPeriod,
  triggerDate,
  dueDate,
  estimatedTaxable,
  estimatedGst,
  estimatedGross,
  reviewUrl = "https://www.officex.pro/properties/rent-roll",
}: SendOwnerPreBillingEmailOptions): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const formattedGross = Number(estimatedGross).toLocaleString("en-IN", { minimumFractionDigits: 2 });
  const formattedTaxable = Number(estimatedTaxable).toLocaleString("en-IN", { minimumFractionDigits: 2 });
  const formattedGst = Number(estimatedGst).toLocaleString("en-IN", { minimumFractionDigits: 2 });
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Autopilot" <${process.env.SMTP_USER}>`;

  if (!transporter) {
    console.warn(`[OfficeX Email] Transporter not ready. Would send T-24h pre-billing notice for ${contractCode} (${billingPeriod}) to ${to}`);
    return { success: true, simulated: true };
  }

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Upcoming Auto-Invoice Notice — ${contractCode}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="padding: 30px 16px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden;">
          <tr>
            <td style="padding: 24px 32px; background: linear-gradient(135deg, #0f172a 0%, #0f766e 100%);">
              <span style="color: #99f6e4; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.8px; display: block;">24-Hour Advance Billing Notice</span>
              <span style="color: #ffffff; font-size: 20px; font-weight: 900; display: block; margin-top: 4px;">Upcoming Monthly Invoice Tomorrow</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 28px 32px;">
              <p style="font-size: 14px; color: #334155; margin: 0 0 14px 0;">Hello <strong>${ownerName}</strong>,</p>
              <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 20px 0;">
                Your scheduled billing cycle for <strong>${tenantName}</strong> (${propertyName} &middot; ${spaceName}, Contract <strong>${contractCode}</strong>) will auto-generate in <strong>24 hours</strong> on <strong>${triggerDate}</strong> for period <strong>${billingPeriod}</strong>.
              </p>
              <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 14px; margin-bottom: 20px;">
                <tr>
                  <td style="padding: 16px 20px; border-bottom: 1px solid #e2e8f0;">
                    <span style="font-size: 11px; text-transform: uppercase; color: #64748b; font-weight: 700;">Estimated Gross Invoice (incl. 18% GST)</span>
                    <div style="font-size: 26px; font-weight: 900; color: #0f766e; margin-top: 4px;">₹${formattedGross}</div>
                    <div style="font-size: 12px; color: #64748b; margin-top: 4px;">Taxable: ₹${formattedTaxable} + GST: ₹${formattedGst} &middot; Due Date: <strong>${dueDate}</strong></div>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 12px 20px; font-size: 12px; color: #475569;">
                    Once generated tomorrow, the draft will also sit in a <strong>2-hour Owner Review Buffer</strong> before automatically dispatching to the Tenant Portal.
                  </td>
                </tr>
              </table>
              <table width="100%" border="0" cellspacing="0" cellpadding="0">
                <tr>
                  <td align="center">
                    <a href="${reviewUrl}" style="background-color: #0f766e; color: #ffffff; display: inline-block; padding: 12px 28px; font-size: 13px; font-weight: 800; text-decoration: none; border-radius: 10px;">
                      Review Lease Terms or Adjust Before Billing &rarr;
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to,
      subject: `24h Notice: Auto-Invoice Scheduled Tomorrow for ${tenantName} (${contractCode}) — ₹${formattedGross}`,
      html: htmlContent,
      text: `24h Pre-Billing Notice: Lease ${contractCode} (${tenantName} at ${propertyName}) will auto-generate a draft invoice of ₹${formattedGross} on ${triggerDate} (Due: ${dueDate}), followed by a 2-hour review buffer before tenant dispatch. Review at: ${reviewUrl}`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] Failed to send T-24h owner notice to ${to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export interface SendOwnerBufferEmailOptions {
  to: string;
  ownerName?: string;
  billingPeriod: string;
  invoiceCount: number;
  totalGross: number;
  releaseAtIst: string;
  invoiceNumbers: string[];
  reviewUrl?: string;
}

/**
 * Notifies the Property Owner / PM that draft invoices are ready in the 2-hour review buffer
 * and will auto-issue to Tenants unless paused or modified.
 */
export async function sendOwnerBufferAlertEmail({
  to,
  ownerName = "Property Owner",
  billingPeriod,
  invoiceCount,
  totalGross,
  releaseAtIst,
  invoiceNumbers,
  reviewUrl = "https://www.officex.pro/operate/invoices",
}: SendOwnerBufferEmailOptions): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const formattedGross = Number(totalGross).toLocaleString("en-IN", { minimumFractionDigits: 2 });
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Autopilot" <${process.env.SMTP_USER}>`;

  if (!transporter) {
    console.warn(`[OfficeX Email] Transporter not ready. Would send 2h review buffer alert (${invoiceCount} invoices, ${billingPeriod}) to ${to}`);
    return { success: true, simulated: true };
  }

  const listSummary = invoiceNumbers.slice(0, 8).join(", ") + (invoiceNumbers.length > 8 ? ` (+${invoiceNumbers.length - 8} more)` : "");
  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>2-Hour Owner Review Window — ${billingPeriod}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="padding: 30px 16px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden;">
          <tr>
            <td style="padding: 24px 32px; background: linear-gradient(135deg, #1e1b4b 0%, #4338ca 100%);">
              <span style="color: #c7d2fe; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.8px; display: block;">2-Hour Safety Review Buffer Active</span>
              <span style="color: #ffffff; font-size: 20px; font-weight: 900; display: block; margin-top: 4px;">${invoiceCount} Draft Invoice(s) Queued for ${billingPeriod}</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 28px 32px;">
              <p style="font-size: 14px; color: #334155; margin: 0 0 14px 0;">Hello <strong>${ownerName}</strong>,</p>
              <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 20px 0;">
                Monthly draft invoices (<strong>${listSummary}</strong>) totaling <strong>₹${formattedGross}</strong> have been generated and placed in a <strong>2-hour review buffer</strong>.
                If not paused or edited, they will automatically issue to Tenants at <strong>${releaseAtIst}</strong>.
              </p>
              <table width="100%" border="0" cellspacing="0" cellpadding="0">
                <tr>
                  <td align="center">
                    <a href="${reviewUrl}" style="background-color: #4338ca; color: #ffffff; display: inline-block; padding: 12px 28px; font-size: 13px; font-weight: 800; text-decoration: none; border-radius: 10px;">
                      Review, Pause, or Send Now &rarr;
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to,
      subject: `Review Window (2h): ${invoiceCount} Invoice(s) Queued for ${billingPeriod} — ₹${formattedGross}`,
      html: htmlContent,
      text: `${invoiceCount} draft invoice(s) (${listSummary}) totaling ₹${formattedGross} are in the 2-hour Owner Review Buffer and will auto-send to Tenant Portal at ${releaseAtIst} unless paused. Review: ${reviewUrl}`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] Failed to send 2h buffer alert to ${to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export interface SendDelegationInviteEmailOptions {
  to: string;
  managerName: string;
  propertyName: string;
  inviteLink: string;
  ownerName?: string;
  rights?: string[];
}

/**
 * Sends a real property management delegation invitation email with a direct account activation link.
 */
export async function sendDelegationInviteEmail({
  to,
  managerName,
  propertyName,
  inviteLink,
  ownerName = "Commercial Asset Owner",
  rights = [],
}: SendDelegationInviteEmailOptions): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Asset Management" <${process.env.SMTP_USER}>`;

  if (!transporter) {
    console.warn(`[OfficeX Email] Transporter not ready. Would send delegation invite to ${to} for ${propertyName}`);
    return { success: true, simulated: true };
  }

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Delegated Property Management Invitation</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="padding: 32px 16px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          <tr>
            <td style="padding: 28px 32px; background: linear-gradient(135deg, #0F8B7D 0%, #064e46 100%);">
              <span style="color: #99f6e4; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; display: block;">Commercial Property Delegation</span>
              <span style="color: #ffffff; font-size: 22px; font-weight: 900; display: block; margin-top: 6px;">Property Management Invitation</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 32px;">
              <p style="font-size: 15px; color: #334155; margin: 0 0 16px 0;">Hello <strong>${managerName}</strong>,</p>
              <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 20px 0;">
                You have been assigned delegated property management authority for <strong>${propertyName}</strong> by <strong>${ownerName}</strong> on OfficeX.
              </p>

              <div style="background-color: #f0fdfa; border: 1px solid #ccfbf1; border-radius: 12px; padding: 18px; margin-bottom: 24px;">
                <p style="margin: 0 0 8px 0; font-size: 12px; font-weight: 800; text-transform: uppercase; color: #0f766e; letter-spacing: 0.5px;">Your Delegated Commercial Mandate:</p>
                <ul style="margin: 0; padding-left: 20px; font-size: 13px; color: #115e59; line-height: 1.6;">
                  <li><strong>Managed Asset:</strong> ${propertyName}</li>
                  <li><strong>Operational Console:</strong> Rent roll oversight, billing runs, and tenant management</li>
                  <li><strong>Status:</strong> Pending Activation</li>
                </ul>
              </div>

              <p style="font-size: 13px; color: #64748b; line-height: 1.5; margin: 0 0 24px 0;">
                Click the button below to accept this mandate, configure your password, and access your live Property Manager Dashboard:
              </p>

              <table width="100%" border="0" cellspacing="0" cellpadding="0">
                <tr>
                  <td align="center" style="padding-bottom: 24px;">
                    <a href="${inviteLink}" style="background-color: #0F8B7D; color: #ffffff; display: inline-block; padding: 14px 32px; font-size: 14px; font-weight: 800; text-decoration: none; border-radius: 12px; box-shadow: 0 4px 10px rgba(15, 139, 125, 0.25);">
                      Activate Management Console &rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <p style="font-size: 11px; color: #94a3b8; word-break: break-all; margin: 0; text-align: center;">
                Direct URL: <a href="${inviteLink}" style="color: #0F8B7D; text-decoration: underline;">${inviteLink}</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding: 16px 32px; background-color: #f8fafc; border-top: 1px solid #f1f5f9; text-align: center;">
              <span style="font-size: 11px; color: #94a3b8;">OfficeX Commercial Real Estate &amp; Asset Management Autopilot</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to,
      subject: `Management Invitation: Delegated Authority for ${propertyName} on OfficeX`,
      html: htmlContent,
      text: `Hello ${managerName},\n\nYou have been assigned delegated property management authority for ${propertyName} by ${ownerName} on OfficeX.\n\nPlease activate your console and create your password using this link:\n${inviteLink}\n\nBest regards,\nOfficeX Team`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] Failed to send delegation invite to ${to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export interface SendBillingDisputeEmailOptions {
  to: string;
  recipientName?: string;
  recipientRoleLabel?: string;
  disputeCode: string;
  invoiceNumber: string;
  occupantName: string;
  propertyName: string;
  disputeTypeLabel: string;
  description: string;
  disputedAmount?: number | null;
  invoiceGrossTotal?: number | null;
  slaDeadline?: string;
  attachmentName?: string | null;
  reviewUrl: string;
}

/**
 * Sends a structured billing dispute alert email to Property Owner and/or Delegated Property Manager.
 */
export async function sendBillingDisputeEmail({
  to,
  recipientName = "Property Administrator",
  recipientRoleLabel = "Owner / Property Manager",
  disputeCode,
  invoiceNumber,
  occupantName,
  propertyName,
  disputeTypeLabel,
  description,
  disputedAmount,
  invoiceGrossTotal,
  slaDeadline = "Within 7 Days",
  attachmentName,
  reviewUrl,
}: SendBillingDisputeEmailOptions): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Asset Management" <${process.env.SMTP_USER}>`;

  if (!transporter) {
    console.warn(`[OfficeX Email] Transporter not ready. Would send dispute alert ${disputeCode} to ${to}`);
    return { success: true, simulated: true };
  }

  const disputedAmtText =
    disputedAmount && disputedAmount > 0
      ? `₹${Number(disputedAmount).toLocaleString("en-IN")}`
      : invoiceGrossTotal
      ? `Full Invoice (₹${Number(invoiceGrossTotal).toLocaleString("en-IN")})`
      : "Full Invoice";

  const htmlContent = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Billing Dispute Alert - ${disputeCode}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="padding: 32px 16px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #ffffff; border-radius: 20px; border: 1px solid #e2e8f0; overflow: hidden;">
          <tr>
            <td style="padding: 24px 32px; background: linear-gradient(135deg, #be123c 0%, #881337 100%);">
              <span style="color: #fecdd3; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 1px; display: block;">Tenant Billing Dispute &middot; ${recipientRoleLabel}</span>
              <span style="color: #ffffff; font-size: 20px; font-weight: 900; display: block; margin-top: 6px;">Dispute ${disputeCode} Raised on ${invoiceNumber}</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 28px 32px;">
              <p style="font-size: 14px; color: #334155; margin: 0 0 16px 0;">Hello <strong>${recipientName}</strong>,</p>
              <p style="font-size: 14px; color: #475569; line-height: 1.6; margin: 0 0 20px 0;">
                Corporate tenant <strong>${occupantName}</strong> at <strong>${propertyName}</strong> has raised a billing dispute regarding invoice <strong>${invoiceNumber}</strong>.
              </p>

              <div style="background-color: #fff1f2; border: 1px solid #fecdd3; border-radius: 12px; padding: 16px; margin-bottom: 20px;">
                <p style="margin: 0 0 6px 0; font-size: 12px; color: #881337;"><strong>Discrepancy Reason:</strong> ${disputeTypeLabel}</p>
                <p style="margin: 0 0 6px 0; font-size: 12px; color: #881337;"><strong>Disputed Amount:</strong> ${disputedAmtText}</p>
                <p style="margin: 0 0 6px 0; font-size: 12px; color: #881337;"><strong>SLA Target Deadline:</strong> ${slaDeadline}</p>
                ${attachmentName ? `<p style="margin: 0; font-size: 12px; color: #881337;"><strong>Supporting File Referenced:</strong> ${attachmentName}</p>` : ""}
              </div>

              <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-bottom: 24px;">
                <p style="margin: 0 0 6px 0; font-size: 11px; font-weight: 800; text-transform: uppercase; color: #64748b;">Tenant Explanation</p>
                <p style="margin: 0; font-size: 13px; color: #0f172a; line-height: 1.5; white-space: pre-wrap;">${description}</p>
              </div>

              <table width="100%" border="0" cellspacing="0" cellpadding="0">
                <tr>
                  <td align="center">
                    <a href="${reviewUrl}" style="background-color: #0F8B7D; color: #ffffff; display: inline-block; padding: 12px 28px; font-size: 13px; font-weight: 800; text-decoration: none; border-radius: 10px;">
                      Review &amp; Resolve Dispute &rarr;
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding: 16px 32px; background-color: #f8fafc; border-top: 1px solid #f1f5f9; text-align: center;">
              <span style="font-size: 11px; color: #94a3b8;">Late payment penalties are paused on ${invoiceNumber} until this dispute is resolved.</span>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
  `;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to,
      subject: `[Action Required] Billing Dispute ${disputeCode} — ${occupantName} (${invoiceNumber})`,
      html: htmlContent,
      text: `Hello ${recipientName},\n\nTenant ${occupantName} (${propertyName}) raised billing dispute ${disputeCode} on invoice ${invoiceNumber}.\nReason: ${disputeTypeLabel}\nDisputed Amount: ${disputedAmtText}\nSLA Deadline: ${slaDeadline}\n\nDetails:\n${description}\n\nReview in OfficeX: ${reviewUrl}`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] Failed to send billing dispute email to ${to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export interface SendDisputeResolutionEmailOptions {
  to: string;
  occupantName: string;
  disputeCode: string;
  invoiceNumber: string;
  newStatus: string;
  resolution?: string | null;
  portalUrl: string;
}

/**
 * Notifies the occupant when a dispute status is updated / resolved / rejected.
 */
export async function sendDisputeResolutionEmail({
  to,
  occupantName,
  disputeCode,
  invoiceNumber,
  newStatus,
  resolution,
  portalUrl,
}: SendDisputeResolutionEmailOptions): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Asset Management" <${process.env.SMTP_USER}>`;

  if (!transporter) {
    console.warn(`[OfficeX Email] Transporter not ready. Would send dispute status update ${disputeCode} to ${to}`);
    return { success: true, simulated: true };
  }

  const statusLabel = newStatus.replace(/_/g, " ").toUpperCase();
  const htmlContent = `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Dispute Update - ${disputeCode}</title></head>
<body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <div style="padding:20px 28px;background:#0F8B7D;color:#ffffff;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;opacity:0.85;">Tenant Portal Dispute Update</div>
      <div style="font-size:18px;font-weight:800;margin-top:4px;">${disputeCode} &mdash; ${statusLabel}</div>
    </div>
    <div style="padding:24px 28px;">
      <p style="font-size:14px;margin:0 0 12px 0;">Hello <strong>${occupantName}</strong>,</p>
      <p style="font-size:13px;color:#475569;line-height:1.6;margin:0 0 16px 0;">
        Your billing dispute <strong>${disputeCode}</strong> for invoice <strong>${invoiceNumber}</strong> has been updated to <strong>${statusLabel}</strong>.
      </p>
      ${
        resolution
          ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin-bottom:20px;"><div style="font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;margin-bottom:4px;">Resolution Note</div><div style="font-size:13px;color:#0f172a;">${resolution}</div></div>`
          : ""
      }
      <a href="${portalUrl}" style="display:inline-block;background:#0F8B7D;color:#ffffff;padding:10px 22px;border-radius:10px;font-size:13px;font-weight:700;text-decoration:none;">View in Tenant Portal &rarr;</a>
    </div>
  </div>
</body>
</html>`;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to,
      subject: `Dispute ${disputeCode} (${invoiceNumber}) — ${statusLabel}`,
      html: htmlContent,
      text: `Hello ${occupantName},\n\nYour dispute ${disputeCode} for invoice ${invoiceNumber} is now ${statusLabel}.\n${resolution ? `Resolution Note: ${resolution}\n` : ""}\nView details: ${portalUrl}`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] Failed to send dispute update to ${to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function sendBankDetailsRequestEmail(params: {
  to: string;
  ownerName: string;
  tenantName: string;
  tenantEmail?: string;
  invoiceNumbers?: string;
  amountText: string;
  note?: string;
  setupUrl: string;
}): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Asset Management" <${process.env.SMTP_USER}>`;
  if (!transporter) {
    return { success: true, simulated: true };
  }

  const html = `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <div style="padding:20px 28px;background:#0F8B7D;color:#ffffff;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;opacity:0.85;">Tenant Net Banking Setup Request</div>
      <div style="font-size:18px;font-weight:800;margin-top:4px;">Action Required: Add Your Bank Account Details</div>
    </div>
    <div style="padding:24px 28px;">
      <p style="font-size:14px;margin:0 0 12px 0;">Hello <strong>${params.ownerName}</strong>,</p>
      <p style="font-size:13px;color:#475569;line-height:1.6;margin:0 0 16px 0;">
        Your tenant <strong>${params.tenantName}</strong>${params.tenantEmail ? ` (${params.tenantEmail})` : ""} is trying to pay <strong>${params.amountText}</strong>${params.invoiceNumbers ? ` for invoice <strong>${params.invoiceNumbers}</strong>` : ""} via Net Banking (NEFT/RTGS/IMPS), but your beneficiary bank account coordinates are not configured yet.
      </p>
      ${params.note ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;margin-bottom:16px;font-size:12px;"><strong>Tenant Note:</strong> ${params.note}</div>` : ""}
      <a href="${params.setupUrl}" style="display:inline-block;background:#0F8B7D;color:#ffffff;padding:12px 24px;border-radius:10px;font-size:13px;font-weight:700;text-decoration:none;">Add Bank Account Details &rarr;</a>
    </div>
  </div>
</body>
</html>`;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to: params.to,
      subject: `[Action Required] ${params.tenantName} requested your Bank Details to pay ${params.amountText}`,
      html,
      text: `Hello ${params.ownerName},\n\nTenant ${params.tenantName} requested your bank details to pay ${params.amountText}${params.invoiceNumbers ? ` (${params.invoiceNumbers})` : ""} via Net Banking.\n\nComplete your banking setup here: ${params.setupUrl}`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] sendBankDetailsRequestEmail failed for ${params.to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function sendBankDetailsReadyEmail(params: {
  to: string;
  tenantName: string;
  spvName: string;
  bankName: string;
  portalUrl: string;
}): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Asset Management" <${process.env.SMTP_USER}>`;
  if (!transporter) {
    return { success: true, simulated: true };
  }

  const html = `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <div style="padding:20px 28px;background:#0F8B7D;color:#ffffff;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;opacity:0.85;">Net Banking Enabled</div>
      <div style="font-size:18px;font-weight:800;margin-top:4px;">Owner Bank Details Are Now Ready</div>
    </div>
    <div style="padding:24px 28px;">
      <p style="font-size:14px;margin:0 0 12px 0;">Hello <strong>${params.tenantName}</strong>,</p>
      <p style="font-size:13px;color:#475569;line-height:1.6;margin:0 0 18px 0;">
        Your Property Owner has added verified beneficiary bank coordinates (<strong>${params.spvName}</strong> &middot; ${params.bankName}). You can now complete your NEFT / RTGS / IMPS transfer and submit your UTR in the Tenant Portal.
      </p>
      <a href="${params.portalUrl}" style="display:inline-block;background:#0F8B7D;color:#ffffff;padding:12px 24px;border-radius:10px;font-size:13px;font-weight:700;text-decoration:none;">Pay via Net Banking &rarr;</a>
    </div>
  </div>
</body>
</html>`;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to: params.to,
      subject: `Net Banking Ready: Owner Bank Details Added for ${params.spvName}`,
      html,
      text: `Hello ${params.tenantName},\n\nYour Property Owner added verified bank details (${params.spvName} - ${params.bankName}).\nOpen the Tenant Portal to view Account & IFSC and submit your UTR: ${params.portalUrl}`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] sendBankDetailsReadyEmail failed for ${params.to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function sendUtrSubmittedAlertEmail(params: {
  to: string;
  recipientName: string;
  tenantName: string;
  utrReference: string;
  paymentMethod: string;
  amountInr: number;
  invoiceNumbers?: string;
  verifyUrl: string;
}): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Asset Management" <${process.env.SMTP_USER}>`;
  if (!transporter) {
    return { success: true, simulated: true };
  }

  const amt = `₹${Number(params.amountInr).toLocaleString("en-IN")}`;
  const html = `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <div style="padding:20px 28px;background:#0F8B7D;color:#ffffff;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;opacity:0.85;">Bank Wire UTR Submitted</div>
      <div style="font-size:18px;font-weight:800;margin-top:4px;">Verify ${amt} Transfer (${params.utrReference})</div>
    </div>
    <div style="padding:24px 28px;">
      <p style="font-size:14px;margin:0 0 12px 0;">Hello <strong>${params.recipientName}</strong>,</p>
      <p style="font-size:13px;color:#475569;line-height:1.6;margin:0 0 16px 0;">
        Tenant <strong>${params.tenantName}</strong> has submitted a direct bank transfer for verification:
      </p>
      <div style="background:#f0fdfa;border:1px solid #ccfbf1;border-radius:10px;padding:14px;margin-bottom:18px;font-size:12px;">
        <div><strong>UTR / Reference:</strong> ${params.utrReference}</div>
        <div><strong>Channel:</strong> ${params.paymentMethod}</div>
        <div><strong>Amount:</strong> ${amt}</div>
        ${params.invoiceNumbers ? `<div><strong>Target Invoice(s):</strong> ${params.invoiceNumbers}</div>` : ""}
      </div>
      <p style="font-size:12px;color:#64748b;margin:0 0 18px 0;">
        Please check your bank statement for this credit and click below to mark the invoice(s) as Paid.
      </p>
      <a href="${params.verifyUrl}" style="display:inline-block;background:#0F8B7D;color:#ffffff;padding:12px 24px;border-radius:10px;font-size:13px;font-weight:700;text-decoration:none;">Verify Credit &amp; Mark Paid &rarr;</a>
    </div>
  </div>
</body>
</html>`;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to: params.to,
      subject: `[Verify Credit] ${params.tenantName} submitted UTR ${params.utrReference} (${amt})`,
      html,
      text: `Hello ${params.recipientName},\n\nTenant ${params.tenantName} submitted ${params.paymentMethod} UTR ${params.utrReference} for ${amt}${params.invoiceNumbers ? ` (${params.invoiceNumbers})` : ""}.\nConfirm receipt in your bank account and mark Paid: ${params.verifyUrl}`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] sendUtrSubmittedAlertEmail failed for ${params.to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function sendUtrConfirmationEmail(params: {
  to: string;
  tenantName: string;
  paymentCode: string;
  utrReference: string;
  amountInr: number;
  verified: boolean;
  reasonOrNotes?: string;
  portalUrl: string;
}): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Asset Management" <${process.env.SMTP_USER}>`;
  if (!transporter) {
    return { success: true, simulated: true };
  }

  const amt = `₹${Number(params.amountInr).toLocaleString("en-IN")}`;
  const headerBg = params.verified ? "#059669" : "#be123c";
  const headline = params.verified
    ? `Payment Confirmed & Marked Paid (${amt})`
    : `Bank Transfer UTR Needs Attention (${params.utrReference})`;

  const html = `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <div style="padding:20px 28px;background:${headerBg};color:#ffffff;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;opacity:0.85;">Tenant Payment Update</div>
      <div style="font-size:18px;font-weight:800;margin-top:4px;">${headline}</div>
    </div>
    <div style="padding:24px 28px;">
      <p style="font-size:14px;margin:0 0 12px 0;">Hello <strong>${params.tenantName}</strong>,</p>
      <p style="font-size:13px;color:#475569;line-height:1.6;margin:0 0 16px 0;">
        ${
          params.verified
            ? `Your Property Owner has verified receipt of <strong>${amt}</strong> (UTR: <strong>${params.utrReference}</strong>, Receipt: <strong>${params.paymentCode}</strong>) and updated your invoice status accordingly.`
            : `Your submitted bank wire UTR <strong>${params.utrReference}</strong> (${amt}) could not be verified (${params.reasonOrNotes || "Credit not matched in bank statement"}). Please re-check your UTR or contact your Property Owner.`
        }
      </p>
      <a href="${params.portalUrl}" style="display:inline-block;background:#0F8B7D;color:#ffffff;padding:12px 24px;border-radius:10px;font-size:13px;font-weight:700;text-decoration:none;">View Invoices &amp; Receipts &rarr;</a>
    </div>
  </div>
</body>
</html>`;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to: params.to,
      subject: params.verified
        ? `Payment Confirmed: ${amt} (UTR ${params.utrReference}) — Marked Paid`
        : `Bank Wire Update Required: UTR ${params.utrReference}`,
      html,
      text: `Hello ${params.tenantName},\n\n${
        params.verified
          ? `Your payment of ${amt} (UTR ${params.utrReference}, Receipt ${params.paymentCode}) has been verified and applied to your invoices.`
          : `Your bank wire UTR ${params.utrReference} (${amt}) was not approved: ${params.reasonOrNotes || "Bank credit not found"}.`
      }\nView details: ${params.portalUrl}`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] sendUtrConfirmationEmail failed for ${params.to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function sendVisitorNotificationEmail(params: {
  to: string;
  subject: string;
  headline: string;
  bodyText: string;
  passNumber?: string;
  qrToken?: string;
  visitorName?: string;
  hostName?: string;
  zone?: string;
  visitWindow?: string;
  ctaUrl?: string;
  ctaLabel?: string;
}): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Visitor Gate" <${process.env.SMTP_USER}>`;
  if (!transporter) {
    return { success: true, simulated: true };
  }

  let qrAttachment: { filename: string; content: Buffer; cid: string } | null = null;
  if (params.qrToken) {
    try {
      const qrBuf = await QRCode.toBuffer(params.qrToken, {
        width: 220,
        margin: 1,
        color: { dark: "#0f172a", light: "#ffffff" },
      });
      qrAttachment = {
        filename: `visitor-pass-${params.passNumber || "qr"}.png`,
        content: qrBuf,
        cid: "visitorqr@officex",
      };
    } catch {}
  }

  const html = `
<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:16px;border:1px solid #e2e8f0;overflow:hidden;">
    <div style="padding:20px 28px;background:#0F172A;color:#ffffff;">
      <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#38bdf8;">OfficeX Visitor Management</div>
      <div style="font-size:18px;font-weight:800;margin-top:4px;">${params.headline}</div>
    </div>
    <div style="padding:24px 28px;">
      <p style="font-size:13px;color:#334155;line-height:1.6;margin:0 0 16px 0;">${params.bodyText}</p>
      ${
        qrAttachment
          ? `<div style="text-align:center;margin:0 0 18px 0;padding:14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
               <img src="cid:visitorqr@officex" alt="Visitor QR Pass" width="160" height="160" style="display:block;margin:0 auto 8px auto;border-radius:8px;background:#ffffff;padding:6px;" />
               <div style="font-size:11px;color:#0D7B6C;font-weight:700;">Present this QR at the Security / Reception Gate</div>
             </div>`
          : ""
      }
      <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin-bottom:18px;font-size:12px;">
        ${params.visitorName ? `<div><strong>Visitor:</strong> ${params.visitorName}</div>` : ""}
        ${params.passNumber ? `<div><strong>Pass #:</strong> ${params.passNumber}</div>` : ""}
        ${params.hostName ? `<div><strong>Host:</strong> ${params.hostName}</div>` : ""}
        ${params.zone ? `<div><strong>Zone:</strong> ${params.zone}</div>` : ""}
        ${params.visitWindow ? `<div><strong>Window:</strong> ${params.visitWindow}</div>` : ""}
      </div>
      ${params.ctaUrl ? `<a href="${params.ctaUrl}" style="display:inline-block;background:#0F8B7D;color:#ffffff;padding:12px 24px;border-radius:10px;font-size:13px;font-weight:700;text-decoration:none;">${params.ctaLabel || "Open Digital Pass"}</a>` : ""}
    </div>
  </div>
</body>
</html>`;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to: params.to,
      subject: params.subject,
      html,
      text: `${params.headline}\n\n${params.bodyText}${params.ctaUrl ? `\n\nDigital Pass Link: ${params.ctaUrl}` : ""}`,
      ...(qrAttachment ? { attachments: [qrAttachment] } : {}),
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] sendVisitorNotificationEmail failed for ${params.to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function isSmtpConfigured(): boolean {
  return Boolean(process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
}

export interface ComplianceDigestEmailItem {
  title: string;
  propertyName: string;
  category: string;
  dueDate: string;
  statusLabel: string;
  severity: "critical" | "warning" | "info";
}

export async function sendComplianceReminderEmail(params: {
  to: string;
  recipientName?: string;
  orgName?: string;
  subject: string;
  headline: string;
  summaryText: string;
  items: ComplianceDigestEmailItem[];
  portalUrl: string;
}): Promise<SendEmailResult> {
  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Statutory Compliance" <${process.env.SMTP_USER}>`;
  if (!transporter) {
    console.warn(`[OfficeX Compliance Email SIMULATED] To: ${params.to} | Subject: ${params.subject}`);
    return { success: true, simulated: true };
  }

  const rowsHtml = params.items.length > 0
    ? params.items
        .slice(0, 25)
        .map((item) => {
          const badgeBg =
            item.severity === "critical"
              ? "#fef2f2;color:#b91c1c;border:1px solid #fecaca"
              : item.severity === "warning"
                ? "#fffbeb;color:#b45309;border:1px solid #fde68a"
                : "#f0fdfa;color:#0f766e;border:1px solid #99f6e4";
          return `
            <tr>
              <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#0f172a;font-weight:700;">
                ${item.title}
                <div style="font-size:11px;font-weight:500;color:#64748b;margin-top:2px;">${item.propertyName} · ${item.category}</div>
              </td>
              <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;font-size:12px;color:#334155;font-family:monospace;white-space:nowrap;">${item.dueDate}</td>
              <td style="padding:10px 12px;border-bottom:1px solid #e2e8f0;text-align:right;white-space:nowrap;">
                <span style="display:inline-block;padding:3px 8px;border-radius:999px;font-size:10px;font-weight:800;text-transform:uppercase;background:${badgeBg};">${item.statusLabel}</span>
              </td>
            </tr>`;
        })
        .join("")
    : `<tr><td colspan="3" style="padding:14px;text-align:center;font-size:12px;color:#0f766e;font-weight:600;">All tracked obligations and certificates are currently compliant.</td></tr>`;

  const html = `
<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border-radius:18px;border:1px solid #e2e8f0;overflow:hidden;box-shadow:0 4px 20px rgba(15,23,42,0.06);">
    <div style="padding:22px 28px;background:#0D7B6C;color:#ffffff;">
      <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#99f6e4;">OfficeX Statutory Compliance · Alert &amp; Reminder</div>
      <div style="font-size:20px;font-weight:800;margin-top:6px;">${params.headline}</div>
      ${params.orgName ? `<div style="font-size:12px;color:#ccfbf1;margin-top:4px;">Portfolio: ${params.orgName}</div>` : ""}
    </div>
    <div style="padding:24px 28px;">
      <p style="font-size:13px;color:#334155;line-height:1.6;margin:0 0 18px 0;">
        Hello ${params.recipientName || "Compliance Team"},<br/><br/>
        ${params.summaryText}
      </p>
      <table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;margin-bottom:22px;">
        <thead>
          <tr style="background:#f8fafc;">
            <th style="padding:10px 12px;text-align:left;font-size:11px;text-transform:uppercase;color:#64748b;border-bottom:1px solid #e2e8f0;">Requirement / Asset</th>
            <th style="padding:10px 12px;text-align:left;font-size:11px;text-transform:uppercase;color:#64748b;border-bottom:1px solid #e2e8f0;">Due Date</th>
            <th style="padding:10px 12px;text-align:right;font-size:11px;text-transform:uppercase;color:#64748b;border-bottom:1px solid #e2e8f0;">Status</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <a href="${params.portalUrl}" style="display:inline-block;background:#0D7B6C;color:#ffffff;padding:12px 24px;border-radius:10px;font-size:13px;font-weight:700;text-decoration:none;">Open Compliance Console →</a>
      <div style="margin-top:20px;padding-top:14px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
        Configure reminder timing &amp; recipient emails anytime inside Alerts &amp; Settings in OfficeX.
      </div>
    </div>
  </div>
</body>
</html>`;

  const plainList = params.items
    .map((i) => `- [${i.statusLabel}] ${i.title} (${i.propertyName}) — Due: ${i.dueDate}`)
    .join("\n");

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to: params.to,
      subject: params.subject,
      html,
      text: `${params.headline}\n\n${params.summaryText}\n\n${plainList}\n\nOpen Console: ${params.portalUrl}`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] sendComplianceReminderEmail failed for ${params.to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function sendMarketplaceEventEmail(params: {
  to: string;
  subject: string;
  headline: string;
  bodyText: string;
  ctaLabel?: string;
  ctaUrl?: string;
}): Promise<SendEmailResult> {
  const to = String(params.to || "").trim().toLowerCase();
  if (!to || !to.includes("@")) {
    return { success: false, error: "Invalid recipient email." };
  }
  const transporter = getTransporter();
  const fromAddress = process.env.SMTP_FROM || `"OfficeX Marketplace" <${process.env.SMTP_USER}>`;
  if (!transporter) {
    console.warn(`[OfficeX Marketplace Email SIMULATED] To: ${to} | Subject: ${params.subject}`);
    return { success: true, simulated: true };
  }

  const esc = (s: string) =>
    String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const ctaHtml =
    params.ctaUrl && params.ctaLabel
      ? `<div style="margin-top:20px;"><a href="${esc(params.ctaUrl)}" style="display:inline-block;padding:11px 20px;background:#0F8B7D;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:700;font-size:13px;">${esc(params.ctaLabel)}</a></div>`
      : "";

  const html = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
    <div style="background:#0f172a;padding:18px 24px;color:#ffffff;font-weight:800;font-size:15px;">OfficeX Marketplace</div>
    <div style="padding:24px;">
      <h2 style="margin:0 0 12px;font-size:18px;color:#0f172a;">${esc(params.headline)}</h2>
      <p style="margin:0;font-size:13.5px;line-height:1.6;color:#334155;white-space:pre-line;">${esc(params.bodyText)}</p>
      ${ctaHtml}
    </div>
  </div>
</body>
</html>`;

  try {
    const info = await transporter.sendMail({
      from: fromAddress,
      to,
      subject: params.subject,
      html,
      text: `${params.headline}\n\n${params.bodyText}${params.ctaUrl ? `\n\n${params.ctaLabel || "Open"}: ${params.ctaUrl}` : ""}`,
    });
    return { success: true, messageId: info.messageId };
  } catch (error: unknown) {
    console.error(`[OfficeX Email Error] sendMarketplaceEventEmail failed for ${to}:`, error);
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}



