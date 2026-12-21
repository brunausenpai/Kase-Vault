# Arquitetura Técnica — Kase

Este documento resume os componentes internos do **Kase — Acervo de Mídia Física** para manutenção, self-hosting e extensão.

---

## 1. Banco de Dados PostgreSQL + Supabase (`supabase/schema.sql`)

### Extensões habilitadas
- **`pg_trgm`** (no schema `extensions`): índices GIN com `gin_trgm_ops` sobre `lower(title)` em `games_catalog` e `game_editions` para tolerar pequenos erros de digitação e ruídos de OCR.
- **`vector`** (`pgvector`, no schema `extensions`): coluna `embedding_bit bit(512)` em `cover_signatures` com índice HNSW `bit_hamming_ops` para busca visual por distância de Hamming em baixa memória.

### Tabelas principais
| Tabela | Finalidade |
| :--- | :--- |
| `games_catalog` | Títulos únicos por `(title, platform)` com `verified_scans`, gêneros e `wikidata_id` (leitura pública) |
| `game_editions` | Variações físicas (Black Label, Greatest Hits, Favoritos, Platinum, Essentials, Nintendo Selects, Blue Label, etc.), região, `serial_code` e `barcode` (leitura pública) |
| `cover_signatures` | Vetores binários de 512 bits gerados por `Xenova/clip-vit-base-patch32` ligados a `cover_url`, `catalog_id` e `edition_id` (leitura pública) |
| `collection_items` | Acervo pessoal físico isolado por `user_id` via RLS (`(select auth.uid()) = user_id`), com `edition`, `region`, `condition`, `has_box`, `has_manual`, `is_sealed`, `barcode`, `ai_confidence` |
| `wishlist_items` | Lista de desejos por `user_id` via RLS (`(select auth.uid()) = user_id`) com índice único composto por usuário |

### Funções RPC usadas pela API
- `match_game_edition_smart(p_title, p_platform, p_serial, p_edition, p_region, p_limit)`: prioriza serial exato normalizado (`regexp_replace`) e depois combina similaridade `pg_trgm` com preferência por edição/região/capa.
- `match_catalog_game_smart(p_title, p_platform)`: fallback por similaridade de título no catálogo geral.
- `match_covers_by_bit(p_bits, p_platform, p_limit)`: ordenação vetorial `embedding_bit <~> p_bits::bit(512)` usando distância de Hamming.
- `match_game_by_barcode(p_barcode, p_limit)`: busca direta por EAN-13 / UPC-A normalizado (incluindo variação de zero à esquerda entre UPC-12 e EAN-13).
- `search_editions_fuzzy(p_query, p_limit)`: autocomplete rápido por prefixo de serial ou título aproximado.

---

## 2. Pipeline do Scanner (`src/lib/clientScanner.ts`, `scanParsers.ts`, API `/api/scan/*`)

### Modo Unitário (`1 Item / Lombada`)
1. **Código de Barras:** `BarcodeDetector` nativo quando disponível no browser, com fallback para `zxing-wasm` carregando `/wasm/zxing_reader.wasm`.
2. **OCR Multi-Ângulo:**
   - Para lombadas horizontais largas (`aspectRatio > 2.4`), `runMultiAngleOcrClient` recorta o miolo central (`0.34..0.79`) isolando o texto do logo lateral do console e executa `PSM 7` em modos normal e invertido, além de tentar `+90°` e `-90°` na borda direita de serial.
   - Para fotos em pé ou quadradas, executa OCR em `0°`, `-90°` e `+90°` quando o texto inicial tem poucos caracteres alfabéticos ou proporção alongada.
3. **Assinatura Visual CLIP:** `Xenova/clip-vit-base-patch32` (WebGPU `fp16` com fallback WASM `q8`) binariza o embedding de `512` floats pelo sinal (`>= 0 ? "1" : "0"`).
4. **Refinamento VLM opcional:** caso a confiança combinada em `/api/scan/match` permaneça abaixo de `0.78` e o navegador tenha WebGPU, `HuggingFaceTB/SmolVLM-256M-Instruct` (`q4f16`) roda localmente e refina a consulta.

### Modo Lote (`Vários / Estante`)
1. Extrai múltiplos códigos de barras (`detectAllBarcodesClient`).
2. Fatia a foto em 8 faixas estreitas horizontais (em `0°` e na rotação `-90°` para estantes verticais), evitando logos laterais.
3. Divide imagens com múltiplas capas em recortes proporcionais e aplica `getUniformTrimRect` para descartar bordas uniformes de fundo antes de calcular embeddings CLIP por região.
4. No servidor (`/api/scan/match-batch`), realiza desempate por consenso de plataforma dominante quando múltiplos jogos de uma mesma estante apontam para o mesmo console (sem afetar fotos mistas de consoles distintos detectadas pelo CLIP) e remove duplicatas parciais de subtítulos.

---

## 3. Autenticação Multi-Usuário & Rotas de API (`src/app/api/*`, `src/app/auth/*`, `src/proxy.ts`)

- **`src/proxy.ts` (`@supabase/ssr`):** renova cookies de sessão via `supabase.auth.getClaims()` sem bloquear visitantes anônimos (garantindo acesso imediato ao Scanner e ao catálogo).
- **`/auth/callback`, `/auth/confirm`, `/auth/signout`:** callbacks PKCE (`exchangeCodeForSession`), confirmação de e-mail (`verifyOtp`) e encerramento de sessão SSR.
- `GET/POST /api/collection` e `PATCH/DELETE /api/collection/[id]`: listam apenas itens do usuário autenticado via RLS (retornam `[]` para visitantes e `401` em mutações sem sessão). Ao salvar com `barcode`, aprende o EAN/UPC na edição correspondente em `game_editions`.
- `GET/POST /api/wishlist` e `DELETE /api/wishlist/[id]`: gerenciamento da lista de desejos pessoal por RLS (`401` em mutações sem sessão).
- `GET /api/editions`, `GET /api/suggest`, `POST /api/scan/match`, `POST /api/scan/match-batch`: endpoints públicos de busca no catálogo compartilhado e matching visual/OCR.

---

## 4. PWA e Offline (`src/app/manifest.ts`, `public/sw.js`)

- `/manifest.webmanifest` gerado pelo Next.js App Router (`display: "standalone"`, ícones `192x192`, `512x512` e `maskable` em `public/icons/`, além de shortcuts para `/?action=scan` e `/?view=library`).
- `public/sw.js` registrado por `PwaRegister.tsx`: cacheia apenas o shell estático da própria origem e o binário `/wasm/zxing_reader.wasm`, deixando rotas `/api/*` e CDNs externos de modelos (`huggingface.co`, `jsdelivr`) fora da interceptação para não interferir no cache próprio do navegador.
