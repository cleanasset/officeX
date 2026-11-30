/**
 * Authentication and Redirection Security Utilities for OfficeX
 * Implements developer specifications from OfficeX_SignIn_Experience_Review.docx
 * and OFFICEX_Registration_Onboarding_Specification_Scalezix_v1.0.docx
 */

// Allowed internal paths that can be redirected to after sign-in (Anti-Open-Redirect)
export const ALLOWED_REDIRECT_PREFIXES = [
  '/',
  '/dashboard',
  '/portal',
  '/properties',
  '/property',
  '/tenant',
  '/leasing',
  '/ops',
  '/operations',
  '/vendor',
  '/admin',
  '/operate',
  '/reporting',
  '/reports',
  '/discover',
  '/app',
  '/marketplace',
  '/fm-marketplace',
  '/public/search'
];

/**
 * Validates and sanitizes a redirect URL to prevent Open Redirect vulnerabilities.
 * Enforces strict relative-path matching against allowed prefixes.
 */
export function validateRedirect(
  redirectUrl: string | null | undefined,
  defaultFallback: string = '/properties'
): string {
  if (!redirectUrl || typeof redirectUrl !== 'string') {
    return defaultFallback;
  }

  const trimmed = redirectUrl.trim();

  // Must start with a single "/" and must NOT start with "//" (protocol-relative) or "/\"
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return defaultFallback;
  }

  // Reject any embedded protocol schemes (e.g. javascript:, http:, https:, data:)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.includes(':') || trimmed.includes('\\')) {
    return defaultFallback;
  }

  // Parse path without query strings or hashes for prefix checking
  const pathOnly = trimmed.split('?')[0].split('#')[0];

  // Root homepage is valid and explicitly permitted
  if (pathOnly === '/' || pathOnly === '') {
    return trimmed;
  }

  const isAllowed = ALLOWED_REDIRECT_PREFIXES.some(
    (prefix) => prefix !== '/' && (pathOnly === prefix || pathOnly.startsWith(`${prefix}/`))
  );

  if (!isAllowed) {
    return defaultFallback;
  }

  return trimmed;
}

export type IdentifierType = 'email' | 'phone' | 'invalid';

/**
 * Detects whether the user entered a corporate email or a mobile number.
 */
export function detectIdentifierType(identifier: string): IdentifierType {
  const clean = identifier.trim();
  if (!clean) return 'invalid';

  // Check email format
  if (clean.includes('@')) {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return emailRegex.test(clean) ? 'email' : 'invalid';
  }

  // Check phone number: 10 digits (India 6-9 prefix), +91, or international E.164
  const digitsOnly = clean.replace(/[\s\-()+]/g, '');

  // Indian 10-digit format starting with 6-9
  if (/^[6-9]\d{9}$/.test(digitsOnly)) {
    return 'phone';
  }

  // 12-digit format with 91 prefix
  if (/^91[6-9]\d{9}$/.test(digitsOnly)) {
    return 'phone';
  }

  // General E.164 format: 8 to 15 digits
  if (/^\d{8,15}$/.test(digitsOnly)) {
    return 'phone';
  }

  return 'invalid';
}

/**
 * Normalizes email to lowercase or phone to canonical E.164 format.
 */
export function normalizeIdentifier(identifier: string): string {
  const clean = identifier.trim();
  const type = detectIdentifierType(clean);

  if (type === 'email') {
    return clean.toLowerCase();
  }

  if (type === 'phone') {
    const digitsOnly = clean.replace(/[\s\-()+]/g, '');
    if (/^[6-9]\d{9}$/.test(digitsOnly)) {
      return `+91${digitsOnly}`;
    }
    if (/^91[6-9]\d{9}$/.test(digitsOnly)) {
      return `+${digitsOnly}`;
    }
    return clean.startsWith('+') ? `+${digitsOnly}` : `+91${digitsOnly}`;
  }

  return clean;
}

/**
 * Masks identifier for privacy in OTP & verification screens (e.g. "r•••i@acme.com" or "+91 98••• ••210").
 */
export function maskIdentifier(identifier: string): string {
  const clean = identifier.trim();
  const type = detectIdentifierType(clean);

  if (type === 'email') {
    const [user, domain] = clean.split('@');
    if (!domain) return clean;
    if (user.length <= 2) {
      return `${user[0]}•••@${domain}`;
    }
    return `${user[0]}•••${user[user.length - 1]}@${domain}`;
  }

  if (type === 'phone') {
    const digitsOnly = clean.replace(/[\s\-()+]/g, '');
    if (digitsOnly.length >= 10) {
      const lastFour = digitsOnly.slice(-4);
      const prefix = digitsOnly.startsWith('91') ? '+91' : (clean.startsWith('+') ? clean.slice(0, 3) : '+91');
      const middle = digitsOnly.length === 10 ? digitsOnly.slice(0, 2) : digitsOnly.slice(2, 4);
      return `${prefix} ${middle}••• ••${lastFour.slice(-3)}`;
    }
  }

  return clean;
}

