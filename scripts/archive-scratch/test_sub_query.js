const { createClient } = require('@supabase/supabase-js');
require('dotenv').config({ path: '.env.local' });

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

async function check() {
  const email = 'jiyapatel181224@gmail.com';
  const nowIso = new Date().toISOString();
  console.log('nowIso:', nowIso);
  const { data: dbSub, error: dbErr } = await supabase
    .from("user_subscriptions")
    .select("*")
    .eq("email", email)
    .eq("status", "active")
    .gt("ends_at", nowIso)
    .order("ends_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  console.log('dbSub result:', dbSub);
  console.log('dbErr:', dbErr);
}
check().catch(console.error);
