import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-anon-key';

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    // Never persist Supabase auth tokens in long-lived localStorage (RR-23)
    storage: typeof window !== 'undefined' ? window.sessionStorage : undefined,
    persistSession: true,
    detectSessionInUrl: true,
  },
});

/**
 * Creates a stateless, non-persisting Supabase auth client for server-side API routes
 * so concurrent sign-ins/OTP verifications never share or mutate singleton session state.
 */
export function createEphemeralSupabaseClient() {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}

const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
export const supabaseAdmin = supabaseServiceKey
  ? createClient(supabaseUrl, supabaseServiceKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    })
  : null;

