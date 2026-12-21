"use client";

import React from "react";

interface ConsoleIconProps {
  platform: string;
  className?: string;
}

/**
 * Renderiza o símbolo/emblema original 1:1 de cada console/plataforma em vetor SVG nítido.
 */
export function ConsoleIcon({
  platform,
  className = "h-16 w-16",
}: ConsoleIconProps) {
  const key = platform.trim().toLowerCase();

  // Toda a Biblioteca (ícone dedicado de estante de caixas/jogos, distinto dos consoles)
  if (key === "all" || key === "todos") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none">
        <rect x="11" y="13" width="11" height="38" rx="3" fill="#38BDF8" />
        <rect x="25" y="10" width="11" height="41" rx="3" fill="#6366F1" />
        <path
          d="M40 16l9.5-2.2c1.6-.4 3.2.6 3.6 2.2l6.6 29c.4 1.6-.6 3.2-2.2 3.6L48 50.8c-1.6.4-3.2-.6-3.6-2.2l-6.6-29c-.4-1.6.6-3.2 2.2-3.6z"
          fill="#22C55E"
        />
        <line x1="14" y1="20" x2="19" y2="20" stroke="#E0F2FE" strokeWidth="2" strokeLinecap="round" />
        <line x1="28" y1="17" x2="33" y2="17" stroke="#E0E7FF" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }

  // PlayStation 1 (Logo oficial extraído com fundo transparente)
  if (key === "ps1" || key === "playstation" || key === "playstation 1") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src="/logos/ps1.png"
        alt="PlayStation 1"
        className={`${className} object-contain`}
      />
    );
  }

  // PlayStation 2 (Logo oficial azul extraído)
  if (key === "ps2" || key === "playstation 2") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src="/logos/ps2.png"
        alt="PlayStation 2"
        className={`${className} object-contain`}
      />
    );
  }

  // PlayStation 3 (Logo oficial PS3 — preto no claro, branco no escuro)
  if (key === "ps3" || key === "playstation 3") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src="/logos/ps3.png"
        alt="PlayStation 3"
        className={`${className} object-contain kase-logo-mono`}
      />
    );
  }

  // PlayStation 4 (Logo oficial PS4)
  if (key === "ps4" || key === "playstation 4") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src="/logos/ps4.png"
        alt="PlayStation 4"
        className={`${className} object-contain kase-logo-mono`}
      />
    );
  }

  // PlayStation 5 (Logo oficial PS5)
  if (key === "ps5" || key === "playstation 5") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src="/logos/ps5.png"
        alt="PlayStation 5"
        className={`${className} object-contain kase-logo-mono`}
      />
    );
  }

  // PSP
  if (key === "psp") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src="/logos/ps-mark.png"
        alt="PSP"
        className={`${className} object-contain kase-logo-mono`}
      />
    );
  }

  // Xbox 360 (Esfera original com X verde e anel 360)
  if (key === "xbox 360" || key === "xbox" || key === "xbox one") {
    const is360 = key.includes("360");
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none">
        <defs>
          <radialGradient id="xboxOrb" cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="#F8FAFC" />
            <stop offset="65%" stopColor="#CBD5E1" />
            <stop offset="100%" stopColor="#94A3B8" />
          </radialGradient>
        </defs>
        {is360 && (
          <circle
            cx="32"
            cy="32"
            r="27"
            stroke="#84CC16"
            strokeWidth="2.5"
            strokeDasharray="118 28"
            strokeLinecap="round"
          />
        )}
        <circle cx="32" cy="32" r="21" fill="url(#xboxOrb)" />
        {/* X curvado original do Xbox */}
        <path
          d="M21.5 17.5C25.2 21 29.5 26 32 30.2c2.5-4.2 6.8-9.2 10.5-12.7 1.7 1.2 3.1 2.7 4.2 4.5-3.9 3.6-7.6 8.2-10.3 12.2 3 4.4 6.5 9.1 9.5 12.2-1.4 1.6-3.1 2.9-5 3.9-2.8-3.4-6-8-8.9-12-2.9 4-6.1 8.6-8.9 12-1.9-1-3.6-2.3-5-3.9 3-3.1 6.5-7.8 9.5-12.2-2.7-4-6.4-8.6-10.3-12.2 1.1-1.8 2.5-3.3 4.2-4.5z"
          fill="#16A34A"
        />
      </svg>
    );
  }

  // Nintendo Wii (Logo Wii original arredondado + barra azul)
  if (key === "nintendo wii" || key === "wii") {
    return (
      <svg viewBox="0 0 80 48" className={className} fill="none">
        <text
          x="40"
          y="31"
          textAnchor="middle"
          fill="#94A3B8"
          fontSize="26"
          fontWeight="800"
          letterSpacing="-0.5"
          fontFamily="system-ui, sans-serif"
        >
          Wii
        </text>
        <path
          d="M12 39c16 4 40 4 56 0"
          stroke="#0EA5E9"
          strokeWidth="3.5"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  // Wii U (Símbolo U azul arredondado original)
  if (key === "wii u") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none">
        <defs>
          <linearGradient id="wiiuGrad" x1="12" y1="12" x2="52" y2="52" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="100%" stopColor="#0284C7" />
          </linearGradient>
        </defs>
        <path
          d="M16 14h10v21c0 4 2.5 6.5 6 6.5s6-2.5 6-6.5V14h10v21.5C48 45.2 41 51 32 51s-16-5.8-16-15.5V14z"
          fill="url(#wiiuGrad)"
        />
      </svg>
    );
  }

  // GameCube (Cubo isométrico original formando "G")
  if (key === "gamecube") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none">
        {/* Face superior roxa */}
        <path d="M32 8L53 20v16l-7 4V24L32 16 18 24v16l14 8 7-4v8l-7 4-21-12V20L32 8z" fill="#6366F1" />
        {/* Cubo central */}
        <path d="M32 24l9 5.2v10.4L32 44.8l-9-5.2V29.2L32 24z" fill="#818CF8" />
        <path d="M46 31l7-4v15l-14 8v-8l7-4v-7z" fill="#4338CA" />
      </svg>
    );
  }

  // Nintendo Switch (Joy-Con par icônico 1:1)
  if (key === "nintendo switch" || key === "switch") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none">
        {/* Joy-Con esquerdo */}
        <path
          d="M19 10h10v44H19c-5 0-9-4-9-9V19c0-5 4-9 9-9z"
          stroke="#EF4444"
          strokeWidth="4"
          fill="#EF4444"
          fillOpacity="0.18"
        />
        <circle cx="20" cy="24" r="3.8" fill="#EF4444" />
        {/* Joy-Con direito */}
        <path
          d="M35 10h10c5 0 9 4 9 9v26c0 5-4 9-9 9H35V10z"
          fill="#0EA5E9"
        />
        <circle cx="44" cy="36" r="3.8" fill="#FFFFFF" />
      </svg>
    );
  }

  // Nintendo 64 (Cubo 3D "N" original 4 cores)
  if (key === "n64" || key === "nintendo 64") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none">
        {/* Colunas frontais verde e azul */}
        <path d="M12 16l8-4v36l-8 4V16z" fill="#22C55E" />
        <path d="M44 12l8 4v36l-8-4V12z" fill="#2563EB" />
        {/* Diagonal vermelha */}
        <path d="M20 12l16 20v16L20 28V12z" fill="#EF4444" />
        {/* Topo/conexão amarela */}
        <path d="M20 12l12-4 12 4-12 4-12-4z" fill="#FACC15" />
        <path d="M36 32l8-20v16l-8 20V32z" fill="#F59E0B" />
      </svg>
    );
  }

  // Super Nintendo (Losango original de 4 botões coloridos)
  if (key === "snes" || key === "super nintendo") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none">
        <rect x="8" y="18" width="48" height="28" rx="14" fill="#6D28D9" fillOpacity="0.22" stroke="#A78BFA" strokeWidth="2.5" />
        {/* Botões X Y A B coloridos */}
        <circle cx="32" cy="24" r="4.2" fill="#3B82F6" />
        <circle cx="24" cy="32" r="4.2" fill="#22C55E" />
        <circle cx="40" cy="32" r="4.2" fill="#EF4444" />
        <circle cx="32" cy="40" r="4.2" fill="#FACC15" />
      </svg>
    );
  }

  // NES (Controle retangular clássico D-pad + A/B)
  if (key === "nes") {
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none">
        <rect x="8" y="19" width="48" height="26" rx="4" fill="#334155" stroke="#94A3B8" strokeWidth="2" />
        <path d="M18 27v10M13 32h10" stroke="#F8FAFC" strokeWidth="3.5" strokeLinecap="square" />
        <circle cx="41" cy="34" r="3.5" fill="#EF4444" />
        <circle cx="49" cy="34" r="3.5" fill="#EF4444" />
      </svg>
    );
  }

  // Nintendo DS / 3DS (Silhueta dupla tela icônica)
  if (key.includes("ds")) {
    const is3ds = key.includes("3ds");
    const color = is3ds ? "#F43F5E" : "#94A3B8";
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none">
        <rect x="16" y="10" width="32" height="19" rx="3" stroke={color} strokeWidth="3" fill={color} fillOpacity="0.16" />
        <line x1="14" y1="32" x2="50" y2="32" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
        <rect x="19" y="35" width="26" height="19" rx="3" stroke={color} strokeWidth="3" fill={color} fillOpacity="0.16" />
      </svg>
    );
  }

  // Mega Drive (Emblema clássico 16-BIT)
  if (key.includes("mega drive")) {
    return (
      <svg viewBox="0 0 64 64" className={className} fill="none">
        <circle cx="32" cy="32" r="22" stroke="#EF4444" strokeWidth="3" fill="#1E293B" />
        <text
          x="32"
          y="36"
          textAnchor="middle"
          fill="#F8FAFC"
          fontSize="14"
          fontWeight="900"
          fontFamily="system-ui, sans-serif"
        >
          MD
        </text>
      </svg>
    );
  }

  // Fallback limpo
  return (
    <svg viewBox="0 0 64 64" className={className} fill="none">
      <rect x="12" y="16" width="40" height="32" rx="10" stroke="#8B5CF6" strokeWidth="3" fill="#8B5CF6" fillOpacity="0.18" />
      <circle cx="24" cy="32" r="4" fill="#38BDF8" />
      <circle cx="40" cy="32" r="4" fill="#EC4899" />
    </svg>
  );
}
