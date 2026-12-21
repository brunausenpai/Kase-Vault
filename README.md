<div align="center">

<img src="public/logo.jpg" alt="Kase Logo" width="112" style="border-radius: 24px;" />

# Kase — Acervo de Mídia Física

**Catalogador visual e organizador de jogos e consoles em mídia física com contas por usuário, scanner gratuito no navegador, PWA instalável, vitrine estilo iiSU e busca vetorial no Supabase.**

![Next.js 16.5](https://img.shields.io/badge/Next.js-16.5-000000?style=flat-square&logo=next.js)
![React 19](https://img.shields.io/badge/React-19-087ea4?style=flat-square&logo=react)
![Supabase pgvector](https://img.shields.io/badge/Supabase-pgvector%20%2B%20pg__trgm-3ecf8e?style=flat-square&logo=supabase)
![PWA Ready](https://img.shields.io/badge/PWA-Instal%C3%A1vel-6366f1?style=flat-square)
![Custo de API Zero](https://img.shields.io/badge/Scanner-Custo%20Zero%20de%20API-10b981?style=flat-square)
![License MIT](https://img.shields.io/badge/Licen%C3%A7a-MIT-blue?style=flat-square)

<br />

<img src="docs/media/kase-demo.gif" alt="Demonstração do Kase em uso" width="840" />

[Assista ao vídeo em HD (`docs/media/kase-demo.mp4`)](docs/media/kase-demo.mp4) • [Arquitetura Técnica (`docs/ARCHITECTURE.md`)](docs/ARCHITECTURE.md)

</div>

---

## Visão Geral

O **Kase** foi construído para colecionadores que querem catalogar caixas, edições especiais e lombadas de jogos em **mídia física** sem depender de assinaturas pagas ou chaves de API comerciais.

Todo o pipeline de visão computacional roda **localmente no navegador do usuário** (WebAssembly + Canvas + WebGPU opcional), enquanto o **PostgreSQL no Supabase** resolve em milissegundos correspondências exatas e aproximadas entre **53.081 jogos**, **72.044 edições/variações** (*Black Label*, *Greatest Hits*, *Favoritos*, *Platinum*, *Essentials*, *Player's Choice*, *The Best*, etc.) e **38.645 assinaturas visuais de capas** indexadas com `pgvector`.

---

## Principais Recursos

- **Acesso Público Imediato + Contas por Usuário (Supabase Auth + RLS):**
  - Qualquer visitante pode testar o scanner e explorar toda a database de edições sem tela bloqueadora na entrada.
  - Em 1 clique (**Entrar / Criar conta grátis**), cada colecionador cria seu acervo pessoal, lista de desejos e roleta isolados por Row-Level Security (`auth.uid() = user_id`) no PostgreSQL.
- **Scanner de Mídia Física (4 Motores Gratuitos no Navegador):**
  - **Modo `1 Item / Lombada`:** identifica capa frontal, código de barras EAN/UPC ou lombada única horizontal/vertical.
  - **Modo `Vários / Estante`:** analisa várias capas lado a lado ou pilhas de lombadas em uma mesma foto, aplicando recorte de faixas, auto-trim de margens e consenso automático da plataforma dominante da estante.
- **Cadastro Manual Inteligente com Autocomplete:** ao digitar o título ou serial (ex.: `BCUS98111`, `SLUS20062`), o Kase sugere edições da base oficial com preenchimento automático de plataforma, região, variação, ano, publicadora e capa.
- **Vitrine por Console (estilo iiSU):** carrossel horizontal de capas no formato natural de cada console (vertical para PlayStation/Xbox/Wii/Switch/DS e horizontal para SNES/N64), logos dedicados por plataforma e filtros entre itens **Abertos** e **Lacrados**.
- **Roleta *"O que devo jogar hoje?"*:** sorteia aleatoriamente apenas entre os jogos **abertos** já salvos na sua coleção, mantendo seus exemplares **lacrados** fora do sorteio.
- **Database Global + Lista de Desejos:** pesquise dezenas de milhares de edições multiplataforma, filtre por console/região/edição e favorite jogos para acompanhar na aba **Desejos**, com ação rápida *"Consegui! Mover p/ Biblioteca"*.
- **PWA Instalável:** pronto para instalar direto no Android, iOS ou Desktop via navegador (`manifest.webmanifest` + Service Worker + atalhos rápidos para *Escanear Foto* e *Biblioteca*), sem taxas ou revisão de lojas de aplicativos.

---

## Galeria de Telas

| Início & Roleta | Scanner em Lote (Lombadas Reais PS3) |
| :---: | :---: |
| <img src="docs/media/screenshots/01-home.png" alt="Tela Inicial do Kase" width="460" /> | <img src="docs/media/screenshots/02-scanner-shelf.png" alt="Scanner identificando lombadas PS3 reais" width="460" /> |
| **Sorteio *"O que devo jogar hoje?"*** | **Biblioteca — Seleção de Plataformas** |
| <img src="docs/media/screenshots/03-roulette.png" alt="Sorteio de jogo aberto" width="460" /> | <img src="docs/media/screenshots/04-platforms.png" alt="Vitrine de consoles estilo iiSU" width="460" /> |
| **Vitrine Horizontal por Console** | **Database Global (72 mil+ variações)** |
| <img src="docs/media/screenshots/05-library-showcase.png" alt="Carrossel de capas no PS3" width="460" /> | <img src="docs/media/screenshots/06-database.png" alt="Database filtrada por God of War" width="460" /> |

| Lista de Desejos |
| :---: |
| <img src="docs/media/screenshots/07-wishlist.png" alt="Lista de desejos" width="460" /> |

---

## Como o Scanner Funciona (Zero Custo de IA)

```mermaid
flowchart LR
    A["Foto da Capa, Código de Barras ou Estante"] --> B["Navegador (Client-Side)"]
    B --> B1["1. BarcodeDetector / zxing-wasm (EAN/UPC)"]
    B --> B2["2. tesseract.js Multi-Ângulo (0°, -90°, +90°) + Faixas"]
    B --> B3["3. CLIP ViT-B/32 (bit 512) + Auto-Trim"]
    B --> B4["4. SmolVLM-256M WebGPU (Opcional se baixa confiança)"]
    B1 & B2 & B3 & B4 --> C["API /api/scan/match ou /match-batch"]
    C --> D["Supabase PostgreSQL"]
    D --> D1["pgvector HNSW bit_hamming_ops"]
    D --> D2["pg_trgm + Seriais Normalizados"]
    D --> D3["UPCitemdb (EAN/UPC externo) + Wikidata CC0"]
```

Além disso, sempre que você valida e salva um item escaneado por **código de barras**, o backend grava o EAN/UPC na tabela `game_editions` para que scans futuros desse mesmo código sejam instantâneos para toda a base.

---

## Plataformas Contempladas no Catálogo

PlayStation (`PS1`, `PS2`, `PS3`, `PS4`, `PS5`, `PSP`, `PS Vita`), Xbox (`Xbox`, `Xbox 360`, `Xbox One`), Nintendo (`NES`, `SNES`, `N64`, `GameCube`, `Nintendo Wii`, `Wii U`, `Nintendo Switch`, `Nintendo DS`, `Nintendo 3DS`) e Sega (`Mega Drive`).

---

## Instalação Local

### Pré-requisitos
- **Node.js 20+** e `npm`
- Um projeto gratuito no **[Supabase](https://supabase.com/)** *(opcional: se deixar as variáveis do Supabase vazias, o app faz fallback local automático em JSON)*

### 1. Clonar e instalar dependências

```bash
git clone https://github.com/SEU-USUARIO/kase-game-vault.git
cd kase-game-vault
npm install
```

### 2. Configurar banco no Supabase

1. No SQL Editor do seu projeto Supabase, execute o conteúdo completo de [`supabase/schema.sql`](supabase/schema.sql) para criar tabelas, extensões (`pg_trgm` e `vector`), índices HNSW/GIN e RPCs de busca.
2. Copie `.env.example` para `.env.local` e preencha suas credenciais server-side do Supabase:

```bash
cp .env.example .env.local
```

```env
NEXT_PUBLIC_SUPABASE_URL=https://seu-projeto.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...

SUPABASE_URL=https://seu-projeto.supabase.co
SUPABASE_SECRET_KEY=sb_secret_...
```

> **Segurança:** `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` é segura no cliente porque todas as tabelas pessoais (`collection_items` e `wishlist_items`) usam RLS por `(select auth.uid()) = user_id`. Já `SUPABASE_SECRET_KEY` fica apenas no servidor para enriquecimento compartilhado do catálogo.

### 3. Popular catálogo e vetores visuais *(opcional / scripts em `scripts/`)*

O diretório [`scripts/`](scripts) reúne os scripts Python de carga inicial e geração de assinaturas CLIP (`bit(512)`) usadas no matching visual de capas:
- `scripts/seed_ps3_database.py` e `scripts/seed_all_platforms.py`: carga multiplataforma de edições, regiões e seriais.
- `scripts/backfill_covers.py` e `scripts/backfill_modern_covers.py`: preenchimento e validação de URLs de capas.
- `scripts/index_cover_vectors.py`: extração de embeddings `Xenova/clip-vit-base-patch32` em lote (compatível com ONNX Runtime DirectML/CUDA/CPU) e gravação na tabela `cover_signatures`.

### 4. Rodar em desenvolvimento ou produção

```bash
# Ambiente de desenvolvimento
npm run dev

# Validação de tipos, lint e build de produção
npx tsc --noEmit
npm run lint
npm run build
npm run start
```

Acesse **[http://localhost:3000](http://localhost:3000)**.

---

## Deploy Gratuito como Site / PWA (Vercel + Supabase)

1. Suba o repositório para o GitHub.
2. Importe o projeto na **[Vercel](https://vercel.com/)** (preset **Next.js** automático).
3. Cadastre nas *Environment Variables* da Vercel as 4 variáveis:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - `SUPABASE_URL`
   - `SUPABASE_SECRET_KEY`
4. No painel do **Supabase -> Authentication -> URL Configuration**, adicione o seu domínio da Vercel em **Site URL** e em **Redirect URLs** (`https://seu-app.vercel.app/auth/callback` e `https://seu-app.vercel.app/auth/confirm`).
   - *Dica para escala no Free Tier:* caso queira entrada instantânea sem depender do limite horário do SMTP gratuito padrão do Supabase, desative **Confirm email** em *Authentication -> Sign In / Providers -> Email* ou conecte um SMTP próprio (ex.: Resend/Brevo).
5. Com o site no ar em **HTTPS**, a instalação do **PWA** (*Adicionar à tela inicial* / *Instalar Kase*) e o acesso à câmera funcionam direto no Android, iOS e Desktop.

---

## Estrutura do Projeto

```text
game-vault/
├── docs/
│   ├── ARCHITECTURE.md          # Detalhes de schema SQL, APIs e PWA
│   └── media/
│       ├── kase-demo.gif        # Preview animado para o README
│       ├── kase-demo.mp4        # Vídeo de demonstração 1280x720 H.264
│       └── screenshots/         # Capturas reais da interface
├── public/
│   ├── icons/                   # Ícones PNG 192x192, 512x512 e maskable
│   ├── logos/                   # Logotipos oficiais dos consoles
│   ├── wasm/                    # zxing_reader.wasm local para códigos de barras
│   ├── apple-touch-icon.png
│   ├── logo.jpg
│   └── sw.js                    # Service Worker leve para shell do PWA
├── scripts/                     # Scripts Python de seed e indexação CLIP pgvector
├── src/
│   ├── app/
│   │   ├── api/                 # Rotas protegidas por usuário (/collection, /wishlist) e públicas (/editions, /scan)
│   │   ├── auth/                # Callbacks SSR (/auth/callback, /auth/confirm, /auth/signout)
│   │   ├── layout.tsx           # Metadados PWA, viewport e registro do Service Worker
│   │   ├── manifest.ts          # Manifesto /manifest.webmanifest com atalhos
│   │   └── page.tsx
│   ├── components/
│   │   ├── AuthModal.tsx        # Modal de Entrar / Criar Conta Grátis / Recuperar Senha
│   │   ├── GameVaultApp.tsx     # Interface principal estilo iiSU / Liquid Glass
│   │   ├── ConsoleIcon.tsx      # Ícones de plataforma 1:1
│   │   └── PwaRegister.tsx      # Registro client-side de /sw.js
│   └── lib/
│       ├── supabase/            # config.ts, client.ts, server.ts e proxy.ts (@supabase/ssr)
│       ├── clientScanner.ts     # Motores client-side (Barcode, OCR, CLIP, SmolVLM)
│       ├── scanParsers.ts       # Parsers de serial, plataforma e score semântico
│       ├── db.ts                # Queries multi-usuário com RLS + catálogo público
│       └── wikidata.ts          # Enriquecimento gratuito de metadados (CC0)
└── supabase/
    └── schema.sql               # DDL completo (tabelas, índices, RLS multi-usuário e RPCs)
```

---

## Licença

Distribuído sob a licença **MIT**. Veja [`LICENSE`](LICENSE) para mais detalhes.
