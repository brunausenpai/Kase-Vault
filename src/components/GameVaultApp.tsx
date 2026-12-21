"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Database,
  Dices,
  HardDrive,
  Heart,
  Home,
  Library,
  Loader2,
  Lock,
  LockOpen,
  LogIn,
  LogOut,
  Moon,
  Plus,
  ScanBarcode,
  Search,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  User,
  Video,
  X,
} from "lucide-react";
import type {
  AuthUserSummary,
  BatchScanCandidate,
  CatalogGame,
  CollectionItem,
  GameEdition,
  ItemType,
  ScanPrediction,
  VisualCoverCandidate,
  WikidataMatch,
  WishlistItem,
} from "@/lib/types";
import {
  computeClipBitsClient,
  computeRegionClipBitsClient,
  detectAllBarcodesClient,
  detectBarcodeClient,
  hasWebGpuSupport,
  runBrowserVlmBatchClient,
  runBrowserVlmClient,
  runMultiAngleOcrClient,
} from "@/lib/clientScanner";
import { getItemOrientation, getPlatformVisual } from "@/lib/consoleThemes";
import { ConsoleIcon } from "@/components/ConsoleIcon";
import { AuthModal } from "@/components/AuthModal";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";

type ViewMode = "home" | "library" | "wishlist" | "catalog";
type LibraryStage = "consoles" | "games";
type SealedFilter = "ALL" | "OPEN" | "SEALED";

interface IntegrationsState {
  gemini: boolean;
  wikidata: boolean;
  supabase: boolean;
}

interface TitleSuggestionItem {
  id: string;
  title: string;
  platform: string;
  edition: string | null;
  region: string | null;
  release_year: number | null;
  publisher: string | null;
  cover_url: string | null;
  serial_code: string | null;
  wikidata_id: string | null;
  source: "editions" | "catalog" | "wikidata";
}

interface DraftForm {
  title: string;
  platform: string;
  item_type: ItemType;
  edition: string;
  region: string;
  condition: string;
  has_box: boolean;
  has_manual: boolean;
  is_sealed: boolean;
  cover_url: string;
  release_year: string;
  genres: string[];
  publisher: string;
  wikidata_id: string | null;
  barcode: string;
  notes: string;
  ai_confidence: number | null;
}

const EMPTY_DRAFT: DraftForm = {
  title: "",
  platform: "PS3",
  item_type: "game",
  edition: "Black Label",
  region: "NTSC-U (Região 1)",
  condition: "Bom estado",
  has_box: true,
  has_manual: false,
  is_sealed: false,
  cover_url: "",
  release_year: "",
  genres: [],
  publisher: "",
  wikidata_id: null,
  barcode: "",
  notes: "",
  ai_confidence: null,
};

const PLATFORMS = [
  "PS1",
  "PS2",
  "PS3",
  "PS4",
  "PS5",
  "PSP",
  "PS Vita",
  "Xbox",
  "Xbox 360",
  "Xbox One",
  "Nintendo Wii",
  "Wii U",
  "GameCube",
  "N64",
  "SNES",
  "NES",
  "Nintendo Switch",
  "Nintendo DS",
  "Nintendo 3DS",
  "Mega Drive",
  "Outro",
];

const DEFAULT_CONSOLES = ["PS3", "PS2", "Xbox 360", "Nintendo Wii"];

const DATABASE_PLATFORMS = [
  "PS1",
  "PS2",
  "PS3",
  "PS4",
  "PS5",
  "PSP",
  "PS Vita",
  "Xbox",
  "Xbox 360",
  "Xbox One",
  "Nintendo Wii",
  "Wii U",
  "GameCube",
  "Nintendo Switch",
  "Nintendo DS",
  "Nintendo 3DS",
  "N64",
  "SNES",
  "NES",
  "Mega Drive",
];

const EDITION_FILTERS = [
  "Black Label",
  "Greatest Hits",
  "PlayStation Hits",
  "Favoritos",
  "Platinum",
  "Essentials",
  "Platinum Hits",
  "Classics",
  "Platinum Collection",
  "Player's Choice",
  "Nintendo Selects",
  "Blue Label",
  "PlayStation 3 The Best",
  "The Best",
  "Game of the Year (GOTY)",
  "Collector's Edition",
  "Limited Edition",
  "Complete Edition",
  "Special Edition",
  "Director's Cut",
];

const REGION_FILTERS = [
  "NTSC-U (Região 1)",
  "PAL (Região 2)",
  "Brasil / América Latina",
  "NTSC-J (Região 3)",
  "NTSC-A (Ásia)",
  "NTSC-K (Coreia)",
  "Global / Multi-Região",
  "Região Livre / Outra",
];

function wishlistKey(item: {
  title: string;
  platform: string;
  edition_label: string;
  region: string;
  serial_code: string | null;
}) {
  return [
    item.title.trim().toLowerCase(),
    item.platform.trim().toLowerCase(),
    item.edition_label.trim().toLowerCase(),
    item.region.trim().toLowerCase(),
    (item.serial_code ?? "").trim().toLowerCase(),
  ].join("|");
}

