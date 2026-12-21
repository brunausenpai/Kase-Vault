"use client";

import React, { useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Sparkles,
  User,
  X,
} from "lucide-react";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

type AuthMode = "login" | "signup" | "forgot";

interface AuthModalProps {
  open: boolean;
  initialMode?: AuthMode;
  reasonMessage?: string | null;
  onClose: () => void;
  onSuccess: () => void | Promise<void>;
}

function translateAuthError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return "E-mail ou senha incorretos. Confira seus dados e tente novamente.";
  }
  if (lower.includes("email not confirmed")) {
    return "Seu e-mail ainda não foi confirmado. Verifique sua caixa de entrada ou spam.";
  }
  if (lower.includes("user already registered")) {
    return "Este e-mail já possui conta. Tente entrar na aba Entrar.";
  }
  if (lower.includes("password should be at least")) {
    return "A senha precisa ter pelo menos 6 caracteres.";
  }
  if (lower.includes("rate limit")) {
    return "Muitas tentativas em sequência. Aguarde um instante e tente de novo.";
  }
  return message;
}

export function AuthModal({
  open,
  initialMode = "login",
  reasonMessage,
  onClose,
  onSuccess,
}: AuthModalProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    const supabase = createBrowserSupabaseClient();
    if (!supabase) {
      setError("Autenticação não configurada neste ambiente.");
      return;
    }

    const cleanEmail = email.trim();
    if (!cleanEmail) {
      setError("Digite seu e-mail.");
      return;
    }

    setLoading(true);
    try {
      if (mode === "forgot") {
        const redirectTo = `${window.location.origin}/auth/callback`;
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(
          cleanEmail,
          { redirectTo }
        );
        if (resetErr) {
          setError(translateAuthError(resetErr.message));
          return;
        }
        setInfoMsg(
          "Enviamos um link de recuperação para o seu e-mail. Confira a caixa de entrada."
        );
        return;
      }

      if (password.length < 6) {
        setError("A senha precisa ter pelo menos 6 caracteres.");
        return;
      }

      if (mode === "signup") {
        const redirectTo = `${window.location.origin}/auth/callback`;
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            emailRedirectTo: redirectTo,
            data: {
              display_name:
                displayName.trim() || cleanEmail.split("@")[0] || "Colecionador",
            },
          },
        });
        if (signUpErr) {
          setError(translateAuthError(signUpErr.message));
          return;
        }
        if (data.session) {
          await onSuccess();
          onClose();
          return;
        }
        setInfoMsg(
          "Conta criada! Enviamos um link de confirmação para o seu e-mail para ativar o acesso."
        );
        return;
      }

      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (signInErr) {
        setError(translateAuthError(signInErr.message));
        return;
      }

      await onSuccess();
      onClose();
    } catch {
      setError("Não foi possível concluir agora. Tente novamente.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-label="Entrar ou criar conta no Kase"
    >
      <div className="w-full max-w-md rounded-3xl iisu-glass-modal p-6 sm:p-7 relative shadow-2xl border border-white/15">
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar janela de conta"
          className="absolute right-4 top-4 h-9 w-9 rounded-full bg-white/5 hover:bg-white/10 border border-[var(--iisu-border)] flex items-center justify-center text-[var(--iisu-muted)] hover:text-[var(--iisu-ink)] transition"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="h-11 w-11 rounded-2xl overflow-hidden border border-white/20 shrink-0 shadow-lg">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.jpg"
              alt="Kase"
              className="h-full w-full object-cover"
            />
          </div>
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#a5b4fc]">
              <Sparkles className="h-3 w-3" />
              Sua Estante na Nuvem
            </div>
            <h2 className="text-xl font-extrabold tracking-tight">
              {mode === "login"
                ? "Entrar no Kase"
                : mode === "signup"
                ? "Criar conta grátis"
                : "Recuperar senha"}
            </h2>
          </div>
        </div>

        {reasonMessage && (
          <div className="mb-4 rounded-2xl bg-[#6366f1]/15 border border-[#6366f1]/35 px-3.5 py-2.5 text-xs sm:text-sm text-[var(--iisu-ink)] font-medium">
            {reasonMessage}
          </div>
        )}

        {mode !== "forgot" && (
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-black/25 border border-[var(--iisu-border)] mb-5">
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
                setInfoMsg(null);
              }}
              className={`py-2 rounded-xl text-sm font-bold transition ${
                mode === "login"
                  ? "bg-gradient-to-r from-[#6366f1] to-[#ec4899] text-white shadow"
                  : "text-[var(--iisu-muted)] hover:text-[var(--iisu-ink)]"
              }`}
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setError(null);
                setInfoMsg(null);
              }}
              className={`py-2 rounded-xl text-sm font-bold transition ${
                mode === "signup"
                  ? "bg-gradient-to-r from-[#6366f1] to-[#ec4899] text-white shadow"
                  : "text-[var(--iisu-muted)] hover:text-[var(--iisu-ink)]"
              }`}
            >
              Criar conta grátis
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {mode === "signup" && (
            <label className="block">
              <span className="text-xs font-bold text-[var(--iisu-muted)] mb-1.5 block">
                Nome ou apelido (como quer ser chamado)
              </span>
              <div className="relative">
                <User className="h-4 w-4 text-[var(--iisu-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ex: Bruno Colecionador"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] focus:border-[#8b5cf6] outline-none text-sm font-medium"
                />
              </div>
            </label>
          )}

          <label className="block">
            <span className="text-xs font-bold text-[var(--iisu-muted)] mb-1.5 block">
              E-mail
            </span>
            <div className="relative">
              <Mail className="h-4 w-4 text-[var(--iisu-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="voce@exemplo.com"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] focus:border-[#8b5cf6] outline-none text-sm font-medium"
              />
            </div>
          </label>

          {mode !== "forgot" && (
            <label className="block">
              <span className="text-xs font-bold text-[var(--iisu-muted)] mb-1.5 block">
                Senha
              </span>
              <div className="relative">
                <Lock className="h-4 w-4 text-[var(--iisu-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={6}
                  autoComplete={
                    mode === "signup" ? "new-password" : "current-password"
                  }
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo 6 caracteres"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] focus:border-[#8b5cf6] outline-none text-sm font-medium"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--iisu-muted)] hover:text-[var(--iisu-ink)]"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </label>
          )}

          {error && (
            <div className="rounded-xl bg-red-500/15 border border-red-400/40 px-3 py-2 text-xs font-semibold text-red-200">
              {error}
            </div>
          )}

          {infoMsg && (
            <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/40 px-3 py-2.5 text-xs font-semibold text-emerald-200 flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#6366f1] via-[#8b5cf6] to-[#ec4899] text-white font-extrabold text-sm shadow-lg hover:brightness-110 transition disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            {mode === "login"
              ? "Entrar na minha estante"
              : mode === "signup"
              ? "Criar conta e começar grátis"
              : "Enviar link de recuperação"}
          </button>
        </form>

        <div className="mt-4 flex items-center justify-between text-xs text-[var(--iisu-muted)]">
          {mode === "login" ? (
            <button
              type="button"
              onClick={() => {
                setMode("forgot");
                setError(null);
                setInfoMsg(null);
              }}
              className="hover:text-[var(--iisu-ink)] underline underline-offset-2"
            >
              Esqueci minha senha
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
                setInfoMsg(null);
              }}
              className="hover:text-[var(--iisu-ink)] underline underline-offset-2"
            >
              Voltar para Entrar
            </button>
          )}
          <span>Seus jogos ficam salvos só na sua conta</span>
        </div>
      </div>
    </div>
  );
}
