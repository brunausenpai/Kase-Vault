import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Kase — Acervo de Mídia Física",
    short_name: "Kase",
    description:
      "Catalogador visual de jogos e consoles em mídia física com scanner gratuito no navegador, vitrine por plataforma e sorteio do que jogar.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#0b0f19",
    theme_color: "#0b0f19",
    lang: "pt-BR",
    categories: ["entertainment", "games", "utilities"],
    icons: [
      {
        src: "/icons/icon-192x192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icons/icon-512x512.png",
        sizes: "512x512",
        type: "image/png",
      },
      {
        src: "/icons/icon-maskable-512x512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      {
        name: "Escanear Foto",
        short_name: "Escanear",
        description: "Abrir o scanner para catalogar jogos e consoles",
        url: "/?action=scan",
        icons: [
          {
            src: "/icons/icon-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
        ],
      },
      {
        name: "Biblioteca",
        short_name: "Biblioteca",
        description: "Ver vitrine por console e acervo físico",
        url: "/?view=library",
        icons: [
          {
            src: "/icons/icon-192x192.png",
            sizes: "192x192",
            type: "image/png",
          },
        ],
      },
    ],
  };
}
