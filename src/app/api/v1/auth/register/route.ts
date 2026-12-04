import { NextResponse } from "next/server";
import { db } from "@/db";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";
import { generateAndStoreOtp } from "@/lib/otp-store";
import { sendOtpEmail } from "@/lib/email-service";
import { supabaseAdmin } from "@/lib/supabase";
import { validateCsrf } from "@/lib/csrf";
import { checkRateLimit } from "@/lib/rate-limiter";
import { validatePasswordStrength } from "@/lib/password-utils";
import { findSupabaseAuthUserByEmail } from "@/lib/auth-server";

export async function POST(req: Request) {
  try {
    const csrf = validateCsrf(req);
    if (!csrf.valid) {
      return NextResponse.json({ error: csrf.error || "CSRF validation failed." }, { status: 403 });
    }

    const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "127.0.0.1";
    const rl = checkRateLimit(`v1_register_ip_${ip}`, 15, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: `Too many registration attempts. Please wait ${rl.retryAfterSeconds} seconds.` },
        { status: 429 }
      );
    }

    const body = await req.json();
    const { fullName, email, mobileNumber, password, mobileCountryCode = "+91", role } = body;
    const targetRole =
      role === "pm" || role === "property_manager"
        ? "property_manager"
        : role === "tenant" || role === "tenant_admin"
        ? "tenant_admin"
        : role === "broker"
        ? "broker"
        : role === "vendor" || role === "vendor_admin"
        ? "vendor_admin"
        : "owner";

    if (!fullName || !email || !mobileNumber || !password) {
      return NextResponse.json(
        { error: "Full Name, Work Email, Mobile Number, and Password are mandatory." },
        { status: 400 }
      );
    }

    const strength = validatePasswordStrength(String(password));
    if (!strength.valid) {
      return NextResponse.json({ error: strength.message }, { status: 400 });
    }

    const cleanEmail = email.trim().toLowerCase();
    let cleanMobile = mobileNumber.replace(/\D/g, "");

    // Strip country code 91 if present (e.g. +91 9825358618 -> 919825358618 -> 9825358618)
    if (cleanMobile.startsWith("91") && cleanMobile.length === 12) {
      cleanMobile = cleanMobile.slice(2);
    } else if (cleanMobile.startsWith("0") && cleanMobile.length === 11) {
      cleanMobile = cleanMobile.slice(1);
    }

    if (cleanMobile.length !== 10) {
      return NextResponse.json(
        { error: "Please enter a valid 10-digit Indian mobile number." },
        { status: 400 }
      );
    }

    // Check if user already exists in Postgres or Supabase Auth
    let supaUserId: string | null = null;
    if (supabaseAdmin) {
      try {
        const existingAuth = await findSupabaseAuthUserByEmail(cleanEmail);
        if (existingAuth) {
          const isConfirmed = existingAuth.email_confirmed_at || existingAuth.confirmed_at || existingAuth.user_metadata?.email_verified;
          if (isConfirmed) {
            return NextResponse.json(
              { error: "An account with this email already exists. Please Sign In." },
              { status: 409 }
            );
          }
          supaUserId = existingAuth.id;
          await supabaseAdmin.auth.admin.updateUserById(existingAuth.id, {
            password: password,
            user_metadata: {
              full_name: fullName.trim(),
              mobile: `${mobileCountryCode}${cleanMobile}`,
              role: targetRole,
              email_verified: false
            }
          });
        } else {
          // Strict Mobile Uniqueness across existing auth accounts
          const { data: usersData } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 });
          const existingMobile = usersData?.users?.find((u) => {
            const userMobile = (u.user_metadata?.mobile || "").replace(/\D/g, "");
            return userMobile.length >= 10 && userMobile.endsWith(cleanMobile) && u.email?.toLowerCase() !== cleanEmail;
          });
          if (existingMobile) {
            return NextResponse.json(
              { error: "Mobile number +91 " + cleanMobile + " is already registered to another account (" + existingMobile.email + "). Please sign in or use a different phone number." },
              { status: 409 }
            );
          }

          // Create user in Supabase Auth immediately with their password
          const { data: newAuthUser, error: authErr } = await supabaseAdmin.auth.admin.createUser({
            email: cleanEmail,
            password: password,
            email_confirm: false,
            user_metadata: {
              full_name: fullName.trim(),
              mobile: `${mobileCountryCode}${cleanMobile}`,
              role: targetRole
            }
          });

          if (authErr) {
            console.warn("[REGISTER] Supabase Auth createUser notice:", authErr.message);
          } else if (newAuthUser?.user) {
            supaUserId = newAuthUser.user.id;
          }
        }
      } catch (authEx) {
        console.warn("[REGISTER] Supabase Auth error:", authEx);
      }
    }

    // Check if user already exists in Postgres
    try {
      const existingUser = await db.select().from(users).where(eq(users.email, cleanEmail)).limit(1);
      if (existingUser.length > 0) {
        return NextResponse.json(
          { error: "An account with this email already exists. Please Sign In." },
          { status: 409 }
        );
      }
    } catch (e) {
      console.warn("DB user check notice:", e);
    }

    // Generate real 6-digit cryptographic verification code
    const { code, error: otpError } = generateAndStoreOtp(cleanEmail, 'v1_visitor');
    if (otpError) {
      return NextResponse.json({ error: otpError }, { status: 429 });
    }

    // Dispatch OTP email via SMTP
    let emailSent = false;
    try {
      const mailRes = await sendOtpEmail({
        to: cleanEmail,
        otp: code,
        name: fullName.trim(),
        purpose: "registration",
      });
      emailSent = mailRes.success;
    } catch (mailErr) {
      console.warn("[REGISTER] Mail service warning:", mailErr);
    }

    const userId = `usr_${Date.now()}`;

    return NextResponse.json({
      success: true,
      message: "Verification code sent to your email.",
      userId: userId,
      user: {
        id: userId,
        fullName: fullName.trim(),
        email: cleanEmail,
        mobileNumber: `${mobileCountryCode}${cleanMobile}`,
        emailVerified: false,
        mobileVerified: false,
        status: "PENDING_VERIFICATION",
      },
    });
  } catch (err: any) {
    console.error("Registration error:", err);
    return NextResponse.json({ error: err.message || "Registration failed." }, { status: 500 });
  }
}
