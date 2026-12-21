import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getSupabasePublicConfig } from "./config";

export async function createServerSupabaseClient(): Promise<SupabaseClient | null> {
  const cfg = getSupabasePublicConfig();
  if (!cfg) return null;

  const cookieStore = await cookies();

  return createServerClient(cfg.url, cfg.publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Chamado a partir de Server Component sem suporte a escrita direta de cookie;
          // a atualização do token é garantida pelo src/proxy.ts.
        }
      },
    },
  });
}

export interface AuthUserSummary {
  id: string;
  email: string;
  displayName: string;
}

export function toAuthUserSummary(user: User | null): AuthUserSummary | null {
  if (!user) return null;
  const metaName =
    typeof user.user_metadata?.display_name === "string"
      ? user.user_metadata.display_name.trim()
      : typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name.trim()
      : "";
  const email = user.email ?? "";
  return {
    id: user.id,
    email,
    displayName: metaName || email.split("@")[0] || "Colecionador",
  };
}

export async function getAuthenticatedUser(): Promise<{
  supabase: SupabaseClient | null;
  user: User | null;
}> {
  const supabase = await createServerSupabaseClient();
  if (!supabase) {
    return { supabase: null, user: null };
  }

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { supabase, user: null };
  }

  return { supabase, user };
}
