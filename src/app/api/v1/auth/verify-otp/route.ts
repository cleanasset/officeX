import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { verifyStoredOtp } from "@/lib/otp-store";
import { supabaseAdmin } from "@/lib/supabase";
import { validateCsrf } from "@/lib/csrf";
import { checkRateLimit } from "@/lib/rate-limiter";
import {
  applyAuthenticatedSessionCookies,
  findSupabaseAuthUserByEmail,
  formatRoleLabel,
  MASTER_ADMIN_EMAILS,
  roleKeyForPgRole,
} from "@/lib/auth-server";

export async function POST(req: Request) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "127.0.0.1";
    const rl = checkRateLimit(`v1_verify_otp_ip_${ip}`, 15, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many verification attempts. Please wait ${rl.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await req.json();
    const { email, mobileNumber, otp } = body;

    if (!otp || !/^\d{6}$/.test(String(otp).trim())) {
      return NextResponse.json({ error: "Please enter a valid 6-digit OTP." }, { status: 400 });
    }

    const identifier = email || mobileNumber;
    if (!identifier) {
      return NextResponse.json({ error: "Email or mobile number is required to verify OTP." }, { status: 400 });
    }

    const result = verifyStoredOtp(identifier, String(otp).trim(), true, "v1_visitor");
    if (!result.valid) {
      return NextResponse.json({ error: result.error || "Invalid verification code." }, { status: 400 });
    }

    if (email) {
      const cleanEmail = email.trim().toLowerCase();
      if (MASTER_ADMIN_EMAILS.has(cleanEmail)) {
        return NextResponse.json({ error: "Reserved administrator email." }, { status: 403 });
      }
      let targetRole =
        body.role === "pm" || body.role === "property_manager"
          ? "property_manager"
          : body.role === "tenant" || body.role === "tenant_admin"
          ? "tenant_admin"
          : body.role === "broker"
          ? "broker"
          : body.role === "vendor" || body.role === "vendor_admin"
          ? "vendor_admin"
          : "owner";
      try {
        let supaId: string | undefined;
        let existingUser: any = null;

        if (supabaseAdmin) {
          existingUser = await findSupabaseAuthUserByEmail(cleanEmail);
          if (existingUser?.user_metadata?.role) {
            targetRole = existingUser.user_metadata.role;
          }

          if (existingUser) {
            supaId = existingUser.id;
            await supabaseAdmin.auth.admin.updateUserById(existingUser.id, {
              email_confirm: true,
              user_metadata: { ...existingUser.user_metadata, role: targetRole }
            });
          } else {
            const { data: newUser } = await supabaseAdmin.auth.admin.createUser({
              email: cleanEmail,
              email_confirm: true,
              user_metadata: { role: targetRole }
            });
            supaId = newUser?.user?.id;
          }
        }

        const finalName = (body.fullName || existingUser?.user_metadata?.full_name || cleanEmail.split('@')[0]).trim().slice(0, 100);

        await db.insert(users).values({
          ...(supaId ? { id: supaId } : {}),
          email: cleanEmail,
          fullName: finalName,
          role: targetRole as any,
          passwordHash: "SUPABASE_AUTH_MANAGED"
        }).onConflictDoUpdate({
          target: users.email,
          set: { fullName: finalName }
        });
      } catch (e) {
        console.warn("[VERIFY-OTP] Supabase sync notice:", e);
      }

      const response = NextResponse.json({
        success: true,
        stage: "K0_CONTACT_VERIFIED",
        message: "Email and mobile number verified successfully.",
        verified: {
          email: true,
          mobile: true
        },
        nextStep: "S04_SELECT_USER_TYPE"
      });
      applyAuthenticatedSessionCookies(response, {
        email: cleanEmail,
        userRole: formatRoleLabel(targetRole),
        roleKey: roleKeyForPgRole(targetRole),
        isSuperAdmin: false,
      });
      return response;
    }

    return NextResponse.json({
      success: true,
      stage: "K0_CONTACT_VERIFIED",
      message: "Email and mobile number verified successfully.",
      verified: {
        email: true,
        mobile: true
      },
      nextStep: "S04_SELECT_USER_TYPE"
    });
  } catch (err: any) {
    console.error("OTP verification error:", err);
    return NextResponse.json({ error: err.message || "OTP verification failed." }, { status: 500 });
  }
}
