import { NextResponse } from 'next/server';
import { buildWorkspaceMemberships, extractVerifiedSession, MASTER_ADMIN_EMAILS } from '@/lib/auth-server';

export const revalidate = 0;

export async function GET(request: Request) {
  try {
    const session = extractVerifiedSession(request);
    if (!session.authenticated || !session.signed || !session.email) {
      return NextResponse.json(
        { error: 'Unauthorized: Valid session required.' },
        { status: 401 }
      );
    }

    const email = session.email.toLowerCase().trim();
    const isSuperAdmin = Boolean(session.isSuperAdmin && MASTER_ADMIN_EMAILS.has(email));
    const built = await buildWorkspaceMemberships({
      email,
      userId: `usr_${email}`,
      userRole: session.roleKey || 'owner',
      isSuperAdmin,
    });

    return NextResponse.json({
      success: true,
      user_id: `usr_${email}`,
      name: email.split('@')[0] || 'Member',
      identifier: email,
      preferred_context: built.memberships[0]?.id || null,
      memberships: built.memberships,
    });
  } catch (error) {
    console.error('Error in /api/me/contexts:', error);
    return NextResponse.json(
      { error: 'Unable to retrieve workspace contexts.' },
      { status: 500 }
    );
  }
}