export default function KaseApp() {
  const [darkMode, setDarkMode] = useState(true);
  const [view, setView] = useState<ViewMode>("home");
  const [libraryStage, setLibraryStage] = useState<LibraryStage>("consoles");
  const [collection, setCollection] = useState<CollectionItem[]>([]);
  const [catalog, setCatalog] = useState<CatalogGame[]>([]);
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [catalogCount, setCatalogCount] = useState(0);
  const [editionsCount, setEditionsCount] = useState(0);
  const [storageMode, setStorageMode] = useState<"supabase" | "local">("local");
  const [integrations, setIntegrations] = useState<IntegrationsState>({
    gemini: false,
    wikidata: true,
    supabase: false,
  });
  const [loadingData, setLoadingData] = useState(true);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUserSummary | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<"login" | "signup">("login");
  const [authReasonMsg, setAuthReasonMsg] = useState<string | null>(null);

  // Live clock
  const [clockLabel, setClockLabel] = useState("--:--");
  const [dateLabel, setDateLabel] = useState("--/--");

  // "O que devo jogar hoje?"
  const [pickedGame, setPickedGame] = useState<CollectionItem | null>(null);
  const [isRolling, setIsRolling] = useState(false);

  // Unified Biblioteca + Plataformas state
  const [selectedPlatformTab, setSelectedPlatformTab] = useState<string>("PS3");
  const [sealedFilter, setSealedFilter] = useState<SealedFilter>("ALL");
  const [selectedGameIdx, setSelectedGameIdx] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");

  // PS3 Editions Explorer
  const [editions, setEditions] = useState<GameEdition[]>([]);
  const [editionsTotal, setEditionsTotal] = useState(0);
  const [editionsPage, setEditionsPage] = useState(1);
  const [editionsQuery, setEditionsQuery] = useState("");
  const [dbPlatformFilter, setDbPlatformFilter] = useState("ALL");
  const [editionFilter, setEditionFilter] = useState("ALL");
  const [regionFilter, setRegionFilter] = useState("ALL");
  const [loadingEditions, setLoadingEditions] = useState(false);
  const [togglingWishlistKey, setTogglingWishlistKey] = useState<string | null>(
    null
  );
  const [pendingWishlistId, setPendingWishlistId] = useState<string | null>(
    null
  );

  // Modals & Scanner
  const [scannerOpen, setScannerOpen] = useState(false);
  const [detailItem, setDetailItem] = useState<CollectionItem | null>(null);
  const [updatingSealId, setUpdatingSealId] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [draft, setDraft] = useState<DraftForm>(EMPTY_DRAFT);
  const [alternatives, setAlternatives] = useState<WikidataMatch[]>([]);
  const [visualCandidates, setVisualCandidates] = useState<VisualCoverCandidate[]>([]);
  const [matchedInOwnDb, setMatchedInOwnDb] = useState(false);
  const [scanStatus, setScanStatus] = useState("");
  const [scanPercent, setScanPercent] = useState<number | null>(null);
  const [webGpuAvailable, setWebGpuAvailable] = useState(false);
  const [useWebGpuVlm, setUseWebGpuVlm] = useState(true);
  const [scanMode, setScanMode] = useState<"single" | "batch">("single");
  const [batchCandidates, setBatchCandidates] = useState<BatchScanCandidate[]>([]);
  const [savingBatch, setSavingBatch] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  // Autocomplete
  const [suggestions, setSuggestions] = useState<TitleSuggestionItem[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);
  const [activeSuggestionIdx, setActiveSuggestionIdx] = useState(0);
  const skipSuggestForTitle = useRef<string>("");

  useEffect(() => {
    const t = setTimeout(() => {
      const saved = window.localStorage.getItem("kase-theme");
      if (saved === "light") {
        setDarkMode(false);
        document.documentElement.classList.remove("dark");
      } else {
        setDarkMode(true);
        document.documentElement.classList.add("dark");
      }
      const params = new URLSearchParams(window.location.search);
      const actionParam = params.get("action");
      const viewParam = params.get("view");
      const authParam = params.get("auth");
      if (authParam === "confirmed") {
        setSuccessMsg("Conta confirmada! Sua estante pessoal na nuvem já está liberada.");
        window.history.replaceState({}, "", window.location.pathname);
      } else if (authParam === "error") {
        setErrorMsg("Link de autenticação expirado ou inválido. Faça login manualmente.");
        window.history.replaceState({}, "", window.location.pathname);
      }
      if (actionParam === "scan") {
        setScannerOpen(true);
      } else if (viewParam === "library" || viewParam === "catalog" || viewParam === "wishlist") {
        setView(viewParam);
      }
    }, 0);
    void hasWebGpuSupport().then(setWebGpuAvailable);
    return () => clearTimeout(t);
  }, []);

  function toggleTheme() {
    setDarkMode((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add("dark");
        window.localStorage.setItem("kase-theme", "dark");
      } else {
        document.documentElement.classList.remove("dark");
        window.localStorage.setItem("kase-theme", "light");
      }
      return next;
    });
  }

  useEffect(() => {
    function updateClock() {
      const now = new Date();
      setClockLabel(
        now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
      );
      setDateLabel(
        now.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })
      );
    }
    updateClock();
    const timer = setInterval(updateClock, 30_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!successMsg) return;
    const t = setTimeout(() => setSuccessMsg(null), 3500);
    return () => clearTimeout(t);
  }, [successMsg]);

  const fetchAll = useCallback(async () => {
    try {
      const res = await fetch("/api/collection");
      const data = await res.json();
      if (res.ok) {
        const items = (data.collection ?? []) as CollectionItem[];
        setCollection(items);
        setCatalog(data.catalog ?? []);
        setWishlist(data.wishlist ?? []);
        setCurrentUser((data.user ?? null) as AuthUserSummary | null);
        setAuthEnabled(Boolean(data.authEnabled));
        setCatalogCount(data.catalogCount ?? data.catalog?.length ?? 0);
        setEditionsCount(data.editionsCount ?? data.catalog?.length ?? 0);
        setStorageMode(data.storageMode ?? "local");
        setIntegrations(
          data.integrations ?? { gemini: false, wikidata: true, supabase: false }
        );
        if (items.length > 0) {
          setSelectedPlatformTab((curr) =>
            curr === "ALL" || items.some((i) => i.platform === curr)
              ? curr
              : items[0].platform
          );
        }
      }
    } catch {
      setErrorMsg("Não foi possível carregar os dados.");
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchAll();
    }, 0);
    return () => clearTimeout(t);
  }, [fetchAll]);

  const fetchEditions = useCallback(async () => {
    setLoadingEditions(true);
    try {
      const params = new URLSearchParams({
        q: editionsQuery,
        platform: dbPlatformFilter,
        edition: editionFilter,
        region: regionFilter,
        page: String(editionsPage),
        pageSize: "24",
      });
      const res = await fetch(`/api/editions?${params.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setEditions(data.rows ?? []);
        setEditionsTotal(data.total ?? 0);
      }
    } catch {
      // ignora erro transitório
    } finally {
      setLoadingEditions(false);
    }
  }, [editionsQuery, dbPlatformFilter, editionFilter, regionFilter, editionsPage]);

  useEffect(() => {
    if (view === "catalog") {
      const t = setTimeout(() => {
        fetchEditions();
      }, 220);
      return () => clearTimeout(t);
    }
  }, [view, fetchEditions]);

  useEffect(() => {
    if (!scannerOpen || !showForm) return;
    const q = draft.title.trim();
    if (q.length < 2 || q === skipSuggestForTitle.current) {
      if (q.length < 2) {
        const clearTimer = setTimeout(() => {
          setSuggestions([]);
          setShowSuggestions(false);
        }, 0);
        return () => clearTimeout(clearTimer);
      }
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoadingSuggestions(true);
      try {
        const res = await fetch(`/api/suggest?q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        const data = await res.json();
        if (res.ok) {
          const list = (data.suggestions ?? []) as TitleSuggestionItem[];
          setSuggestions(list);
          setActiveSuggestionIdx(0);
          setShowSuggestions(list.length > 0);
        }
      } catch {
        // ignora abort
      } finally {
        setLoadingSuggestions(false);
      }
    }, 180);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft.title, scannerOpen, showForm]);

  const playableGames = useMemo(
    () =>
      collection.filter(
        (item) => item.item_type === "game" && !item.is_sealed
      ),
    [collection]
  );

  const sealedCount = useMemo(
    () => collection.filter((item) => item.is_sealed).length,
    [collection]
  );

  const wishlistKeys = useMemo(() => {
    const map = new Map<string, WishlistItem>();
    for (const w of wishlist) {
      map.set(wishlistKey(w), w);
    }
    return map;
  }, [wishlist]);

  // Plataformas no carrossel da Biblioteca unificada ("ALL" + sistemas com jogos ou padrões)
  const consoleRail = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of collection) {
      counts.set(item.platform, (counts.get(item.platform) ?? 0) + 1);
    }
    const platformNames =
      counts.size > 0
        ? Array.from(counts.keys()).sort((a, b) => a.localeCompare(b, "pt-BR"))
        : DEFAULT_CONSOLES;

    const list = [
      {
        platform: "ALL",
        label: "Toda a Biblioteca",
        short: "ALL",
        count: collection.length,
        visual: {
          short: "ALL",
          label: "Toda a Biblioteca",
          gradient: "from-[#6366f1] to-[#38bdf8]",
          badgeBg: "#6366f1",
          accent: "#4f46e5",
          orientation: "portrait" as const,
        },
      },
      ...platformNames.map((platform) => {
        const v = getPlatformVisual(platform);
        return {
          platform,
          label: v.label,
          short: v.short,
          count: counts.get(platform) ?? 0,
          visual: v,
        };
      }),
    ];
    return list;
  }, [collection]);

  const activeRailIdx = useMemo(() => {
    const idx = consoleRail.findIndex(
      (c) => c.platform === selectedPlatformTab
    );
    return idx >= 0 ? idx : 0;
  }, [consoleRail, selectedPlatformTab]);

  const activeConsoleEntry = consoleRail[activeRailIdx] ?? consoleRail[0];

  const visibleItems = useMemo(() => {
    return collection.filter((item) => {
      if (
        selectedPlatformTab !== "ALL" &&
        item.platform !== selectedPlatformTab
      ) {
        return false;
      }
      if (sealedFilter === "SEALED" && !item.is_sealed) return false;
      if (sealedFilter === "OPEN" && item.is_sealed) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.platform.toLowerCase().includes(q) ||
          item.edition.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [collection, selectedPlatformTab, sealedFilter, searchQuery]);

  const safeGameIdx = Math.min(
    selectedGameIdx,
    Math.max(0, visibleItems.length - 1)
  );
  const activeItem = visibleItems[safeGameIdx] ?? null;

  function openAuthModal(mode: "login" | "signup" = "login", reason?: string) {
    setAuthModalMode(mode);
    setAuthReasonMsg(reason ?? null);
    setAuthModalOpen(true);
  }

  async function handleSignOut() {
    try {
      const browserSupabase = createBrowserSupabaseClient();
      if (browserSupabase) {
        await browserSupabase.auth.signOut();
      }
      const res = await fetch("/auth/signout", { method: "POST" });
      if (!res.ok) {
        throw new Error(`Sign out failed: HTTP ${res.status}`);
      }
      setCurrentUser(null);
      setCollection([]);
      setWishlist([]);
      setPickedGame(null);
      setSuccessMsg("Você saiu da sua conta.");
      await fetchAll();
    } catch {
      setErrorMsg("Não foi possível sair agora.");
    }
  }

  function pickRandomGame() {
    if (authEnabled && !currentUser) {
      openAuthModal(
        "signup",
        "Entre ou crie sua conta grátis para montar sua biblioteca e sortear jogos abertos."
      );
      return;
    }
    if (playableGames.length === 0) {
      setPickedGame(null);
      setErrorMsg(
        collection.length === 0
          ? "Sua biblioteca ainda está vazia. Adicione um jogo aberto para sortear!"
          : "Todos os seus jogos salvos estão lacrados (ou são consoles). Desmarque o lacre de um jogo na Biblioteca para incluí-lo no sorteio."
      );
      return;
    }

    setErrorMsg(null);
    if (playableGames.length === 1) {
      setPickedGame(playableGames[0]);
      return;
    }

    setIsRolling(true);
    let ticks = 0;
    const pool =
      pickedGame && playableGames.length > 1
        ? playableGames.filter((g) => g.id !== pickedGame.id)
        : playableGames;

    const interval = setInterval(() => {
      const preview =
        playableGames[Math.floor(Math.random() * playableGames.length)];
      setPickedGame(preview);
      ticks += 1;
      if (ticks >= 7) {
        clearInterval(interval);
        const chosen = pool[Math.floor(Math.random() * pool.length)];
        setPickedGame(chosen);
        setIsRolling(false);
      }
    }, 65);
  }

  function applyTitleSuggestion(s: TitleSuggestionItem) {
    skipSuggestForTitle.current = s.title;
    setMatchedInOwnDb(s.source !== "wikidata");
    setDraft((prev) => ({
      ...prev,
      title: s.title,
      platform: s.platform || prev.platform,
      edition: s.edition || prev.edition,
      region: s.region || prev.region,
      release_year: s.release_year ? String(s.release_year) : prev.release_year,
      publisher: s.publisher || prev.publisher,
      cover_url: s.cover_url || prev.cover_url,
      wikidata_id: s.wikidata_id ?? prev.wikidata_id,
      notes:
        s.serial_code && !prev.notes.includes(s.serial_code)
          ? `Serial: ${s.serial_code}${prev.notes ? ` | ${prev.notes}` : ""}`
          : prev.notes,
    }));
    setShowSuggestions(false);
  }

  function handleFileChange(file: File | null) {
    setErrorMsg(null);
    setSuccessMsg(null);
    setSelectedFile(file);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(file ? URL.createObjectURL(file) : null);
  }

  const stopCamera = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  async function startCamera() {
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg("Este navegador não suporta acesso direto à câmera.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
        audio: false,
      });
      cameraStreamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
    } catch {
      setErrorMsg("Não foi possível acessar a câmera. Verifique as permissões do navegador.");
    }
  }

  async function captureCameraFrame() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.9)
    );
    if (blob) {
      handleFileChange(new File([blob], "camera-capture.jpg", { type: "image/jpeg" }));
    }
    stopCamera();
  }

  function closeScannerModal() {
    stopCamera();
    setScannerOpen(false);
  }

  function openScannerModal(manual = false) {
    stopCamera();
    setErrorMsg(null);
    setSuccessMsg(null);
    setPendingWishlistId(null);
    setScanStatus("");
    setScanPercent(null);
    setBatchCandidates([]);
    setScanMode("single");
    setDraft({
      ...EMPTY_DRAFT,
      platform:
        selectedPlatformTab !== "ALL" ? selectedPlatformTab : EMPTY_DRAFT.platform,
    });
    setAlternatives([]);
    setVisualCandidates([]);
    setMatchedInOwnDb(false);
    setSuggestions([]);
    setShowSuggestions(false);
    setShowForm(manual);
    setScannerOpen(true);
  }

  function openFromEdition(ed: GameEdition, wishlistIdToRemove?: string) {
    stopCamera();
    setErrorMsg(null);
    setSuccessMsg(null);
    setAlternatives([]);
    setVisualCandidates([]);
    setMatchedInOwnDb(true);
    setPendingWishlistId(wishlistIdToRemove ?? null);
    skipSuggestForTitle.current = ed.title;
    setDraft({
      title: ed.title,
      platform: ed.platform,
      item_type: "game",
      edition: ed.edition_label,
      region: ed.region,
      condition: "Bom estado",
      has_box: true,
      has_manual: true,
      is_sealed: false,
      cover_url: ed.cover_url || "",
      release_year: ed.release_year ? String(ed.release_year) : "",
      genres: [],
      publisher: ed.publisher || "",
      wikidata_id: null,
      barcode: ed.barcode || "",
      notes: ed.serial_code ? `Serial: ${ed.serial_code}` : "",
      ai_confidence: null,
    });
    setShowForm(true);
    setScannerOpen(true);
  }

  function openAcquireWishlistItem(w: WishlistItem) {
    openFromEdition(
      {
        id: w.edition_id ?? w.id,
        catalog_id: w.catalog_id,
        serial_code: w.serial_code,
        title: w.title,
        platform: w.platform,
        region: w.region,
        edition_label: w.edition_label,
        cover_url: w.cover_url,
        release_year: w.release_year,
        publisher: null,
        developer: null,
        languages: null,
        source: "wishlist",
      },
      w.id
    );
  }

  async function handleToggleWishlist(ed: GameEdition) {
    if (authEnabled && !currentUser) {
      openAuthModal(
        "signup",
        `Crie sua conta grátis ou entre para salvar "${ed.title}" na sua Lista de Desejos.`
      );
      return;
    }
    const key = wishlistKey(ed);
    setTogglingWishlistKey(key);
    setErrorMsg(null);

    try {
      const res = await fetch("/api/wishlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          edition_id: ed.id,
          catalog_id: ed.catalog_id,
          serial_code: ed.serial_code,
          title: ed.title,
          platform: ed.platform,
          edition_label: ed.edition_label,
          region: ed.region,
          cover_url: ed.cover_url,
          release_year: ed.release_year,
          notes: ed.serial_code ? `Serial: ${ed.serial_code}` : "",
        }),
      });
      const data = await res.json();
      if (res.status === 401) {
        openAuthModal(
          "login",
          "Entre na sua conta para gerenciar sua Lista de Desejos."
        );
        return;
      }
      if (!res.ok) throw new Error(data.error || "Erro ao favoritar.");

      if (data.action === "added" && data.item) {
        setWishlist((prev) => [data.item as WishlistItem, ...prev]);
        setSuccessMsg(`"${ed.title}" adicionado à Lista de Desejos!`);
      } else if (data.action === "removed" && data.removedId) {
        setWishlist((prev) => prev.filter((w) => w.id !== data.removedId));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erro ao favoritar.");
    } finally {
      setTogglingWishlistKey(null);
    }
  }

  async function handleRemoveWishlist(id: string) {
    try {
      const res = await fetch(`/api/wishlist/${id}`, { method: "DELETE" });
      if (res.ok) {
        setWishlist((prev) => prev.filter((w) => w.id !== id));
        setSuccessMsg("Removido da Lista de Desejos.");
      }
    } catch {
      setErrorMsg("Erro ao remover da lista de desejos.");
    }
  }

  async function compressImageForScan(file: File): Promise<File> {
    if (file.size <= 800 * 1024) return file;
    try {
      const bitmap = await createImageBitmap(file);
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", 0.85)
      );
      if (!blob) return file;
      return new File([blob], "scan.jpg", { type: "image/jpeg" });
    } catch {
      return file;
    }
  }

  function applyScanPrediction(pred: ScanPrediction) {
    skipSuggestForTitle.current = pred.title;
    setMatchedInOwnDb(Boolean(pred.catalog_match || pred.edition_match));
    setAlternatives(pred.alternatives ?? []);
    setVisualCandidates(pred.visual_candidates ?? []);
    setDraft({
      title: pred.title,
      platform: pred.platform,
      item_type: pred.item_type,
      edition: pred.edition,
      region: pred.region,
      condition: pred.condition,
      has_box: pred.has_box,
      has_manual: pred.has_manual,
      is_sealed: Boolean(pred.is_sealed ?? false),
      cover_url:
        pred.cover_url ||
        pred.catalog_match?.cover_url ||
        pred.edition_match?.cover_url ||
        pred.wikidata_match?.cover_url ||
        "",
      release_year: String(pred.release_year || ""),
      genres: pred.catalog_match?.genres?.length
        ? pred.catalog_match.genres
        : pred.genres ?? [],
      publisher:
        pred.catalog_match?.publisher ||
        pred.edition_match?.publisher ||
        pred.publisher ||
        "",
      wikidata_id:
        pred.catalog_match?.wikidata_id ??
        pred.wikidata_match?.wikidata_id ??
        null,
      barcode: pred.barcode || pred.edition_match?.barcode || "",
      notes:
        pred.edition_match?.serial_code || pred.serial_code
          ? `${pred.notes ? pred.notes + " | " : ""}Serial: ${pred.edition_match?.serial_code || pred.serial_code}`
          : pred.notes,
      ai_confidence: pred.ai_confidence,
    });
    setShowForm(true);
  }

  async function handleScan(forceVlmOnly = false) {
    if (!selectedFile) return;
    setScanning(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const optimizedFile = await compressImageForScan(selectedFile);

      if (scanMode === "batch") {
        setBatchCandidates([]);
        setScanStatus("Lendo códigos de barras na imagem...");
        setScanPercent(15);
        const allBarcodes = await detectAllBarcodesClient(selectedFile);
        const barcodeList = allBarcodes
          .map((b) => b.barcode)
          .filter((b): b is string => Boolean(b));

        setScanStatus("Lendo lombadas e títulos (0°, -90° e +90°)...");
        setScanPercent(35);
        const ocrTexts = await runMultiAngleOcrClient(optimizedFile, true, (msg, pct) => {
          setScanStatus(msg);
          if (typeof pct === "number") setScanPercent(pct);
        });

        setScanStatus("Analisando regiões da foto com CLIP Visual...");
        setScanPercent(65);
        const regionClips = await computeRegionClipBitsClient(optimizedFile, (msg, pct) => {
          setScanStatus(msg);
          if (typeof pct === "number") setScanPercent(pct);
        });

        let vlmBatchText: string | null = null;
        if (forceVlmOnly || (useWebGpuVlm && webGpuAvailable && ocrTexts.join("").length < 25 && regionClips.length === 0)) {
          vlmBatchText = await runBrowserVlmBatchClient(optimizedFile, (msg, pct) => {
            setScanStatus(msg);
            if (typeof pct === "number") setScanPercent(pct);
          });
        }

        setScanStatus("Cruzando múltiplos jogos com o catálogo...");
        setScanPercent(90);
        const batchRes = await fetch("/api/scan/match-batch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            barcodes: barcodeList,
            ocrTexts,
            vlmText: vlmBatchText,
            regionClips,
          }),
        });
        const batchData = await batchRes.json();
        if (!batchRes.ok) {
          throw new Error(batchData.error || "Erro ao identificar jogos em lote.");
        }

        const items = (batchData.items ?? []) as BatchScanCandidate[];
        setBatchCandidates(items);
        setShowForm(false);
        setScanStatus("");
        setScanPercent(null);
        if (items.length === 0) {
          setErrorMsg("Nenhum título reconhecido na foto em lote. Tente aproximar a câmera ou ativar IA WebGPU.");
        }
        return;
      }

      const enginesUsed: string[] = [];

      // 1. Código de Barras (BarcodeDetector / zxing-wasm)
      setScanStatus("Lendo código de barras (EAN/UPC)...");
      setScanPercent(15);
      const barcodeRes = await detectBarcodeClient(selectedFile);
      if (barcodeRes.barcode && barcodeRes.engine) {
        enginesUsed.push(barcodeRes.engine);
      }

      // 2. OCR multi-ângulo (suporta capas e lombadas verticais 0°/-90°/+90°) + CLIP Visual
      setScanStatus("Executando OCR (capa/lombada) e CLIP Visual...");
      setScanPercent(40);
      const [ocrTexts, clipBits] = await Promise.all([
        runMultiAngleOcrClient(optimizedFile, false, (msg, pct) => {
          setScanStatus(msg);
          if (typeof pct === "number") setScanPercent(pct);
        }),
        computeClipBitsClient(optimizedFile, (msg, pct) => {
          setScanStatus(msg);
          if (typeof pct === "number") setScanPercent(pct);
        }),
      ]);
      const ocrText = ocrTexts.join("\n").trim();
      if (ocrText) enginesUsed.push("OCR");
      if (clipBits) enginesUsed.push("CLIP Visual");

      setScanStatus("Cruzando resultados com 72 mil edições no banco...");
      setScanPercent(75);
      const matchRes = await fetch("/api/scan/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          barcode: barcodeRes.barcode,
          ocrText,
          embeddingBits: clipBits,
          enginesUsed,
        }),
      });
      const matchData = await matchRes.json();
      if (!matchRes.ok) {
        throw new Error(matchData.error || "Erro ao consultar catálogo.");
      }

      let pred = matchData.prediction as ScanPrediction;

      // 3. IA de Visão no Navegador (SmolVLM-256M WebGPU) se solicitado ou se confiança ainda estiver baixa
      const shouldRunVlm =
        forceVlmOnly ||
        (useWebGpuVlm && webGpuAvailable && pred.ai_confidence < 0.78);

      if (shouldRunVlm) {
        const vlmOut = await runBrowserVlmClient(optimizedFile, (msg, pct) => {
          setScanStatus(msg);
          if (typeof pct === "number") setScanPercent(pct);
        });
        if (vlmOut?.titleGuess || vlmOut?.rawText) {
          enginesUsed.push("SmolVLM WebGPU");
          setScanStatus("Refinando busca com WebGPU IA...");
          setScanPercent(95);
          const vlmMatchRes = await fetch("/api/scan/match", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              barcode: barcodeRes.barcode,
              ocrText,
              vlmTitle: vlmOut.titleGuess || vlmOut.rawText,
              platformHint: vlmOut.platformGuess,
              embeddingBits: clipBits,
              enginesUsed,
            }),
          });
          if (vlmMatchRes.ok) {
            const vlmData = await vlmMatchRes.json();
            const refined = vlmData.prediction as ScanPrediction;
            if (vlmOut.itemType !== "game" && !refined.edition_match) {
              refined.item_type = vlmOut.itemType;
            }
            pred = refined;
          }
        }
      }

      applyScanPrediction(pred);
      setScanStatus("");
      setScanPercent(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erro ao escanear.");
    } finally {
      setScanning(false);
    }
  }

  async function handleSaveBatch() {
    if (authEnabled && !currentUser) {
      openAuthModal(
        "signup",
        "Crie sua conta grátis ou entre para salvar os jogos escaneados na sua estante. Os itens encontrados continuam selecionados aqui!"
      );
      return;
    }
    const chosen = batchCandidates.filter((c) => c.selected);
    if (chosen.length === 0) return;
    setSavingBatch(true);
    setErrorMsg(null);
    try {
      let savedCount = 0;
      for (const item of chosen) {
        const res = await fetch("/api/collection", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: item.title,
            platform: item.platform,
            item_type: item.item_type,
            edition: item.edition,
            region: item.region,
            condition: "Bom estado",
            has_box: true,
            has_manual: false,
            is_sealed: false,
            cover_url: item.cover_url,
            barcode: item.barcode,
            release_year: item.release_year,
            genres: item.genres,
            publisher: item.publisher,
            wikidata_id: item.wikidata_id,
            notes: `Lote (${item.matched_via})${item.serial_code ? ` | Serial: ${item.serial_code}` : ""}`,
            ai_confidence: item.confidence,
          }),
        });
        if (res.status === 401) {
          openAuthModal(
            "login",
            "Sua sessão expirou. Entre novamente para salvar os itens selecionados."
          );
          return;
        }
        if (res.ok) savedCount += 1;
      }
      setSuccessMsg(`${savedCount} jogos salvos na biblioteca!`);
      setBatchCandidates([]);
      setScannerOpen(false);
      handleFileChange(null);
      if (chosen[0]?.platform) setSelectedPlatformTab(chosen[0].platform);
      await fetchAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erro ao salvar lote.");
    } finally {
      setSavingBatch(false);
    }
  }

  function applyWikidataAlternative(alt: WikidataMatch) {
    skipSuggestForTitle.current = alt.title;
    setDraft((prev) => ({
      ...prev,
      title: alt.title,
      cover_url: alt.cover_url || prev.cover_url,
      release_year: alt.release_year
        ? String(alt.release_year)
        : prev.release_year,
      wikidata_id: alt.wikidata_id,
    }));
  }

  async function fileToThumbnailDataUrl(file: File): Promise<string | null> {
    try {
      const bitmap = await createImageBitmap(file);
      const maxDim = 480;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      return canvas.toDataURL("image/jpeg", 0.78);
    } catch {
      return null;
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.title.trim()) {
      setErrorMsg("Informe o título do item.");
      return;
    }
    if (authEnabled && !currentUser) {
      openAuthModal(
        "signup",
        `Crie sua conta grátis ou entre para salvar "${draft.title}" na sua biblioteca pessoal.`
      );
      return;
    }
    setSaving(true);
    setErrorMsg(null);

    try {
      const fallbackPhoto =
        !draft.cover_url && selectedFile
          ? await fileToThumbnailDataUrl(selectedFile)
          : null;

      const res = await fetch("/api/collection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: draft.title,
          platform: draft.platform,
          item_type: draft.item_type,
          edition: draft.edition,
          region: draft.region,
          condition: draft.condition,
          has_box: draft.has_box,
          has_manual: draft.has_manual,
          is_sealed: draft.is_sealed,
          cover_url: draft.cover_url || null,
          user_photo_url: fallbackPhoto,
          barcode: draft.barcode.trim() || null,
          release_year: draft.release_year ? Number(draft.release_year) : null,
          genres: draft.genres,
          publisher: draft.publisher || null,
          wikidata_id: draft.wikidata_id,
          notes: draft.notes,
          ai_confidence: draft.ai_confidence,
        }),
      });
      const data = await res.json();
      if (res.status === 401) {
        openAuthModal("login", "Entre na sua conta para salvar na estante.");
        return;
      }
      if (!res.ok) throw new Error(data.error || "Erro ao salvar item.");

      if (pendingWishlistId) {
        await fetch(`/api/wishlist/${pendingWishlistId}`, { method: "DELETE" });
        setPendingWishlistId(null);
      }

      setSuccessMsg(
        `"${draft.title}" salvo ${draft.is_sealed ? "(Lacrado) " : ""}na biblioteca!`
      );
      setScannerOpen(false);
      setShowForm(false);
      setDraft(EMPTY_DRAFT);
      setAlternatives([]);
      handleFileChange(null);
      setSelectedPlatformTab(draft.platform);
      await fetchAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erro ao salvar.");
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleSealed(item: CollectionItem) {
    setUpdatingSealId(item.id);
    try {
      const nextSealed = !item.is_sealed;
      const res = await fetch(`/api/collection/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_sealed: nextSealed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao atualizar.");

      const updated = data.item as CollectionItem;
      setCollection((prev) =>
        prev.map((it) => (it.id === item.id ? updated : it))
      );
      if (detailItem?.id === item.id) setDetailItem(updated);
      if (pickedGame?.id === item.id && nextSealed) {
        setPickedGame(null);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Erro ao atualizar lacre."
      );
    } finally {
      setUpdatingSealId(null);
    }
  }

  async function handleDelete(id: string) {
    try {
      const res = await fetch(`/api/collection/${id}`, { method: "DELETE" });
      if (res.ok) {
        setCollection((prev) => prev.filter((item) => item.id !== id));
        if (detailItem?.id === id) setDetailItem(null);
        if (pickedGame?.id === id) setPickedGame(null);
      }
    } catch {
      setErrorMsg("Erro ao remover item.");
    }
  }

  const centerTitle =
    view === "home"
      ? "Kase"
      : view === "library"
        ? activeConsoleEntry.label
        : view === "wishlist"
          ? "Lista de Desejos"
          : "Database Global";

  return (
    <div className="min-h-screen flex flex-col justify-between px-3 sm:px-6 py-4 select-none">
      {/* ==================== TOP HUD (iiSU + Liquid Glass) ==================== */}
      <header className="max-w-7xl w-full mx-auto flex flex-wrap lg:flex-nowrap items-center justify-between gap-2">
        {/* Esquerda: Logo Kase + contador estilo iiSU (+ N) com mini ícones 1:1 */}
        <button
          onClick={() => setView("library")}
          title="Abrir Biblioteca"
          className="iisu-glass-pill rounded-full pl-2 pr-3 py-1.5 flex items-center gap-2 cursor-pointer shrink-0"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo.jpg"
            alt="Kase"
            className="h-7 w-7 rounded-[9px] object-cover"
          />
          <span className="font-extrabold text-sm">+ {collection.length}</span>
          <div className="hidden xl:flex items-center gap-1">
            {consoleRail
              .filter((c) => c.platform !== "ALL")
              .slice(0, 4)
              .map((cg) => (
                <span
                  key={cg.platform}
                  className="h-5 w-5 rounded-full bg-[var(--iisu-bg)]/80 border border-[var(--iisu-border)] flex items-center justify-center p-0.5"
                >
                  <ConsoleIcon platform={cg.platform} className="h-3.5 w-3.5" />
                </span>
              ))}
          </div>
        </button>

        {/* Centro: Pílula de título + Abas individuais unificadas */}
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <div className="iisu-title-pill rounded-full px-4 py-1.5">
            <span className="font-extrabold text-sm tracking-tight">
              {centerTitle}
            </span>
          </div>

          <NavPillButton
            active={view === "home"}
            onClick={() => setView("home")}
            icon={<Home className="h-3.5 w-3.5" />}
            label="Início"
          />
          <NavPillButton
            active={view === "library"}
            onClick={() => {
              setLibraryStage("consoles");
              setView("library");
            }}
            icon={<Library className="h-3.5 w-3.5" />}
            label={`Biblioteca (${collection.length})`}
          />
          <NavPillButton
            active={view === "wishlist"}
            onClick={() => setView("wishlist")}
            icon={<Heart className="h-3.5 w-3.5" />}
            label={`Desejos (${wishlist.length})`}
          />
          <NavPillButton
            active={view === "catalog"}
            onClick={() => setView("catalog")}
            icon={<Database className="h-3.5 w-3.5" />}
            label={`Database (${editionsCount || catalogCount || catalog.length})`}
          />
        </div>

        {/* Direita: Conta do usuário + Relógio/Status + Tema */}
        <div className="flex items-center gap-2 shrink-0">
          {authEnabled && (
            currentUser ? (
              <div className="iisu-glass-pill rounded-full pl-1.5 pr-2.5 py-1 flex items-center gap-2 text-xs font-bold">
                <span className="h-7 w-7 rounded-full bg-gradient-to-br from-[#6366f1] to-[#ec4899] text-white font-extrabold flex items-center justify-center uppercase shadow">
                  {currentUser.displayName.slice(0, 1)}
                </span>
                <span className="max-w-[115px] truncate hidden sm:inline">
                  {currentUser.displayName}
                </span>
                <button
                  type="button"
                  onClick={handleSignOut}
                  title={`Sair (${currentUser.email})`}
                  className="text-[var(--iisu-muted)] hover:text-[#fb7185] transition inline-flex items-center gap-1 cursor-pointer pl-1"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Sair</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal("login")}
                className="rounded-full px-3.5 py-2 text-xs font-extrabold text-white bg-gradient-to-r from-[#6366f1] via-[#8b5cf6] to-[#ec4899] shadow-md hover:brightness-110 transition inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Entrar</span>
              </button>
            )
          )}

          <div className="iisu-glass-pill rounded-full px-3 py-1.5 flex items-center gap-2 text-xs font-bold">
            <span
              title={
                integrations.gemini
                  ? "Scanner gratuito ativo + Gemini Flash"
                  : "Scanner gratuito ativo no navegador"
              }
              className="h-4 w-4 rounded-full flex items-center justify-center text-white bg-[#16a34a]"
            >
              <Sparkles className="h-2.5 w-2.5" />
            </span>
            <span className="tabular-nums hidden lg:inline">
              {clockLabel}
              <span className="hidden xl:inline">
                <span className="opacity-35 mx-1">|</span>
                {dateLabel}
              </span>
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                storageMode === "supabase"
                  ? "bg-[#14532d] text-[#86efac]"
                  : "bg-[#283144] text-[#cbd5e1]"
              }`}
            >
              <Cloud className="h-3 w-3" />
              {storageMode === "supabase" ? "Cloud" : "Local"}
            </span>
          </div>

          <button
            onClick={toggleTheme}
            title={darkMode ? "Mudar para modo claro" : "Mudar para modo escuro"}
            className="iisu-glass-pill h-9 w-9 rounded-full flex items-center justify-center cursor-pointer"
          >
            {darkMode ? (
              <Sun className="h-4 w-4 text-[#fbbf24]" />
            ) : (
              <Moon className="h-4 w-4 text-[#6366f1]" />
            )}
          </button>
        </div>
      </header>

      {/* Alert Toast */}
      {(errorMsg || successMsg) && (
        <div className="max-w-3xl w-full mx-auto mt-3">
          {errorMsg && (
            <div className="iisu-glass-pill rounded-2xl px-4 py-3 border-[#ef4444]/60 bg-[#450a0a]/85 text-[#fecaca] text-sm flex items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {errorMsg}
              </span>
              <button
                onClick={() => setErrorMsg(null)}
                className="cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
          {successMsg && (
            <div className="iisu-glass-pill rounded-2xl px-4 py-3 border-[#22c55e]/60 bg-[#052e16]/85 text-[#bbf7d0] text-sm flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {successMsg}
              </span>
              <button
                onClick={() => setSuccessMsg(null)}
                className="cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* ==================== MAIN CANVAS ==================== */}
      <main className="max-w-7xl w-full mx-auto flex-1 flex flex-col justify-center py-5">
        {loadingData ? (
          <div className="flex flex-col items-center justify-center py-24 text-[var(--iisu-muted)] gap-3">
            <Loader2 className="h-8 w-8 animate-spin text-[#8b5cf6]" />
            <span className="font-semibold text-sm">
              Carregando seu Kase...
            </span>
          </div>
        ) : view === "home" ? (
          /* ==================== VIEW 1: TRAY INICIAL ORGANIZADO (ESCANEAR PRIMEIRO, SEM BURACOS) ==================== */
          <section className="space-y-4 max-w-6xl w-full mx-auto">
            {authEnabled && !currentUser && (
              <div className="iisu-glass-pill rounded-[24px] px-5 py-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border border-[#8b5cf6]/35">
                <div className="flex items-center gap-3">
                  <span className="h-10 w-10 rounded-2xl bg-gradient-to-br from-[#6366f1] to-[#ec4899] text-white flex items-center justify-center shrink-0 shadow">
                    <User className="h-5 w-5" />
                  </span>
                  <div className="text-xs sm:text-sm leading-snug">
                    <p className="font-extrabold">
                      Teste o scanner e explore {editionsCount > 0 ? `${editionsCount.toLocaleString("pt-BR")} edições` : "o catálogo"} agora mesmo.
                    </p>
                    <p className="text-[var(--iisu-muted)]">
                      Crie sua conta grátis para guardar sua própria coleção na nuvem e acessar de qualquer dispositivo.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                  <button
                    type="button"
                    onClick={() => openAuthModal("login")}
                    className="iisu-glass-pill px-4 py-2 rounded-full text-xs font-bold cursor-pointer"
                  >
                    Já tenho conta
                  </button>
                  <button
                    type="button"
                    onClick={() => openAuthModal("signup")}
                    className="px-4 py-2 rounded-full text-xs font-extrabold text-white bg-gradient-to-r from-[#6366f1] to-[#ec4899] shadow cursor-pointer"
                  >
                    Criar conta grátis
                  </button>
                </div>
              </div>
            )}

            <div className="iisu-glass-tray rounded-[34px] p-5 sm:p-7 space-y-4">
              {/* LINHA 1: Primeira opção = Escanear Foto (7 cols) + Buscar pelo Nome (5 cols) */}
              <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
                <button
                  onClick={() => openScannerModal(false)}
                  className="md:col-span-7 iisu-ring rounded-[26px] hover:scale-[1.01] active:scale-[0.99] transition cursor-pointer text-left"
                >
                  <div className="h-full w-full rounded-[22px] bg-gradient-to-br from-[#2563eb] via-[#6d28d9] to-[#db2777] p-5 sm:p-6 flex items-center justify-between gap-4 text-white">
                    <div className="space-y-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-xs font-extrabold">
                        <Sparkles className="h-3.5 w-3.5" />
                        Scanner por Foto • Grátis
                      </span>
                      <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight">
                        Escanear Foto
                      </h1>
                      <p className="text-sm text-white/90 max-w-md leading-snug">
                        Tire uma foto da capa, lombada ou código de barras. O app
                        identifica o jogo, console e edição na hora.
                      </p>
                    </div>
                    <span className="h-16 w-16 rounded-2xl bg-white/20 border border-white/25 flex items-center justify-center shrink-0 shadow-lg">
                      <Camera className="h-8 w-8 text-white" />
                    </span>
                  </div>
                </button>

                <button
                  onClick={() => openScannerModal(true)}
                  className="md:col-span-5 iisu-glass-pill rounded-[26px] p-5 sm:p-6 flex items-center justify-between gap-4 text-left cursor-pointer"
                >
                  <div className="space-y-2">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#38bdf8]/20 text-[#38bdf8] text-xs font-extrabold">
                      Sem foto • Busca rápida
                    </span>
                    <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight leading-tight">
                      Buscar pelo Nome
                    </h2>
                    <p className="text-sm text-[var(--iisu-muted)] leading-snug">
                      Digite o nome ou código da caixa para preencher tudo
                      automaticamente.
                    </p>
                  </div>
                  <span className="h-14 w-14 rounded-2xl bg-gradient-to-br from-[#38bdf8] to-[#2563eb] flex items-center justify-center text-white shrink-0 shadow-md">
                    <Plus className="h-7 w-7" />
                  </span>
                </button>
              </div>

              {/* LINHA 2: O que devo jogar hoje? (faixa horizontal equilibrada de 12 cols) */}
              <div className="iisu-ring-subtle rounded-[26px]">
                <div className="rounded-[23px] bg-[var(--iisu-glass-strong)] p-5 sm:p-6 flex flex-col md:flex-row items-center justify-between gap-5">
                  <div className="space-y-2 text-center md:text-left">
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#8b5cf6]/20 text-[#c4b5fd] text-xs font-extrabold">
                      <Dices className="h-3.5 w-3.5" />
                      Roleta da Biblioteca
                    </span>
                    <h2 className="text-2xl font-extrabold tracking-tight">
                      O que devo jogar hoje?
                    </h2>
                    <p className="text-sm text-[var(--iisu-muted)]">
                      {authEnabled && !currentUser ? (
                        "Entre na sua conta para sortear um jogo aberto da sua própria coleção."
                      ) : (
                        <>
                          Sorteia apenas jogos abertos salvos na sua biblioteca (
                          <strong className="text-[var(--iisu-ink)]">
                            {playableGames.length}
                          </strong>{" "}
                          {playableGames.length === 1 ? "aberto" : "abertos"} •{" "}
                          <strong className="text-[#fbbf24]">{sealedCount}</strong>{" "}
                          {sealedCount === 1 ? "lacrado" : "lacrados"} fora do
                          sorteio).
                        </>
                      )}
                    </p>
                  </div>

                  {pickedGame ? (
                    <div className="w-full md:w-auto md:min-w-[380px] rounded-2xl border border-[var(--iisu-border)] bg-[var(--iisu-bg)]/80 p-3.5 flex items-center gap-4">
                      <div
                        className={`${
                          getItemOrientation(
                            pickedGame.platform,
                            pickedGame.item_type
                          ) === "landscape"
                            ? "w-28 aspect-[4/3]"
                            : "w-18 aspect-[3/4]"
                        } rounded-xl bg-[#07090f] border border-white/10 p-1 flex items-center justify-center shrink-0 overflow-hidden`}
                      >
                        {pickedGame.cover_url || pickedGame.user_photo_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={
                              pickedGame.cover_url ||
                              pickedGame.user_photo_url ||
                              ""
                            }
                            alt={pickedGame.title}
                            className="h-full w-full object-contain rounded"
                          />
                        ) : (
                          <ConsoleIcon
                            platform={pickedGame.platform}
                            className="h-10 w-10"
                          />
                        )}
                      </div>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            style={{
                              backgroundColor: getPlatformVisual(
                                pickedGame.platform
                              ).badgeBg,
                            }}
                            className="px-2 py-0.5 rounded-full text-[10px] font-extrabold text-white"
                          >
                            {pickedGame.platform}
                          </span>
                          <span className="text-xs font-semibold text-[var(--iisu-muted)]">
                            {pickedGame.edition}
                          </span>
                        </div>
                        <p className="text-base font-extrabold leading-tight line-clamp-2">
                          {pickedGame.title}
                        </p>
                        <div className="flex flex-wrap gap-2 pt-0.5">
                          <button
                            onClick={pickRandomGame}
                            disabled={isRolling}
                            className="px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#ff4fd8] via-[#8b5cf6] to-[#38bdf8] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Dices className="h-3.5 w-3.5" />
                            {isRolling ? "Sorteando..." : "Sortear outro"}
                          </button>
                          <button
                            onClick={() => setDetailItem(pickedGame)}
                            className="iisu-glass-pill px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer"
                          >
                            Ver ficha
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={pickRandomGame}
                      disabled={isRolling}
                      className="w-full md:w-auto px-7 py-4 rounded-2xl bg-gradient-to-r from-[#ff4fd8] via-[#8b5cf6] to-[#38bdf8] hover:opacity-95 active:scale-[0.98] transition text-white font-extrabold text-sm inline-flex items-center justify-center gap-2.5 shadow-lg cursor-pointer shrink-0"
                    >
                      <Dices className="h-5 w-5" />
                      Sortear jogo para jogar
                    </button>
                  )}
                </div>
              </div>

              {/* LINHA 3: 3 Cards alinhados perfeitamente (4 + 4 + 4 = 12 cols) */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <button
                  onClick={() => {
                    setLibraryStage("consoles");
                    setView("library");
                  }}
                  className="iisu-glass-pill rounded-[24px] p-5 flex items-center gap-4 text-left cursor-pointer"
                >
                  <span className="h-14 w-14 rounded-2xl bg-gradient-to-br from-[#22c55e] to-[#0ea5e9] flex items-center justify-center text-white shadow-md shrink-0">
                    <Library className="h-6 w-6" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-base font-extrabold leading-tight">
                      Biblioteca
                    </p>
                    <p className="text-xs sm:text-sm text-[var(--iisu-muted)] mt-0.5">
                      {collection.length}{" "}
                      {collection.length === 1 ? "item salvo" : "itens salvos"}{" "}
                      por console
                    </p>
                  </div>
                </button>

                <button
                  onClick={() => setView("wishlist")}
                  className="iisu-glass-pill rounded-[24px] p-5 flex items-center gap-4 text-left cursor-pointer"
                >
                  <span className="h-14 w-14 rounded-2xl bg-gradient-to-br from-[#fb7185] to-[#e11d48] flex items-center justify-center text-white shadow-md shrink-0">
                    <Heart className="h-6 w-6" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-base font-extrabold leading-tight">
                      Lista de Desejos
                    </p>
                    <p className="text-xs sm:text-sm text-[var(--iisu-muted)] mt-0.5">
                      {wishlist.length}{" "}
                      {wishlist.length === 1
                        ? "jogo favoritado"
                        : "jogos favoritados"}
                    </p>
                  </div>
                </button>

                <button
                  onClick={() => setView("catalog")}
                  className="iisu-glass-pill rounded-[24px] p-5 flex items-center gap-4 text-left cursor-pointer"
                >
                  <span className="h-14 w-14 rounded-2xl bg-gradient-to-br from-[#c084fc] to-[#7c3aed] flex items-center justify-center text-white shadow-md shrink-0">
                    <Database className="h-6 w-6" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-base font-extrabold leading-tight">
                      Database Global
                    </p>
                    <p className="text-xs sm:text-sm text-[var(--iisu-muted)] mt-0.5">
                      {(editionsCount || catalogCount).toLocaleString("pt-BR")}{" "}
                      edições catalogadas
                    </p>
                  </div>
                </button>
              </div>
            </div>

            {/* Bolinhas indicadoras estilo iiSU */}
            <div className="flex justify-center">
              <div className="iisu-glass-pill rounded-full px-3.5 py-1.5 flex items-center gap-2">
                <button
                  onClick={() => setView("home")}
                  aria-label="Início"
                  className="h-2.5 w-2.5 rounded-full bg-[#22c55e] cursor-pointer"
                />
                <button
                  onClick={() => {
                    setLibraryStage("consoles");
                    setView("library");
                  }}
                  aria-label="Biblioteca"
                  className="h-2 w-2 rounded-full bg-[#64748b]/50 hover:bg-[#8b5cf6] cursor-pointer"
                />
                <button
                  onClick={() => setView("wishlist")}
                  aria-label="Lista de Desejos"
                  className="h-2 w-2 rounded-full bg-[#64748b]/50 hover:bg-[#ec4899] cursor-pointer"
                />
                <button
                  onClick={() => setView("catalog")}
                  aria-label="Database"
                  className="h-2 w-2 rounded-full bg-[#64748b]/50 hover:bg-[#38bdf8] cursor-pointer"
                />
              </div>
            </div>
          </section>
        ) : view === "library" ? (
          libraryStage === "consoles" ? (
            /* ==================== BIBLIOTECA ETAPA 1: CONSOLES (Print 1 do usuário) ==================== */
            <section className="max-w-5xl w-full mx-auto flex flex-col md:flex-row items-center gap-8 md:gap-12 py-4">
              {/* Coluna Vertical de Quadrados das Plataformas com Ícones 1:1 */}
              <div className="flex flex-row md:flex-col items-center gap-4 overflow-x-auto md:overflow-visible max-w-full pb-2 md:pb-0">
                {consoleRail.map((group, idx) => {
                  const isActive = idx === activeRailIdx;
                  const dist = Math.abs(idx - activeRailIdx);
                  const hiddenFarDesktop = dist > 2 ? "md:hidden" : "";

                  return (
                    <button
                      key={group.platform}
                      onClick={() => {
                        if (isActive) {
                          setSelectedGameIdx(0);
                          setLibraryStage("games");
                        } else {
                          setSelectedPlatformTab(group.platform);
                          setSelectedGameIdx(0);
                        }
                      }}
                      className={`rounded-[28px] transition-all cursor-pointer shrink-0 ${hiddenFarDesktop} ${
                        isActive
                          ? "w-44 h-44 sm:w-56 sm:h-56 iisu-ring"
                          : "w-24 h-24 sm:w-28 sm:h-28 iisu-ring-subtle opacity-65 hover:opacity-100"
                      }`}
                    >
                      <div className="h-full w-full rounded-[24px] bg-[var(--iisu-glass-strong)] flex flex-col items-center justify-center gap-2 relative overflow-hidden p-3">
                        <div
                          className={`absolute inset-0 bg-gradient-to-br ${group.visual.gradient} opacity-15`}
                        />
                        <ConsoleIcon
                          platform={group.platform}
                          className={`relative ${
                            isActive
                              ? "h-24 w-24 sm:h-28 sm:w-28"
                              : "h-12 w-12 sm:h-14 sm:w-14"
                          }`}
                        />
                        <span
                          className={`relative font-bold text-[var(--iisu-muted)] ${
                            isActive ? "text-xs" : "text-[10px]"
                          }`}
                        >
                          {group.count} {group.count === 1 ? "item" : "itens"}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Direita: Nome Grande da Plataforma + Total Games + Botões */}
              <div className="flex-1 text-center md:text-left space-y-4">
                <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight">
                  {activeConsoleEntry.label}
                </h1>
                <div>
                  <StatPill
                    label="Total Games"
                    value={String(activeConsoleEntry.count)}
                  />
                </div>
                <div className="pt-2 flex flex-wrap justify-center md:justify-start gap-3">
                  {authEnabled && !currentUser && (
                    <button
                      type="button"
                      onClick={() => openAuthModal("signup", "Crie sua conta grátis para guardar e organizar sua biblioteca pessoal na nuvem.")}
                      className="rounded-full px-5 py-2.5 text-sm font-extrabold text-white bg-gradient-to-r from-[#6366f1] to-[#ec4899] shadow-md hover:brightness-110 cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <LogIn className="h-4 w-4" />
                      Entrar / Criar conta
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setSelectedGameIdx(0);
                      setLibraryStage("games");
                    }}
                    className="iisu-glass-pill rounded-full px-5 py-2.5 text-sm font-bold cursor-pointer"
                  >
                    Abrir jogos de {activeConsoleEntry.short}
                  </button>
                  <button
                    onClick={() => openScannerModal(false)}
                    className="rounded-full px-5 py-2.5 text-sm font-bold text-white bg-gradient-to-r from-[#8b5cf6] to-[#38bdf8] shadow-md hover:opacity-95 cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Camera className="h-4 w-4" />+ Escanear Jogo
                  </button>
                  <button
                    onClick={() => openScannerModal(true)}
                    className="iisu-glass-pill rounded-full px-5 py-2.5 text-sm font-bold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Plus className="h-4 w-4 text-[#4ade80]" />
                    Buscar pelo Nome
                  </button>
                </div>
              </div>
            </section>
          ) : (
            /* ==================== BIBLIOTECA ETAPA 2: CARROSSEL HORIZONTAL DE JOGOS ==================== */
            <section className="max-w-6xl w-full mx-auto flex flex-col gap-6 py-2">
              {/* Barra superior: Quadrado da plataforma para voltar + Busca e Filtros */}
              <div className="flex flex-wrap items-center justify-between gap-4">
                <button
                  onClick={() => setLibraryStage("consoles")}
                  title="Voltar para plataformas"
                  className="iisu-glass-pill rounded-[22px] pl-2.5 pr-4 py-2 flex items-center gap-3 hover:border-[#8b5cf6] cursor-pointer shrink-0"
                >
                  <span className="h-12 w-12 rounded-xl bg-[var(--iisu-bg)]/80 border border-[var(--iisu-border)] flex items-center justify-center p-1.5">
                    <ConsoleIcon
                      platform={activeConsoleEntry.platform}
                      className="h-9 w-9"
                    />
                  </span>
                  <div className="text-left leading-tight">
                    <span className="text-xs font-extrabold block">
                      {activeConsoleEntry.label}
                    </span>
                    <span className="text-[11px] font-bold text-[var(--iisu-muted)] inline-flex items-center gap-1">
                      <ArrowLeft className="h-3 w-3" />
                      Plataformas ({visibleItems.length})
                    </span>
                  </div>
                </button>

                <div className="iisu-glass-pill rounded-full p-1.5 flex-1 min-w-[240px] max-w-xl flex flex-wrap items-center gap-1.5">
                  <div className="relative flex-1 min-w-[140px]">
                    <Search className="h-3.5 w-3.5 text-[var(--iisu-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setSelectedGameIdx(0);
                      }}
                      placeholder="Filtrar título..."
                      className="w-full pl-8 pr-2 py-1 bg-transparent outline-none text-xs font-semibold"
                    />
                  </div>
                  <FilterChip
                    active={sealedFilter === "ALL"}
                    label="Todos"
                    onClick={() => {
                      setSealedFilter("ALL");
                      setSelectedGameIdx(0);
                    }}
                  />
                  <FilterChip
                    active={sealedFilter === "OPEN"}
                    label="Abertos"
                    onClick={() => {
                      setSealedFilter("OPEN");
                      setSelectedGameIdx(0);
                    }}
                  />
                  <FilterChip
                    active={sealedFilter === "SEALED"}
                    label="Lacrados"
                    onClick={() => {
                      setSealedFilter("SEALED");
                      setSelectedGameIdx(0);
                    }}
                  />
                </div>
              </div>

              {visibleItems.length === 0 ? (
                <div className="w-full iisu-glass-tray rounded-[30px] p-10 text-center space-y-4">
                  <p className="text-lg font-bold">
                    Nenhum jogo salvo em {activeConsoleEntry.label} com esse
                    filtro.
                  </p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {sealedFilter !== "ALL" || searchQuery ? (
                      <button
                        onClick={() => {
                          setSealedFilter("ALL");
                          setSearchQuery("");
                        }}
                        className="iisu-glass-pill px-5 py-2 rounded-full text-xs font-bold cursor-pointer"
                      >
                        Limpar filtros
                      </button>
                    ) : null}
                    <button
                      onClick={() => openScannerModal(false)}
                      className="px-5 py-2 rounded-full bg-gradient-to-r from-[#2563eb] to-[#7c3aed] text-white text-xs font-bold cursor-pointer"
                    >
                      + Escanear Foto
                    </button>
                    <button
                      onClick={() => openScannerModal(true)}
                      className="iisu-glass-pill px-5 py-2 rounded-full text-xs font-bold cursor-pointer"
                    >
                      Adicionar Manual
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Carrossel Horizontal de Jogos (capas proporcionais lado a lado) */}
                  <div className="relative flex items-center justify-center gap-3 sm:gap-5 py-2">
                    <button
                      onClick={() =>
                        setSelectedGameIdx(
                          (i) =>
                            (i - 1 + visibleItems.length) % visibleItems.length
                        )
                      }
                      disabled={visibleItems.length <= 1}
                      aria-label="Jogo anterior"
                      className="iisu-glass-pill h-10 w-10 sm:h-11 sm:w-11 rounded-full flex items-center justify-center disabled:opacity-30 cursor-pointer shrink-0"
                    >
                      <ChevronLeft className="h-5 w-5" />
                    </button>

                    <div className="flex items-center justify-center gap-3 sm:gap-5 overflow-x-auto py-2 px-2">
                      {visibleItems.map((item, idx) => {
                        const isActive = idx === safeGameIdx;
                        const dist = Math.abs(idx - safeGameIdx);
                        if (dist > 2) return null;
                        const visual = getPlatformVisual(item.platform);
                        const isLandscape =
                          getItemOrientation(item.platform, item.item_type) ===
                          "landscape";
                        const sizeClass = isActive
                          ? isLandscape
                            ? "w-64 h-48 sm:w-80 sm:h-60"
                            : "w-48 h-64 sm:w-56 sm:h-76"
                          : isLandscape
                            ? "w-36 h-28 sm:w-44 sm:h-34"
                            : "w-28 h-38 sm:w-32 sm:h-44";
                        const coverSrc =
                          item.cover_url || item.user_photo_url || "";

                        return (
                          <button
                            key={item.id}
                            onClick={() => {
                              if (isActive) {
                                setDetailItem(item);
                              } else {
                                setSelectedGameIdx(idx);
                              }
                            }}
                            className={`rounded-[26px] transition-all cursor-pointer shrink-0 ${sizeClass} ${
                              isActive
                                ? "iisu-ring"
                                : "iisu-ring-subtle opacity-65 hover:opacity-100"
                            }`}
                          >
                            <div className="h-full w-full rounded-[22px] overflow-hidden bg-[#07090f] flex flex-col relative">
                              <span
                                style={{ backgroundColor: visual.badgeBg }}
                                className="absolute top-2.5 left-2.5 z-10 px-2 py-0.5 rounded-md text-[10px] font-extrabold text-white shadow"
                              >
                                {visual.short}
                              </span>

                              {item.is_sealed && (
                                <span className="absolute top-2.5 right-2.5 z-10 px-2 py-0.5 rounded-full bg-[#f59e0b] text-[#0b0e15] text-[9px] font-extrabold inline-flex items-center gap-1 shadow">
                                  <Lock className="h-2.5 w-2.5" />
                                  Lacrado
                                </span>
                              )}

                              <div className="flex-1 w-full flex items-center justify-center p-1.5 overflow-hidden">
                                {coverSrc ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={coverSrc}
                                    alt={item.title}
                                    className="h-full w-full object-contain rounded-lg"
                                  />
                                ) : (
                                  <ConsoleIcon
                                    platform={item.platform}
                                    className={
                                      isActive ? "h-16 w-16" : "h-10 w-10"
                                    }
                                  />
                                )}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <button
                      onClick={() =>
                        setSelectedGameIdx((i) => (i + 1) % visibleItems.length)
                      }
                      disabled={visibleItems.length <= 1}
                      aria-label="Próximo jogo"
                      className="iisu-glass-pill h-10 w-10 sm:h-11 sm:w-11 rounded-full flex items-center justify-center disabled:opacity-30 cursor-pointer shrink-0"
                    >
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  </div>

                  {/* Painel de informações do jogo selecionado abaixo do carrossel */}
                  {activeItem && (
                    <div className="iisu-glass-tray rounded-[28px] p-5 sm:p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                      <div className="space-y-3 min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight leading-tight">
                            {activeItem.title}
                          </h2>
                          <span className="text-xs font-bold text-[var(--iisu-muted)]">
                            ({safeGameIdx + 1} de {visibleItems.length})
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-2">
                          <StatPill label="Edição" value={activeItem.edition} />
                          <StatPill label="Região" value={activeItem.region} />
                          <StatPill
                            label="Lacre"
                            value={activeItem.is_sealed ? "Lacrado" : "Aberto"}
                          />
                          {activeItem.release_year && (
                            <StatPill
                              label="Ano"
                              value={String(activeItem.release_year)}
                            />
                          )}
                        </div>

                        <p className="text-xs text-[var(--iisu-muted)]">
                          <strong className="text-[var(--iisu-ink)]">
                            {activeItem.condition}
                          </strong>
                          {activeItem.notes ? ` • ${activeItem.notes}` : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          onClick={() => setDetailItem(activeItem)}
                          className="px-4 py-2 rounded-full bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-xs font-extrabold cursor-pointer"
                        >
                          Ver ficha completa
                        </button>
                        <button
                          onClick={() => handleToggleSealed(activeItem)}
                          disabled={updatingSealId === activeItem.id}
                          className="iisu-glass-pill px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {activeItem.is_sealed ? (
                            <>
                              <LockOpen className="h-3.5 w-3.5 text-[#4ade80]" />
                              Marcar como Aberto
                            </>
                          ) : (
                            <>
                              <Lock className="h-3.5 w-3.5 text-[#fbbf24]" />
                              Marcar como Lacrado
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          )
        ) : view === "wishlist" ? (
          /* ==================== VIEW 3: LISTA DE DESEJOS ==================== */
          <section className="iisu-glass-tray rounded-[30px] overflow-hidden">
            <div className="p-5 border-b border-[var(--iisu-border)] flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-xl font-extrabold flex items-center gap-2">
                  <Heart className="h-5 w-5 text-[#fb7185] fill-[#fb7185]" />
                  Lista de Desejos ({wishlist.length})
                </h2>
                <p className="text-xs text-[var(--iisu-muted)]">
                  Jogos favoritados na Database que você ainda quer colecionar.
                </p>
              </div>
              <button
                onClick={() => setView("catalog")}
                className="iisu-glass-pill px-4 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Database className="h-3.5 w-3.5 text-[#a78bfa]" />
                Explorar Database
              </button>
            </div>

            {wishlist.length === 0 ? (
              <div className="p-12 text-center space-y-3">
                <Heart className="h-10 w-10 text-[#fb7185]/60 mx-auto" />
                {authEnabled && !currentUser ? (
                  <>
                    <p className="text-sm font-bold">
                      Entre na sua conta para criar sua Lista de Desejos.
                    </p>
                    <p className="text-xs text-[var(--iisu-muted)]">
                      Cada usuário tem sua própria lista salva na nuvem.
                    </p>
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <button
                        onClick={() => openAuthModal("signup", "Crie sua conta grátis para favoritar jogos que você quer colecionar.")}
                        className="px-5 py-2 rounded-full bg-gradient-to-r from-[#ec4899] to-[#8b5cf6] text-white text-xs font-extrabold cursor-pointer"
                      >
                        Entrar / Criar conta
                      </button>
                      <button
                        onClick={() => setView("catalog")}
                        className="iisu-glass-pill px-5 py-2 rounded-full text-xs font-bold cursor-pointer"
                      >
                        Explorar Database
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-bold">
                      Sua lista de desejos ainda está vazia.
                    </p>
                    <p className="text-xs text-[var(--iisu-muted)]">
                      Abra a aba <strong>Database</strong> e clique em{" "}
                      <strong>Favoritar</strong> nos jogos que deseja comprar.
                    </p>
                    <button
                      onClick={() => setView("catalog")}
                      className="px-5 py-2 rounded-full bg-gradient-to-r from-[#ec4899] to-[#8b5cf6] text-white text-xs font-extrabold cursor-pointer"
                    >
                      Ir para Database
                    </button>
                  </>
                )}
              </div>
            ) : (
              <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                {wishlist.map((w) => (
                  <div
                    key={w.id}
                    className="rounded-2xl border border-[var(--iisu-border)] bg-[var(--iisu-glass)] p-3.5 flex gap-3.5 items-start"
                  >
                    <EditionThumb
                      url={w.cover_url}
                      title={w.title}
                      platform={w.platform}
                    />
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <p className="text-sm font-extrabold leading-tight line-clamp-2">
                        {w.title}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        <span
                          style={{
                            backgroundColor: getPlatformVisual(w.platform)
                              .badgeBg,
                          }}
                          className="px-2 py-0.5 rounded-full text-[10px] font-extrabold text-white"
                        >
                          {w.platform}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-[#4f46e5] text-white text-[10px] font-extrabold">
                          {w.edition_label}
                        </span>
                        {w.serial_code && (
                          <span className="px-2 py-0.5 rounded-full bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-[10px] font-bold">
                            {w.serial_code}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[var(--iisu-muted)] truncate">
                        {w.region}
                        {w.release_year ? ` • ${w.release_year}` : ""}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <button
                          onClick={() => openAcquireWishlistItem(w)}
                          className="px-3 py-1 rounded-full bg-[#16a34a] hover:bg-[#15803d] text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="h-3 w-3" />
                          Consegui! Mover p/ Biblioteca
                        </button>
                        <button
                          onClick={() => handleRemoveWishlist(w.id)}
                          title="Remover da lista de desejos"
                          className="iisu-glass-pill px-2.5 py-1 rounded-full text-[11px] font-bold text-[#fb7185] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : (
          /* ==================== VIEW 4: DATABASE PS3 (COM BOTÃO FAVORITAR) ==================== */
          <section className="iisu-glass-tray rounded-[28px] overflow-hidden">
            <div className="p-5 border-b border-[var(--iisu-border)] space-y-4">
              <div>
                <h2 className="text-lg font-extrabold">
                  Database de Mídia Física (
                  {catalogCount.toLocaleString("pt-BR")} jogos •{" "}
                  {editionsCount.toLocaleString("pt-BR")} variações)
                </h2>
                <p className="text-xs text-[var(--iisu-muted)]">
                  Catálogo multiplataforma com seriais, regiões e edições
                  oficiais. Adicione à Biblioteca ou clique em{" "}
                  <strong>Favoritar</strong> para a Lista de Desejos.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-4 relative">
                  <Search className="h-4 w-4 text-[var(--iisu-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    value={editionsQuery}
                    onChange={(e) => {
                      setEditionsQuery(e.target.value);
                      setEditionsPage(1);
                    }}
                    placeholder="Nome ou serial (ex: SLUS, Mario, God of War)..."
                    className="w-full pl-9 pr-3 py-2 rounded-full bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] focus:border-[#8b5cf6] outline-none text-xs font-semibold"
                  />
                </div>

                <select
                  value={dbPlatformFilter}
                  onChange={(e) => {
                    setDbPlatformFilter(e.target.value);
                    setEditionsPage(1);
                  }}
                  className="sm:col-span-3 px-3.5 py-2 rounded-full bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-xs font-bold"
                >
                  <option value="ALL">Todas as plataformas</option>
                  {DATABASE_PLATFORMS.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>

                <select
                  value={editionFilter}
                  onChange={(e) => {
                    setEditionFilter(e.target.value);
                    setEditionsPage(1);
                  }}
                  className="sm:col-span-3 px-3.5 py-2 rounded-full bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-xs font-bold"
                >
                  <option value="ALL">Todas as edições</option>
                  {EDITION_FILTERS.map((ed) => (
                    <option key={ed} value={ed}>
                      {ed}
                    </option>
                  ))}
                </select>

                <select
                  value={regionFilter}
                  onChange={(e) => {
                    setRegionFilter(e.target.value);
                    setEditionsPage(1);
                  }}
                  className="sm:col-span-2 px-3.5 py-2 rounded-full bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-xs font-bold"
                >
                  <option value="ALL">Regiões</option>
                  {REGION_FILTERS.map((reg) => (
                    <option key={reg} value={reg}>
                      {reg}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {loadingEditions ? (
              <div className="p-12 text-center text-sm text-[var(--iisu-muted)] flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[#8b5cf6]" />
                Consultando edições...
              </div>
            ) : editions.length === 0 ? (
              <div className="p-12 text-center text-sm text-[var(--iisu-muted)]">
                Nenhuma variação encontrada com esse filtro.
              </div>
            ) : (
              <div className="p-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {editions.map((ed) => {
                    const wKey = wishlistKey(ed);
                    const isFavorited = wishlistKeys.has(wKey);
                    const isToggling = togglingWishlistKey === wKey;

                    return (
                      <div
                        key={ed.id}
                        className="rounded-2xl border border-[var(--iisu-border)] bg-[var(--iisu-glass)] p-3 flex gap-3 items-start"
                      >
                        <EditionThumb
                          url={ed.cover_url}
                          title={ed.title}
                          platform={ed.platform}
                        />
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <p className="text-sm font-extrabold leading-tight line-clamp-2">
                            {ed.title}
                          </p>
                          <div className="flex flex-wrap gap-1">
                            <span
                              style={{
                                backgroundColor: getPlatformVisual(ed.platform)
                                  .badgeBg,
                              }}
                              className="px-2 py-0.5 rounded-full text-[10px] font-extrabold text-white"
                            >
                              {ed.platform}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-[#4f46e5] text-white text-[10px] font-extrabold">
                              {ed.edition_label}
                            </span>
                            {ed.serial_code && (
                              <span className="px-2 py-0.5 rounded-full bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-[10px] font-bold">
                                {ed.serial_code}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[var(--iisu-muted)] truncate">
                            {ed.region}
                            {ed.release_year ? ` • ${ed.release_year}` : ""}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <button
                              onClick={() => openFromEdition(ed)}
                              className="px-2.5 py-1 rounded-full bg-[#16a34a] hover:bg-[#15803d] text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Plus className="h-3 w-3" />
                              Biblioteca
                            </button>
                            <button
                              onClick={() => handleToggleWishlist(ed)}
                              disabled={isToggling}
                              className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1 transition cursor-pointer ${
                                isFavorited
                                  ? "bg-[#e11d48] text-white shadow-sm"
                                  : "iisu-glass-pill text-[#fb7185]"
                              }`}
                            >
                              <Heart
                                className={`h-3 w-3 ${
                                  isFavorited ? "fill-white" : ""
                                }`}
                              />
                              {isFavorited ? "Favoritado" : "Favoritar"}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between pt-2 border-t border-[var(--iisu-border)] text-xs font-bold">
                  <span className="text-[var(--iisu-muted)]">
                    Mostrando {(editionsPage - 1) * 24 + 1}–
                    {Math.min(editionsPage * 24, editionsTotal)} de{" "}
                    {editionsTotal.toLocaleString("pt-BR")} resultados
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={editionsPage <= 1}
                      onClick={() => setEditionsPage((p) => Math.max(1, p - 1))}
                      className="iisu-glass-pill px-3.5 py-1.5 rounded-full disabled:opacity-40 cursor-pointer"
                    >
                      Anterior
                    </button>
                    <button
                      disabled={editionsPage * 24 >= editionsTotal}
                      onClick={() => setEditionsPage((p) => p + 1)}
                      className="iisu-glass-pill px-3.5 py-1.5 rounded-full disabled:opacity-40 cursor-pointer"
                    >
                      Próxima
                    </button>
                  </div>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {/* ==================== BOTTOM BAR (Botões individuais, sem CSV) ==================== */}
      <footer className="max-w-7xl w-full mx-auto flex flex-wrap items-center justify-between gap-3 pt-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => openScannerModal(false)}
            className="iisu-glass-pill rounded-full px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Camera className="h-3.5 w-3.5 text-[#a78bfa]" />
            Escanear Foto
          </button>

          <button
            onClick={() => openScannerModal(true)}
            className="iisu-glass-pill rounded-full px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 text-[#4ade80]" />
            Buscar pelo Nome
          </button>
        </div>

        <span className="text-[11px] font-medium text-[var(--iisu-muted)] hidden sm:inline">
          Kase • Metadados via{" "}
          <a
            href="https://www.wikidata.org"
            target="_blank"
            rel="noreferrer"
            className="text-[#60a5fa] hover:underline"
          >
            Wikidata (CC0)
          </a>
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {view !== "home" && (
            <button
              onClick={() => setView("home")}
              className="iisu-glass-pill rounded-full px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Início
            </button>
          )}
          <button
            onClick={() => setView("wishlist")}
            className="iisu-glass-pill rounded-full px-4 py-2 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Heart className="h-3.5 w-3.5 text-[#fb7185]" />
            Desejos ({wishlist.length})
          </button>
        </div>
      </footer>

      {/* ==================== MODAL: SCANNER + CADASTRO MANUAL ==================== */}
      {scannerOpen && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="iisu-glass-modal rounded-[30px] max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden p-5 sm:p-6 gap-4">
            <div className="flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/logo.jpg"
                  alt="Kase"
                  className="h-9 w-9 rounded-xl object-cover"
                />
                <div>
                  <h3 className="text-lg font-extrabold">Catalogar no Kase</h3>
                  <p className="text-xs text-[var(--iisu-muted)]">
                    Scanner gratuito no navegador: Código de Barras + OCR + CLIP Visual + IA WebGPU
                  </p>
                </div>
              </div>
              <button
                onClick={closeScannerModal}
                className="iisu-glass-pill h-9 w-9 rounded-full flex items-center justify-center cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-5 overflow-y-auto pr-1 flex-1 min-h-0">
              {errorMsg && (
                <div className="md:col-span-12 rounded-2xl px-4 py-3 border border-[#ef4444]/60 bg-[#450a0a]/85 text-[#fecaca] text-xs flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className="md:col-span-5 flex flex-col gap-3">
                <div className="iisu-glass-pill rounded-full p-1 grid grid-cols-2 gap-1 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => {
                      setScanMode("single");
                      setBatchCandidates([]);
                    }}
                    className={`py-1.5 px-3 rounded-full transition cursor-pointer ${
                      scanMode === "single"
                        ? "bg-gradient-to-r from-[#8b5cf6] to-[#38bdf8] text-white shadow"
                        : "text-[var(--iisu-muted)] hover:text-[var(--iisu-fg)]"
                    }`}
                  >
                    1 Item / Lombada
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setScanMode("batch");
                      setShowForm(false);
                    }}
                    className={`py-1.5 px-3 rounded-full transition cursor-pointer ${
                      scanMode === "batch"
                        ? "bg-gradient-to-r from-[#ff4fd8] to-[#8b5cf6] text-white shadow"
                        : "text-[var(--iisu-muted)] hover:text-[var(--iisu-fg)]"
                    }`}
                  >
                    Vários / Estante
                  </button>
                </div>

                {cameraActive ? (
                  <div className="rounded-2xl border border-[#8b5cf6] bg-black overflow-hidden relative">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      className="w-full max-h-56 object-cover"
                    />
                    <div className="p-2.5 flex items-center justify-between gap-2 bg-[var(--iisu-bg)]/90">
                      <button
                        type="button"
                        onClick={stopCamera}
                        className="iisu-glass-pill px-3 py-1.5 rounded-full text-xs font-bold cursor-pointer"
                      >
                        Fechar câmera
                      </button>
                      <button
                        type="button"
                        onClick={captureCameraFrame}
                        className="px-4 py-1.5 rounded-full bg-[#38bdf8] text-[#050816] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Camera className="h-3.5 w-3.5" />
                        Capturar foto
                      </button>
                    </div>
                  </div>
                ) : (
                  <label
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const f = e.dataTransfer.files?.[0] ?? null;
                      if (f) handleFileChange(f);
                    }}
                    className="border-2 border-dashed border-[var(--iisu-border)] hover:border-[#8b5cf6] rounded-2xl p-5 flex flex-col items-center justify-center text-center cursor-pointer bg-[var(--iisu-bg)]/50 min-h-[200px]"
                  >
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) =>
                        handleFileChange(e.target.files?.[0] ?? null)
                      }
                    />
                    {previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={previewUrl}
                        alt="Prévia da foto"
                        className="max-h-48 rounded-xl object-contain"
                      />
                    ) : (
                      <>
                        <Upload className="h-8 w-8 text-[#8b5cf6] mb-2" />
                        <span className="text-sm font-bold">
                          Clique ou arraste a foto aqui
                        </span>
                        <span className="text-xs text-[var(--iisu-muted)] mt-1">
                          Capa frontal, lombada (serial) ou código de barras
                        </span>
                      </>
                    )}
                  </label>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => (cameraActive ? captureCameraFrame() : startCamera())}
                    className="iisu-glass-pill px-3.5 py-2.5 rounded-full text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Video className="h-3.5 w-3.5 text-[#38bdf8]" />
                    {cameraActive ? "Capturar" : "Câmera"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleScan(false)}
                    disabled={!selectedFile || scanning}
                    className="flex-1 py-2.5 px-4 rounded-full bg-gradient-to-r from-[#ff4fd8] via-[#8b5cf6] to-[#38bdf8] hover:opacity-95 disabled:opacity-45 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer shadow-lg"
                  >
                    {scanning ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Analisando...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        {scanMode === "batch" ? "Identificar Vários Jogos" : "Identificar Foto"}
                      </>
                    )}
                  </button>
                </div>

                {scanning && scanStatus && (
                  <div className="p-2.5 rounded-2xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold">
                      <span className="truncate text-[var(--iisu-fg)]">{scanStatus}</span>
                      {scanPercent !== null && (
                        <span className="text-[#38bdf8] font-bold ml-2">{scanPercent}%</span>
                      )}
                    </div>
                    {scanPercent !== null && (
                      <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-[#ff4fd8] via-[#8b5cf6] to-[#38bdf8] transition-all"
                          style={{ width: `${Math.min(100, Math.max(5, scanPercent))}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                  <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--iisu-muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useWebGpuVlm}
                      onChange={(e) => setUseWebGpuVlm(e.target.checked)}
                      disabled={!webGpuAvailable}
                      className="h-3.5 w-3.5 accent-[#8b5cf6]"
                    />
                    <span>
                      {webGpuAvailable
                        ? "Refinar com IA WebGPU (SmolVLM)"
                        : "WebGPU indisponível (usando Barcode + OCR + CLIP)"}
                    </span>
                  </label>
                  {selectedFile && !scanning && webGpuAvailable && (
                    <button
                      type="button"
                      onClick={() => handleScan(true)}
                      className="text-[11px] font-bold text-[#38bdf8] hover:underline cursor-pointer"
                    >
                      Forçar IA WebGPU
                    </button>
                  )}
                </div>
              </div>

              <div className="md:col-span-7">
                {scanMode === "batch" && batchCandidates.length > 0 && !showForm ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--iisu-muted)]">
                          Encontrados na Foto ({batchCandidates.length})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const allChecked = batchCandidates.every((c) => c.selected);
                          setBatchCandidates((prev) =>
                            prev.map((c) => ({ ...c, selected: !allChecked }))
                          );
                        }}
                        className="iisu-glass-pill px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer"
                      >
                        {batchCandidates.every((c) => c.selected)
                          ? "Desmarcar todos"
                          : "Marcar todos"}
                      </button>
                    </div>

                    <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                      {batchCandidates.map((cand) => (
                        <div
                          key={cand.key}
                          className={`p-2.5 rounded-2xl border transition flex items-center gap-3 ${
                            cand.selected
                              ? "bg-[#8b5cf6]/10 border-[#8b5cf6]/50"
                              : "bg-[var(--iisu-bg)]/40 border-[var(--iisu-border)] opacity-65"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={cand.selected}
                            onChange={(e) =>
                              setBatchCandidates((prev) =>
                                prev.map((c) =>
                                  c.key === cand.key
                                    ? { ...c, selected: e.target.checked }
                                    : c
                                )
                              )
                            }
                            className="h-4 w-4 accent-[#8b5cf6] shrink-0 cursor-pointer"
                          />
                          <div className="h-12 w-10 rounded-lg bg-[#07090f] border border-[var(--iisu-border)] flex items-center justify-center overflow-hidden relative shrink-0">
                            <ConsoleIcon platform={cand.platform} className="h-5 w-5 opacity-70" />
                            {cand.cover_url && (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={cand.cover_url}
                                alt={cand.title}
                                onError={(e) => {
                                  e.currentTarget.style.display = "none";
                                }}
                                className="absolute inset-0 h-full w-full object-contain"
                              />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-extrabold truncate">{cand.title}</p>
                            <p className="text-[11px] text-[var(--iisu-muted)] truncate">
                              {cand.platform} • {cand.edition} • {Math.round(cand.confidence * 100)}% ({cand.matched_via})
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              skipSuggestForTitle.current = cand.title;
                              setMatchedInOwnDb(true);
                              setDraft({
                                ...EMPTY_DRAFT,
                                title: cand.title,
                                platform: cand.platform,
                                item_type: cand.item_type,
                                edition: cand.edition,
                                region: cand.region,
                                cover_url: cand.cover_url || "",
                                release_year: cand.release_year ? String(cand.release_year) : "",
                                genres: cand.genres,
                                publisher: cand.publisher || "",
                                wikidata_id: cand.wikidata_id,
                                barcode: cand.barcode || "",
                                notes: cand.serial_code ? `Serial: ${cand.serial_code}` : "",
                                ai_confidence: cand.confidence,
                              });
                              setShowForm(true);
                            }}
                            className="iisu-glass-pill px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0 cursor-pointer"
                          >
                            Editar
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="sticky bottom-0 z-10 bg-[var(--iisu-surface)]/95 backdrop-blur-md flex justify-end gap-2 pt-2.5 pb-1 border-t border-[var(--iisu-border)]">
                      <button
                        type="button"
                        onClick={closeScannerModal}
                        className="iisu-glass-pill px-4 py-2 rounded-full text-xs font-bold cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={savingBatch || batchCandidates.every((c) => !c.selected)}
                        onClick={handleSaveBatch}
                        className="px-5 py-2 rounded-full bg-[#16a34a] hover:bg-[#15803d] disabled:opacity-50 text-xs font-extrabold text-white inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
                      >
                        {savingBatch && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Salvar Selecionados ({batchCandidates.filter((c) => c.selected).length})
                      </button>
                    </div>
                  </div>
                ) : !showForm ? (
                  <div className="h-full rounded-2xl bg-[var(--iisu-bg)]/50 border border-[var(--iisu-border)] p-6 flex flex-col items-center justify-center text-center gap-2">
                    <HardDrive className="h-9 w-9 text-[var(--iisu-muted)]" />
                    <p className="font-bold text-sm">
                      Envie uma foto à esquerda para preencher automaticamente
                    </p>
                    <button
                      type="button"
                      onClick={() => setShowForm(true)}
                      className="mt-2 iisu-glass-pill px-4 py-1.5 rounded-full text-xs font-bold cursor-pointer"
                    >
                      Ou digitar manualmente
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSave} className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-extrabold uppercase tracking-wider text-[var(--iisu-muted)]">
                        Confirmar Ficha
                      </span>
                      <div className="flex items-center gap-1.5 text-[11px] font-bold">
                        {matchedInOwnDb && (
                          <span className="px-2 py-0.5 rounded-full bg-[#14532d] text-[#86efac]">
                            No Catálogo Kase
                          </span>
                        )}
                        {draft.ai_confidence !== null && (
                          <span className="px-2 py-0.5 rounded-full bg-[#3b1d6a] text-[#ddd6fe]">
                            IA {Math.round(draft.ai_confidence * 100)}%
                          </span>
                        )}
                      </div>
                    </div>

                    {visualCandidates.length > 0 && (
                      <div className="p-2.5 rounded-xl bg-[var(--iisu-bg)]/50 border border-[var(--iisu-border)]">
                        <p className="text-[11px] font-bold text-[var(--iisu-muted)] mb-1.5">
                          Capas parecidas no banco (Match Visual CLIP — clique para selecionar):
                        </p>
                        <div className="flex gap-2 overflow-x-auto pb-1">
                          {visualCandidates.map((vc) => (
                            <button
                              key={vc.id}
                              type="button"
                              onClick={() => {
                                skipSuggestForTitle.current = vc.title;
                                setMatchedInOwnDb(true);
                                setDraft((prev) => ({
                                  ...prev,
                                  title: vc.title,
                                  platform: vc.platform,
                                  cover_url: vc.cover_url,
                                  ai_confidence: vc.similarity,
                                }));
                              }}
                              className="shrink-0 w-24 p-1.5 rounded-xl iisu-glass-pill text-left hover:border-[#8b5cf6] cursor-pointer"
                            >
                              <div className="h-12 w-full rounded-md bg-[#07090f] flex items-center justify-center overflow-hidden relative">
                                <ConsoleIcon platform={vc.platform} className="h-6 w-6 opacity-65" />
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={vc.cover_url}
                                  alt={vc.title}
                                  onError={(e) => {
                                    e.currentTarget.style.display = "none";
                                  }}
                                  className="absolute inset-0 h-full w-full object-contain"
                                />
                              </div>
                              <p className="text-[10px] font-bold truncate mt-1">
                                {vc.title}
                              </p>
                              <p className="text-[9px] text-[var(--iisu-muted)] truncate">
                                {vc.platform} • {Math.round(vc.similarity * 100)}%
                              </p>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {alternatives.length > 0 && (
                      <div className="p-2.5 rounded-xl bg-[var(--iisu-bg)]/50 border border-[var(--iisu-border)]">
                        <p className="text-[11px] font-bold text-[var(--iisu-muted)] mb-1.5">
                          Outros títulos na Wikidata:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {alternatives.map((alt) => (
                            <button
                              key={alt.wikidata_id}
                              type="button"
                              onClick={() => applyWikidataAlternative(alt)}
                              className="text-[11px] px-2.5 py-1 rounded-full iisu-glass-pill font-semibold cursor-pointer"
                            >
                              {alt.title}
                              {alt.release_year ? ` (${alt.release_year})` : ""}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="sm:col-span-2 relative">
                        <ModalField label="Título * (digite para buscar jogo e plataforma automaticamente)">
                          <div className="relative">
                            <input
                              required
                              autoFocus
                              value={draft.title}
                              onFocus={() => {
                                if (suggestions.length > 0) {
                                  setShowSuggestions(true);
                                }
                              }}
                              onBlur={() => {
                                setTimeout(
                                  () => setShowSuggestions(false),
                                  160
                                );
                              }}
                              onKeyDown={(e) => {
                                if (!showSuggestions || suggestions.length === 0)
                                  return;
                                if (e.key === "ArrowDown") {
                                  e.preventDefault();
                                  setActiveSuggestionIdx(
                                    (i) => (i + 1) % suggestions.length
                                  );
                                } else if (e.key === "ArrowUp") {
                                  e.preventDefault();
                                  setActiveSuggestionIdx(
                                    (i) =>
                                      (i - 1 + suggestions.length) %
                                      suggestions.length
                                  );
                                } else if (e.key === "Enter") {
                                  e.preventDefault();
                                  const picked =
                                    suggestions[activeSuggestionIdx];
                                  if (picked) applyTitleSuggestion(picked);
                                } else if (e.key === "Escape") {
                                  setShowSuggestions(false);
                                }
                              }}
                              onChange={(e) => {
                                const val = e.target.value;
                                skipSuggestForTitle.current = "";
                                setDraft({ ...draft, title: val });
                                if (val.trim().length < 2) {
                                  setSuggestions([]);
                                  setShowSuggestions(false);
                                }
                              }}
                              placeholder="Ex: God of War III, Demon's Souls, The Last of Us..."
                              className="w-full px-3 py-2 pr-9 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] focus:border-[#8b5cf6] outline-none text-sm font-semibold"
                            />
                            {loadingSuggestions && (
                              <Loader2 className="h-4 w-4 animate-spin text-[#8b5cf6] absolute right-3 top-1/2 -translate-y-1/2" />
                            )}
                          </div>
                        </ModalField>

                        {showSuggestions && suggestions.length > 0 && (
                          <div className="absolute left-0 right-0 top-full mt-1.5 z-50 rounded-2xl iisu-glass-modal border-[#8b5cf6]/60 max-h-72 overflow-y-auto divide-y divide-[var(--iisu-border)]">
                            {suggestions.map((s, idx) => {
                              const platLabel = s.platform || "Wikidata";
                              const badgeColor = s.platform
                                ? getPlatformVisual(s.platform).badgeBg
                                : "#0284c7";
                              const isHighlighted = idx === activeSuggestionIdx;
                              return (
                                <button
                                  key={s.id}
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    applyTitleSuggestion(s);
                                  }}
                                  onMouseEnter={() =>
                                    setActiveSuggestionIdx(idx)
                                  }
                                  className={`w-full px-3 py-2.5 flex items-center gap-3 text-left transition cursor-pointer ${
                                    isHighlighted ? "bg-[#6366f1]/25" : ""
                                  }`}
                                >
                                  {s.cover_url ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                      src={s.cover_url}
                                      alt={s.title}
                                      onError={(e) => {
                                        (
                                          e.currentTarget as HTMLImageElement
                                        ).style.display = "none";
                                      }}
                                      className="h-11 w-8 rounded object-contain bg-[#07090f] shrink-0"
                                    />
                                  ) : (
                                    <span
                                      style={{ backgroundColor: badgeColor }}
                                      className="h-11 w-8 rounded flex items-center justify-center text-[9px] font-extrabold text-white shrink-0"
                                    >
                                      {platLabel.slice(0, 4)}
                                    </span>
                                  )}

                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-sm font-extrabold truncate">
                                        {s.title}
                                      </span>
                                      <span
                                        style={{ backgroundColor: badgeColor }}
                                        className="px-2 py-0.5 rounded-full text-[10px] font-extrabold text-white shrink-0"
                                      >
                                        {platLabel}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-[var(--iisu-muted)] truncate">
                                      {[
                                        s.edition,
                                        s.region,
                                        s.serial_code,
                                        s.release_year,
                                      ]
                                        .filter(Boolean)
                                        .join(" • ") || "Catálogo global"}
                                    </p>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <ModalField label="Plataforma *">
                        <select
                          value={draft.platform}
                          onChange={(e) =>
                            setDraft({ ...draft, platform: e.target.value })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-sm font-semibold"
                        >
                          {PLATFORMS.map((p) => (
                            <option key={p} value={p}>
                              {p}
                            </option>
                          ))}
                        </select>
                      </ModalField>

                      <ModalField label="Tipo">
                        <select
                          value={draft.item_type}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              item_type: e.target.value as ItemType,
                            })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-sm font-semibold"
                        >
                          <option value="game">Jogo (Mídia Física)</option>
                          <option value="console">Console</option>
                          <option value="accessory">Acessório</option>
                        </select>
                      </ModalField>

                      <ModalField label="Edição">
                        <input
                          value={draft.edition}
                          onChange={(e) =>
                            setDraft({ ...draft, edition: e.target.value })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-sm"
                        />
                      </ModalField>

                      <ModalField label="Região">
                        <input
                          value={draft.region}
                          onChange={(e) =>
                            setDraft({ ...draft, region: e.target.value })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-sm"
                        />
                      </ModalField>

                      <ModalField label="Estado">
                        <input
                          value={draft.condition}
                          onChange={(e) =>
                            setDraft({ ...draft, condition: e.target.value })
                          }
                          className="w-full px-3 py-2 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-sm"
                        />
                      </ModalField>

                      <ModalField label="Código de Barras (EAN/UPC)">
                        <div className="relative">
                          <ScanBarcode className="h-3.5 w-3.5 text-[var(--iisu-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                          <input
                            value={draft.barcode}
                            onChange={(e) =>
                              setDraft({ ...draft, barcode: e.target.value })
                            }
                            placeholder="Opcional (salva p/ próximas leituras)"
                            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-xs"
                          />
                        </div>
                      </ModalField>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs font-bold pt-1">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.has_box}
                          onChange={(e) =>
                            setDraft({ ...draft, has_box: e.target.checked })
                          }
                          className="h-4 w-4 accent-[#8b5cf6]"
                        />
                        Com caixa
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.has_manual}
                          onChange={(e) =>
                            setDraft({ ...draft, has_manual: e.target.checked })
                          }
                          className="h-4 w-4 accent-[#8b5cf6]"
                        />
                        Com manual
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer px-2.5 py-1 rounded-full bg-[#f59e0b]/15 border border-[#f59e0b]/40 text-[#fbbf24]">
                        <input
                          type="checkbox"
                          checked={draft.is_sealed}
                          onChange={(e) =>
                            setDraft({ ...draft, is_sealed: e.target.checked })
                          }
                          className="h-4 w-4 accent-[#f59e0b]"
                        />
                        <Lock className="h-3.5 w-3.5" />
                        Jogo Lacrado (fora do sorteio)
                      </label>
                    </div>

                    <ModalField label="URL da Capa (automática ou personalizada)">
                      <div className="flex items-center gap-2.5">
                        {draft.cover_url && (
                          <div className="h-12 w-10 rounded-lg bg-[#07090f] border border-[var(--iisu-border)] shrink-0 relative flex items-center justify-center overflow-hidden">
                            <ConsoleIcon platform={draft.platform} className="h-5 w-5 opacity-70" />
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={draft.cover_url}
                              alt="Capa oficial"
                              onError={(e) => {
                                e.currentTarget.style.display = "none";
                              }}
                              className="absolute inset-0 h-full w-full object-cover bg-[#07090f]"
                            />
                          </div>
                        )}
                        <input
                          value={draft.cover_url}
                          onChange={(e) =>
                            setDraft({ ...draft, cover_url: e.target.value })
                          }
                          placeholder="Se ficar vazio, usa a foto enviada"
                          className="w-full px-3 py-2 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-xs"
                        />
                      </div>
                    </ModalField>

                    <ModalField label="Observações">
                      <textarea
                        rows={2}
                        value={draft.notes}
                        onChange={(e) =>
                          setDraft({ ...draft, notes: e.target.value })
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[var(--iisu-bg)]/70 border border-[var(--iisu-border)] text-sm"
                      />
                    </ModalField>

                    <div className="sticky bottom-0 z-10 bg-[var(--iisu-surface)]/95 backdrop-blur-md flex justify-end gap-2 pt-2.5 pb-1 mt-2 border-t border-[var(--iisu-border)]">
                      <button
                        type="button"
                        onClick={closeScannerModal}
                        className="iisu-glass-pill px-4 py-2 rounded-full text-xs font-bold cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={saving}
                        className="px-5 py-2 rounded-full bg-[#16a34a] hover:bg-[#15803d] disabled:opacity-50 text-xs font-extrabold text-white inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
                      >
                        {saving && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        )}
                        Salvar na Biblioteca
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: DETALHES DO ITEM ==================== */}
      {detailItem && (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="iisu-glass-modal rounded-[30px] max-w-lg w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-4">
                {(detailItem.cover_url || detailItem.user_photo_url) && (
                  <div
                    className={`${
                      getItemOrientation(
                        detailItem.platform,
                        detailItem.item_type
                      ) === "landscape"
                        ? "w-40 aspect-[4/3]"
                        : "w-28 aspect-[3/4]"
                    } rounded-2xl bg-[#07090f] border border-[var(--iisu-border)] p-1.5 shrink-0 flex items-center justify-center overflow-hidden`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={
                        detailItem.cover_url || detailItem.user_photo_url || ""
                      }
                      alt={detailItem.title}
                      className="h-full w-full object-contain rounded-lg"
                    />
                  </div>
                )}
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      style={{
                        backgroundColor: getPlatformVisual(detailItem.platform)
                          .badgeBg,
                      }}
                      className="px-2.5 py-0.5 rounded-full text-[11px] font-extrabold text-white"
                    >
                      {detailItem.platform}
                    </span>
                    {detailItem.is_sealed && (
                      <span className="px-2 py-0.5 rounded-full bg-[#f59e0b] text-[#0b0e15] text-[10px] font-extrabold inline-flex items-center gap-1">
                        <Lock className="h-2.5 w-2.5" />
                        Lacrado
                      </span>
                    )}
                  </div>
                  <h3 className="text-2xl font-extrabold mt-2">
                    {detailItem.title}
                  </h3>
                </div>
              </div>
              <button
                onClick={() => setDetailItem(null)}
                className="iisu-glass-pill h-8 w-8 rounded-full flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <StatPill label="Edição" value={detailItem.edition} />
              <StatPill label="Região" value={detailItem.region} />
              <StatPill
                label="Status"
                value={
                  detailItem.is_sealed
                    ? "Lacrado (Sealed)"
                    : detailItem.has_box && detailItem.has_manual
                      ? "CIB"
                      : detailItem.has_box
                        ? "Com Caixa"
                        : "Loose"
                }
              />
            </div>

            <div className="rounded-2xl bg-[var(--iisu-bg)]/55 border border-[var(--iisu-border)] p-4 space-y-1 text-sm">
              <p className="font-bold">{detailItem.condition}</p>
              {detailItem.notes && (
                <p className="text-[var(--iisu-muted)] text-xs">
                  {detailItem.notes}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <button
                onClick={() => handleToggleSealed(detailItem)}
                disabled={updatingSealId === detailItem.id}
                className="iisu-glass-pill px-4 py-2 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {detailItem.is_sealed ? (
                  <>
                    <LockOpen className="h-3.5 w-3.5 text-[#4ade80]" />
                    Marcar como Aberto
                  </>
                ) : (
                  <>
                    <Lock className="h-3.5 w-3.5 text-[#fbbf24]" />
                    Marcar como Lacrado
                  </>
                )}
              </button>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleDelete(detailItem.id)}
                  className="px-4 py-2 rounded-full bg-[#991b1b] hover:bg-[#b91c1c] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remover
                </button>
                <button
                  onClick={() => setDetailItem(null)}
                  className="iisu-glass-pill px-5 py-2 rounded-full text-xs font-extrabold cursor-pointer"
                >
                  Fechar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <AuthModal
        key={authModalOpen ? `${authModalMode}-${authReasonMsg ?? ""}` : "closed"}
        open={authModalOpen}
        initialMode={authModalMode}
        reasonMessage={authReasonMsg}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={async () => {
          setSuccessMsg("Login realizado! Sua coleção pessoal foi carregada.");
          await fetchAll();
        }}
      />
    </div>
  );
}

function FilterChip({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-1.5 rounded-full text-xs font-bold transition cursor-pointer ${
        active
          ? "bg-gradient-to-r from-[#8b5cf6] to-[#38bdf8] text-white shadow-sm"
          : "iisu-glass-pill"
      }`}
    >
      {label}
    </button>
  );
}

function NavPillButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      onClick={onClick}
      className={`px-3.5 py-2 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
        active
          ? "bg-gradient-to-r from-[#ff4fd8] via-[#8b5cf6] to-[#38bdf8] text-white shadow-md"
          : "iisu-glass-pill"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

function StatPill({ label, value }: { label: string; value: string }) {
  return (
    <div className="inline-flex items-center iisu-stat-pill rounded-full p-0.5 pl-3 gap-2">
      <span className="text-[11px] font-bold text-white">{label}:</span>
      <span className="px-3 py-0.5 rounded-full bg-[var(--iisu-stat-chip-bg)] text-[var(--iisu-stat-chip-ink)] font-bold text-xs">
        {value}
      </span>
    </div>
  );
}

function ModalField({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px] font-bold text-[var(--iisu-muted)]">
        {label}
      </span>
      {children}
    </label>
  );
}

function EditionThumb({
  url,
  title,
  platform = "PS3",
}: {
  url: string | null;
  title: string;
  platform?: string;
}) {
  const [failed, setFailed] = useState(false);
  const isLandscape = getItemOrientation(platform, "game") === "landscape";
  const boxSize = isLandscape ? "w-24 aspect-[4/3]" : "w-16 aspect-[3/4]";

  if (!url || failed) {
    return (
      <div
        className={`${boxSize} rounded-xl bg-[#07090f] border border-[var(--iisu-border)] flex items-center justify-center shrink-0 p-2`}
      >
        <ConsoleIcon platform={platform} className="h-10 w-10" />
      </div>
    );
  }

  return (
    <div
      className={`${boxSize} rounded-xl bg-[#07090f] border border-[var(--iisu-border)] p-1 flex items-center justify-center shrink-0 overflow-hidden`}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={title}
        onError={() => setFailed(true)}
        className="h-full w-full object-contain rounded"
      />
    </div>
  );
}