// Workspace Membership representation across multi-org architectures
export interface WorkspaceMembership {
  id: string;
  orgId: string;
  orgName: string;
  role: string;
  roleCode: 'OWNER' | 'PM' | 'LEASING' | 'FM' | 'VENDOR' | 'TENANT' | 'ADMIN' | 'AUDITOR' | 'MARKETPLACE' | 'FM_MARKETPLACE' | 'OPERATE';
  workspaceTitle: string;
  workspaceUrl: string;
  propertyScope: string;
  badge: string;
  badgeColor: string;
  isLastUsed?: boolean;
}

// Enterprise organizations configured with SSO (Configured via admin dashboard SAML/OIDC integrations)
export const ENTERPRISE_SSO_CONFIG: Record<string, { orgName: string; provider: string; ssoUrl: string }> = {};

// Mock User Directory has been completely decommissioned for production security
export interface MockUserRecord {
  id: string;
  identifier: string;
  name: string;
  requiresMfa: boolean;
  hasPassword: boolean;
  memberships: WorkspaceMembership[];
  preferredContextId?: string;
}

export const MOCK_USERS: Record<string, MockUserRecord> = {};

/**
 * Returns null — all mock user accounts have been completely removed.
 */
export function findMockUser(identifier: string): MockUserRecord | null {
  return null;
}

