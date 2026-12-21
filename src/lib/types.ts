export type ItemType = "game" | "console" | "accessory";

export interface AuthUserSummary {
  id: string;
  email: string;
  displayName: string;
}

export interface CatalogGame {
  id: string;
  title: string;
  platform: string;
  item_type: ItemType;
  wikidata_id: string | null;
  cover_url: string | null;
  release_year: number | null;
  genres: string[];
  publisher: string | null;
  verified_scans: number;
  created_at: string;
  updated_at: string;
}

export interface CollectionItem {
  id: string;
  user_id?: string | null;
  catalog_id: string | null;
  title: string;
  platform: string;
  item_type: ItemType;
  edition: string;
  region: string;
  condition: string;
  has_box: boolean;
  has_manual: boolean;
  is_sealed: boolean;
  cover_url: string | null;
  user_photo_url: string | null;
  barcode?: string | null;
  release_year: number | null;
  notes: string;
  ai_confidence: number | null;
  created_at: string;
  updated_at: string;
}

export interface WikidataMatch {
  wikidata_id: string;
  title: string;
  description: string;
  release_year: number | null;
  cover_url: string | null;
  url: string;
}

export interface GameEdition {
  id: string;
  catalog_id: string | null;
  serial_code: string | null;
  barcode?: string | null;
  title: string;
  platform: string;
  region: string;
  edition_label: string;
  cover_url: string | null;
  release_year: number | null;
  publisher: string | null;
  developer: string | null;
  languages: string | null;
  source: string;
}

export interface WishlistItem {
  id: string;
  user_id?: string | null;
  edition_id: string | null;
  catalog_id: string | null;
  serial_code: string | null;
  barcode?: string | null;
  title: string;
  platform: string;
  edition_label: string;
  region: string;
  cover_url: string | null;
  release_year: number | null;
  notes: string;
  created_at: string;
}

export interface VisualCoverCandidate {
  id: string;
  cover_url: string;
  catalog_id: string | null;
  edition_id: string | null;
  title: string;
  platform: string;
  hamming_distance: number;
  similarity: number;
}

export interface ScanPrediction {
  title: string;
  platform: string;
  item_type: ItemType;
  edition: string;
  region: string;
  condition: string;
  has_box: boolean;
  has_manual: boolean;
  is_sealed?: boolean;
  release_year: number | null;
  publisher: string | null;
  genres: string[];
  notes: string;
  ai_confidence: number;
  serial_code?: string | null;
  barcode?: string | null;
  cover_url?: string | null;
  wikidata_match: WikidataMatch | null;
  catalog_match: CatalogGame | null;
  edition_match?: GameEdition | null;
  visual_candidates?: VisualCoverCandidate[];
  alternatives: WikidataMatch[];
}

export interface BatchScanCandidate {
  key: string;
  title: string;
  platform: string;
  item_type: ItemType;
  edition: string;
  region: string;
  serial_code: string | null;
  barcode: string | null;
  cover_url: string | null;
  release_year: number | null;
  publisher: string | null;
  genres: string[];
  confidence: number;
  matched_via: string;
  wikidata_id: string | null;
  selected: boolean;
}
