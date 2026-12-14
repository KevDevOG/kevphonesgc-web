import 'server-only'

import { createClient } from '@supabase/supabase-js'

export function createSupabaseAdminClient(options?: { fetch?: typeof fetch }) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error('Supabase URL or Service Role Key is missing')
  }

  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    ...(options?.fetch ? { global: { fetch: options.fetch } } : {}),
  })
}