// Bilingual Localization Dictionary (English & Hindi)
export const AUTH_LOCALES = {
  en: {
    title: 'Sign in to OfficeX',
    subtitle: 'Your buildings, operations and services — in one place.',
    identifierLabel: 'Work or Personal Email',
    identifierPlaceholder: 'name@company.com or personal email',
    ssoEnabled: 'single sign-on enabled',
    continueBtn: 'Continue',
    checkingIdentifier: 'Checking email...',
    orDivider: 'or',
    continueWithMs: 'Continue with Microsoft',
    continueWithGoogle: 'Continue with Google',
    useCompanySso: 'Use company single sign-on (SSO)',
    cantSignIn: "Can't sign in?",
    newToOfficeX: 'New to OfficeX?',
    requestAccess: 'Register',
    privacy: 'Privacy',
    terms: 'Terms',
    security: 'Security',
    verifiedGateway: 'Verified Gateway',
    welcomeBack: 'Welcome back',
    changeIdentifier: 'Change',
    passwordLabel: 'Password',
    forgotPassword: 'Forgot password?',
    passwordPlaceholder: 'Enter your password',
    signInBtn: 'Sign in to OfficeX',
    verifying: 'Verifying...',
    sendCodeInstead: 'Email me a one-time sign-in code instead →',
    enterCode: 'Enter your code',
    codeSentOn: 'Verification code sent to',
    to: 'to',
    neverShareCode: 'OfficeX will never ask you to share this code.',
    resendIn: 'Resend code in',
    sendBySms: 'Resend code',
    sendByWhatsApp: 'Resend code',
    verifyAndSignIn: 'Verify and sign in',
    verifyingCode: 'Verifying code...',
    enterpriseSsoActive: 'Enterprise SSO Active',
    ssoDescription: 'Your organization enforces Single Sign-On (SAML / OIDC) for this domain.',
    continueWithOrgSso: 'Continue with Company SSO',
    confirmItsYou: "Confirm it's you",
    mfaDescription: 'Enter the 6-digit code from your authenticator app (TOTP).',
    trustThisDevice: 'Trust this device for 30 days (not on shared PCs)',
    confirmMfaBtn: 'Confirm & Sign In',
    whereToWork: 'Where would you like to work today?',
    switchAnytimeNotice: 'You can switch anytime from the top bar.',
    alwaysOpenWorkspace: 'Always open this workspace',
    openWorkspaceBtn: 'Open workspace',
    recoveryTitle: 'Account Recovery',
    recoverySubtitle: 'Enter your registered email address to receive a secure recovery code.',
    sendRecoveryCode: 'Send Recovery Code',
    newPasswordLabel: 'New Password',
    confirmPasswordLabel: 'Confirm New Password',
    resetPasswordBtn: 'Reset Password & Sign In',
    revokeOtherSessions: 'Sign out of all other devices',
    backToLogin: 'Back to Sign In'
  },
  hi: {
    title: 'OfficeX में साइन इन करें',
    subtitle: 'आपकी इमारतें, परिचालन और सेवाएँ — एक ही स्थान पर।',
    identifierLabel: 'कार्य या व्यक्तिगत ईमेल',
    identifierPlaceholder: 'name@company.com या व्यक्तिगत ईमेल',
    ssoEnabled: 'सिंगल साइन-ऑन उपलब्ध',
    continueBtn: 'आगे बढ़ें',
    checkingIdentifier: 'ईमेल जांच जारी है...',
    orDivider: 'या',
    continueWithMs: 'Microsoft के साथ साइन इन करें',
    continueWithGoogle: 'Google के साथ साइन इन करें',
    useCompanySso: 'कंपनी सिंगल साइन-ऑन (SSO) का उपयोग करें',
    cantSignIn: 'साइन इन करने में परेशानी?',
    newToOfficeX: 'OfficeX पर नए हैं?',
    requestAccess: 'पंजीकरण करें',
    privacy: 'गोपनीयता',
    terms: 'नियम',
    security: 'सुरक्षा',
    verifiedGateway: 'सत्यापित गेटवे',
    welcomeBack: 'वापसी पर स्वागत है',
    changeIdentifier: 'बदलें',
    passwordLabel: 'पासवर्ड',
    forgotPassword: 'पासवर्ड भूल गए?',
    passwordPlaceholder: 'अपना पासवर्ड दर्ज करें',
    signInBtn: 'OfficeX में साइन इन करें',
    verifying: 'सत्यापन जारी...',
    sendCodeInstead: 'ईमेल पर एक बार का साइन-इन कोड भेजें →',
    enterCode: 'अपना कोड दर्ज करें',
    codeSentOn: 'सत्यापन कोड भेजा गया',
    to: 'को',
    neverShareCode: 'OfficeX आपसे कभी यह कोड साझा करने के लिए नहीं कहेगा।',
    resendIn: 'पुनः भेजें',
    sendBySms: 'कोड पुनः भेजें',
    sendByWhatsApp: 'कोड पुनः भेजें',
    verifyAndSignIn: 'सत्यापित करें और साइन इन करें',
    verifyingCode: 'कोड सत्यापित हो रहा है...',
    enterpriseSsoActive: 'एंटरप्राइज SSO सक्रिय',
    ssoDescription: 'आपका संगठन इस डोमेन के लिए सिंगल साइन-ऑन अनिवार्य करता है।',
    continueWithOrgSso: 'कंपनी SSO के साथ आगे बढ़ें',
    confirmItsYou: 'पुष्टि करें कि यह आप हैं',
    mfaDescription: 'अपने प्रमाणक ऐप (TOTP) से 6-अंकीय कोड दर्ज करें।',
    trustThisDevice: 'इस डिवाइस पर 30 दिनों के लिए विश्वास करें',
    confirmMfaBtn: 'पुष्टि करें और साइन इन करें',
    whereToWork: 'आज आप कहाँ कार्य करना चाहेंगे?',
    switchAnytimeNotice: 'आप शीर्ष पट्टी से कभी भी बदल सकते हैं।',
    alwaysOpenWorkspace: 'हमेशा यह कार्यक्षेत्र खोलें',
    openWorkspaceBtn: 'कार्यक्षेत्र खोलें',
    recoveryTitle: 'खाता पुनर्प्राप्ति',
    recoverySubtitle: 'सुरक्षित कोड प्राप्त करने के लिए अपना पंजीकृत ईमेल दर्ज करें।',
    sendRecoveryCode: 'रिकवरी कोड भेजें',
    newPasswordLabel: 'नया पासवर्ड',
    confirmPasswordLabel: 'नए पासवर्ड की पुष्टि करें',
    resetPasswordBtn: 'पासवर्ड रीसेट करें और साइन इन करें',
    revokeOtherSessions: 'अन्य सभी डिवाइस से साइन आउट करें',
    backToLogin: 'साइन इन पर वापस जाएं'
  }
};

/**
 * Safely extracts and decodes user email from cookie string or parameter.
 * Handles URL decoding (%40 -> @) so that database lookups and ownership filters never fail.
 */
export function getCleanUserEmail(raw: string | null | undefined): string {
  if (!raw) return '';
  try {
    return decodeURIComponent(raw).toLowerCase().trim();
  } catch {
    return raw.toLowerCase().trim();
  }
}

