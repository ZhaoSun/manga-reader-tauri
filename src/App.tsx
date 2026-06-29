import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  FolderOpen,
  Grid3X3,
  Library,
  Maximize2,
  Minus,
  PanelLeft,
  Search,
  Trash2,
  X
} from "lucide-react";
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

type ImageFile = {
  name: string;
  path: string;
};

type NameMeta = {
  raw_name: string;
  kind: string;
  event: string | null;
  circle: string | null;
  author: string | null;
  parody: string | null;
  language: string;
  tags: string[];
  display_title: string;
  group_key: string;
};

type ComicVolume = {
  id: string;
  title: string;
  volume: string | null;
  folder_path: string;
  cover_path: string | null;
  thumbnail_path: string | null;
  modified_at: number;
  images: ImageFile[];
  meta: NameMeta;
};

type SortMode =
  | "title_az"
  | "title_za"
  | "group_az"
  | "group_za"
  | "updated_desc"
  | "updated_asc"
  | "creator_updated_desc"
  | "creator_updated_asc";

type ReaderView = "preview" | "reader";

type NameMetaOverride = {
  kind: string;
  event: string | null;
  circle: string | null;
  author: string | null;
  parody: string | null;
  language: string;
  tags: string[];
  display_title: string;
};

type MangaRules = {
  version: number;
  overrides: Record<string, NameMetaOverride>;
  parody_aliases: Record<string, string>;
  creator_aliases: Record<string, string>;
};

type IndexedComicVolume = ComicVolume & {
  creatorName: string | null;
  searchText: string;
};

type ContextMenuState = {
  x: number;
  y: number;
  volume: ComicVolume;
};

type EditState = {
  volume: ComicVolume;
  draft: NameMetaOverride;
  originalParody: string | null;
  saveParodyAlias: boolean;
  originalCreator: string | null;
  saveCreatorAlias: boolean;
};

type FilterOptions = {
  releaseType?: string;
  creator?: string;
  derivativeWork?: string;
  language?: string;
  tag?: string;
  query?: string;
};

type SkippedFileBucket = {
  key: string;
  label: string;
  advice: string;
  count: number;
  extensions: Record<string, number>;
  samples: string[];
};

type ScanProgress = {
  phase: string;
  current: number;
  total: number;
  current_title: string | null;
  cached: number;
  generated: number;
  skipped_pdf: number;
  skipped_archive: number;
  skipped_other: number;
  skipped_pdf_samples: string[];
  skipped_archive_samples: string[];
  skipped_other_samples: string[];
  skipped_buckets: SkippedFileBucket[];
};

type ScanSummary = {
  skipped_pdf: number;
  skipped_archive: number;
  skipped_other: number;
  skipped_pdf_samples: string[];
  skipped_archive_samples: string[];
  skipped_other_samples: string[];
  skipped_buckets: SkippedFileBucket[];
};

type ThumbnailReady = {
  volume_id: string;
  thumbnail_path: string;
};

type PageThumbnailReady = {
  volume_id: string;
  index: number;
  source_path: string;
  thumbnail_path: string;
};

type ReaderImageReady = {
  source_path: string;
  display_path: string;
};

type ResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

const UI = {
  appName: "\u672c\u5730\u6f2b\u753b\u9605\u8bfb\u5668",
  releaseType: "\u53d1\u884c\u65b9\u5f0f",
  library: "\u6211\u7684\u5e93",
  language: "\u8bed\u8a00 / \u7ffb\u8bd1",
  libraryRoot: "\u6f2b\u753b\u6839\u76ee\u5f55",
  scan: "\u626b\u63cf\u76ee\u5f55",
  scanning: "\u626b\u63cf\u4e2d",
  clearCache: "\u6e05\u7a7a\u5c01\u9762\u7f13\u5b58",
  clearingCache: "\u6e05\u7406\u4e2d",
  reset: "\u91cd\u7f6e",
  confirmClearCacheTitle: "\u786e\u8ba4\u6e05\u7a7a\u7f13\u5b58",
  confirmClearCacheBody: "\u6e05\u7a7a\u540e\u5c01\u9762\u548c\u9875\u9762\u9884\u89c8\u7f29\u7565\u56fe\u9700\u8981\u91cd\u65b0\u751f\u6210\uff0c\u4e0b\u6b21\u52a0\u8f7d\u4f1a\u660e\u663e\u53d8\u6162\u3002",
  confirmClearCacheAction: "\u786e\u8ba4\u6e05\u7a7a",
  scanOverlayTitle: "\u6b63\u5728\u5efa\u7acb\u672c\u5730\u7d22\u5f15",
  scanOverlayHint: "\u9996\u6b21\u751f\u6210\u7f29\u7565\u56fe\u4f1a\u6162\u4e00\u70b9\uff0c\u4e4b\u540e\u4f1a\u590d\u7528\u672c\u5730\u7f13\u5b58\u3002",
  cacheCleared: "\u5df2\u6e05\u7a7a",
  cacheFiles: "\u4e2a\u7f13\u5b58\u6587\u4ef6",
  backgroundCovers: "\u540e\u53f0\u751f\u6210\u5c01\u9762",
  skippedFiles: "\u672a\u5bfc\u5165\u6587\u4ef6",
  skippedTotal: "\u5171",
  skippedItems: "\u9879",
  skippedExtensions: "\u6269\u5c55\u540d",
  pdfFiles: "PDF",
  archiveFiles: "\u538b\u7f29\u5305",
  otherFiles: "\u5176\u5b83",
  editMeta: "\u7f16\u8f91\u89e3\u6790\u7ed3\u679c",
  sort: "\u6392\u5e8f",
  saveRule: "\u4fdd\u5b58\u89c4\u5219",
  cancel: "\u53d6\u6d88",
  ruleSaved: "\u89c4\u5219\u5df2\u4fdd\u5b58",
  saveDerivativeAlias: "\u5c06\u5f53\u524d\u503c\u4f5c\u4e3a\u522b\u540d\u5408\u5e76",
  saveCreatorAlias: "\u5c06\u5f53\u524d\u4f5c\u8005\u4f5c\u4e3a\u522b\u540d\u5408\u5e76",
  currentFolder: "\u5f53\u524d\u6587\u4ef6\u5939",
  title: "\u6807\u9898",
  circle: "\u793e\u56e2",
  author: "\u4f5c\u8005",
  derivative: "\u884d\u751f\u539f\u4f5c",
  event: "\u53d1\u884c / \u6d3b\u52a8",
  tags: "\u6807\u7b7e",
  wall: "\u56fe\u5899",
  existingCategories: "\u5df2\u6709\u5206\u7c7b",
  openFolder: "\u6253\u5f00\u6587\u4ef6\u5939",
  back: "\u8fd4\u56de\u56fe\u5899",
  pagePreview: "\u9875\u9762\u9884\u89c8",
  startReading: "\u5f00\u59cb\u9605\u8bfb",
  backToPreview: "\u8fd4\u56de\u9875\u9762\u9884\u89c8",
  pageCount: "\u9875",
  allDerivative: "\u5168\u90e8\u884d\u751f\u539f\u4f5c",
  allCreators: "\u5168\u90e8\u4f5c\u8005 / \u793e\u56e2",
  allTags: "\u5168\u90e8\u6807\u7b7e",
  search: "\u641c\u7d22\u6807\u9898\u3001\u4f5c\u8005\u3001\u793e\u56e2\u3001\u53d1\u884c\u65b9\u5f0f\u3001\u884d\u751f\u539f\u4f5c\u3001\u6807\u7b7e",
  empty: "\u8f93\u5165\u672c\u5730\u6f2b\u753b\u6839\u76ee\u5f55\uff0c\u7136\u540e\u626b\u63cf\u76ee\u5f55\u3002",
  noImages: "\u6ca1\u6709\u56fe\u7247",
  noCover: "\u65e0\u5c01\u9762",
  unknownAuthor: "\u672a\u77e5\u4f5c\u8005",
  other: "\u5176\u4ed6",
  all: "\u5168\u90e8",
  chinese: "\u4e2d\u6587",
  chineseTl: "\u4e2d\u6587\u7ffb\u8bd1",
  languageUnknown: "\u8bed\u8a00\u672a\u77e5",
  unsortedOther: "\u5176\u4ed6"
};

const SAMPLE_ROOT = "";
const STORAGE_KEYS = {
  libraryRoot: "manga-reader.libraryRoot"
};

const releaseTypeLabels: Record<string, string> = {
  all: UI.all,
  doujin_event: "\u540c\u4eba / \u6d3b\u52a8",
  commercial_book: "\u5355\u884c\u672c",
  magazine_short: "\u6742\u5fd7 / \u77ed\u7bc7",
  event_or_tagged: "\u5176\u4ed6\u53d1\u884c",
  unknown: "\u672a\u6574\u7406"
};

const releaseSection = ["all", "doujin_event", "commercial_book", "magazine_short", "event_or_tagged"];
const sortOptions: Array<[SortMode, string]> = [
  ["title_az", "标题 A-Z"],
  ["title_za", "标题 Z-A"],
  ["group_az", "归组 A-Z"],
  ["group_za", "归组 Z-A"],
  ["updated_desc", "最近更新"],
  ["updated_asc", "最早更新"],
  ["creator_updated_desc", "作者最近更新"],
  ["creator_updated_asc", "作者最早更新"]
];
const GRID_PADDING = 16;
const GRID_GAP = 16;
const GRID_MIN_CARD_WIDTH = 170;
const GRID_META_HEIGHT = 118;
const GRID_OVERSCAN_ROWS = 3;
const PAGE_GRID_PADDING = 28;
const PAGE_GRID_GAP = 20;
const PAGE_THUMB_MIN_WIDTH = 240;
const PAGE_THUMB_META_HEIGHT = 34;
const PAGE_GRID_OVERSCAN_ROWS = 2;
const EMPTY_SCAN_PROGRESS: ScanProgress = {
  phase: "\u7b49\u5f85\u626b\u63cf",
  current: 0,
  total: 0,
  current_title: null,
  cached: 0,
  generated: 0,
  skipped_pdf: 0,
  skipped_archive: 0,
  skipped_other: 0,
  skipped_pdf_samples: [],
  skipped_archive_samples: [],
  skipped_other_samples: [],
  skipped_buckets: []
};
const EMPTY_SCAN_SUMMARY: ScanSummary = {
  skipped_pdf: 0,
  skipped_archive: 0,
  skipped_other: 0,
  skipped_pdf_samples: [],
  skipped_archive_samples: [],
  skipped_other_samples: [],
  skipped_buckets: []
};
const EMPTY_RULES: MangaRules = {
  version: 1,
  overrides: {},
  parody_aliases: {},
  creator_aliases: {}
};
const creatorAliasGroups = [
  {
    canonical: "Gぱんだ",
    label: "Gぱんだ (御堂つかさ)",
    names: ["Gぱんだ", "御堂つかさ", "BASH"]
  }
];

const windowsNameCollator = new Intl.Collator(["ja-JP", "zh-Hans", "en-US"], {
  ignorePunctuation: true,
  numeric: true,
  sensitivity: "base"
});

function naturalCompare(a: string, b: string) {
  return windowsNameCollator.compare(a, b) || a.localeCompare(b);
}

function windowsNameSortKey(value: string) {
  return value
    .normalize("NFKC")
    .replace(/^[\s()[\]\u3010\u3011]+/g, "")
    .trim();
}

function windowsNameCompare(a: string, b: string) {
  return naturalCompare(windowsNameSortKey(a), windowsNameSortKey(b)) || naturalCompare(a, b);
}

function asset(path: string | null) {
  return path ? convertFileSrc(path) : "";
}

function clearTextSelection() {
  window.getSelection()?.removeAllRanges();
}

function isReleaseLikeLabel(value: string) {
  const normalized = value.replace(/[\s_\-()[\]\u3010\u3011]/g, "").toLowerCase();
  return (
    value === "\u5355\u884c\u672c" ||
    value === "\u540c\u4eba\u8a8c" ||
    value === "\u540c\u4eba\u5fd7" ||
    value.includes("\u5408\u96c6") ||
    value.includes("\u96d1\u8a8c") ||
    value.includes("\u96dc\u8a8c") ||
    value.includes("\u77ed\u7bc7") ||
    /^c\d+$/.test(normalized) ||
    normalized.startsWith("comic1") ||
    normalized.includes("summer") ||
    normalized.startsWith("ff") ||
    normalized.startsWith("ct")
  );
}

function countBy<TItem, TKey extends string>(items: TItem[], getKey: (item: TItem) => TKey | null | undefined) {
  const counts = new Map<TKey, number>();
  for (const item of items) {
    const key = getKey(item);
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function normalizeCreatorToken(value: string) {
  return value.replace(/\s*(原画|作画|漫画|画|著|イラスト)\s*$/u, "").trim();
}

function isCreatorAliasMatch(value: string, alias: string) {
  const normalized = normalizeCreatorToken(value);
  return normalized === alias;
}

function normalizeCreatorName(circle: string | null, author: string | null) {
  const names = [circle, author].filter(Boolean) as string[];
  for (const group of creatorAliasGroups) {
    if (names.some((name) => group.names.some((alias) => isCreatorAliasMatch(name, alias)))) {
      return group.canonical;
    }
  }
  if (circle && author && circle !== author && !circle.includes(author)) {
    return `${circle} (${author})`;
  }
  return circle ?? author;
}

function makeGroupKey(title: string, parody: string | null, circle: string | null) {
  return [circle ?? "", parody ?? "", title]
    .join("|")
    .replace(/[\s[\]()\u3010\u3011]/g, "")
    .toLowerCase();
}

function isCollectionLabel(value: string | null) {
  return Boolean(value && value.includes("\u5408\u96c6"));
}

function isMagazineShortLabel(value: string | null) {
  return Boolean(value && /雑誌|雜誌|杂志|短篇|短編/.test(value));
}

function isTranslationTag(value: string) {
  const compact = value
    .normalize("NFKC")
    .replace(/[\s_\-()[\]\u3010\u3011\u30fb.]/g, "")
    .toLowerCase();
  return (
    compact === "chinese" ||
    compact.includes("\u4e2d\u56fd\u7ffb") ||
    compact.includes("\u4e2d\u570b\u7ffb") ||
    compact.includes("\u6c49\u5316") ||
    compact.includes("\u6f22\u5316") ||
    compact.includes("\u4e2d\u6587") ||
    compact.includes("\u7ffb\u8bd1") ||
    compact.includes("\u7ffb\u8a33")
  );
}

function displayTags(tags: string[]) {
  return tags.filter((tag) => !isTranslationTag(tag));
}

function cleanEventLabel(value: string | null) {
  const trimmed = value?.trim() || null;
  return trimmed && !isCollectionLabel(trimmed) && !isMagazineShortLabel(trimmed) ? trimmed : null;
}

function normalizeEditableKind(kind: string) {
  return kind === "collection" || kind === "artist_work" ? "unknown" : kind;
}

function makeOverride(meta: NameMeta): NameMetaOverride {
  const creator = meta.circle?.trim() || meta.author?.trim() || null;
  return {
    kind: normalizeEditableKind(meta.kind),
    event: cleanEventLabel(meta.event),
    circle: creator,
    author: null,
    parody: meta.parody,
    language: meta.language,
    tags: displayTags(meta.tags),
    display_title: meta.display_title
  };
}

function makeEditableOverride(meta: NameMeta, rules: MangaRules): NameMetaOverride {
  const override = makeOverride(meta);
  const creator = normalizeCreatorName(meta.circle, meta.author);
  const canonicalCreator = creator ? rules.creator_aliases[creator] ?? creator : override.circle;
  return {
    ...override,
    circle: canonicalCreator,
    author: null
  };
}

function normalizeOverride(override: NameMetaOverride): NameMetaOverride {
  const creator = override.circle?.trim() || override.author?.trim() || null;
  return {
    ...override,
    kind: normalizeEditableKind(override.kind),
    event: cleanEventLabel(override.event),
    circle: creator,
    author: null,
    parody: override.parody?.trim() || null,
    display_title: override.display_title.trim() || "Untitled",
    tags: displayTags(override.tags.map((tag) => tag.trim()).filter(Boolean))
  };
}

function normalizeRules(rules: MangaRules): MangaRules {
  return {
    version: 1,
    overrides: rules.overrides ?? {},
    parody_aliases: rules.parody_aliases ?? {},
    creator_aliases: rules.creator_aliases ?? {}
  };
}

function formatCreatorAliasLabel(primary: string, rules: MangaRules) {
  const hardcodedGroup = creatorAliasGroups.find((group) => group.canonical === primary);
  const baseLabel = hardcodedGroup?.label ?? primary;
  const aliases = Object.entries(rules.creator_aliases)
    .filter(([alias, target]) => target === primary && alias !== primary && !primary.includes(alias))
    .map(([alias]) => alias)
    .filter((alias) => !baseLabel.includes(alias))
    .sort(naturalCompare);

  return aliases.length > 0 ? `${baseLabel} (${aliases.join(" / ")})` : baseLabel;
}

function applyRulesToVolume(volume: ComicVolume, rules: MangaRules): ComicVolume {
  const override = rules.overrides[volume.folder_path];
  const baseMeta = override ? { ...volume.meta, ...override } : volume.meta;
  const parody = baseMeta.parody ? rules.parody_aliases[baseMeta.parody] ?? baseMeta.parody : null;
  const creator = normalizeCreatorName(baseMeta.circle, baseMeta.author);
  const aliasedCreator = creator ? rules.creator_aliases[creator] ?? creator : null;
  const displayedCreator = aliasedCreator ? formatCreatorAliasLabel(aliasedCreator, rules) : null;
  const meta = {
    ...baseMeta,
    circle: displayedCreator ?? baseMeta.circle,
    author: displayedCreator ? null : baseMeta.author,
    parody,
    tags: displayTags(baseMeta.tags),
    group_key: makeGroupKey(baseMeta.display_title, parody, displayedCreator ?? baseMeta.circle)
  };

  return {
    ...volume,
    title: meta.display_title,
    meta
  };
}

function compareByTitle(a: ComicVolume, b: ComicVolume) {
  return naturalCompare(a.title, b.title) || naturalCompare(a.folder_path, b.folder_path);
}

function compareByGroup(a: ComicVolume, b: ComicVolume) {
  return naturalCompare(a.meta.group_key || a.title, b.meta.group_key || b.title) || compareByTitle(a, b);
}

function sortComicVolumes(items: ComicVolume[], sortMode: SortMode) {
  const sorted = [...items];
  const creatorLatest = new Map<string, number>();

  if (sortMode === "creator_updated_desc" || sortMode === "creator_updated_asc") {
    for (const item of sorted) {
      const creator = normalizeCreatorName(item.meta.circle, item.meta.author) ?? UI.unknownAuthor;
      creatorLatest.set(creator, Math.max(creatorLatest.get(creator) ?? 0, item.modified_at ?? 0));
    }
  }

  sorted.sort((a, b) => {
    if (sortMode === "title_az") return compareByTitle(a, b);
    if (sortMode === "title_za") return compareByTitle(b, a);
    if (sortMode === "group_az") return compareByGroup(a, b);
    if (sortMode === "group_za") return compareByGroup(b, a);
    if (sortMode === "updated_desc") return (b.modified_at ?? 0) - (a.modified_at ?? 0) || compareByTitle(a, b);
    if (sortMode === "updated_asc") return (a.modified_at ?? 0) - (b.modified_at ?? 0) || compareByTitle(a, b);

    const creatorA = normalizeCreatorName(a.meta.circle, a.meta.author) ?? UI.unknownAuthor;
    const creatorB = normalizeCreatorName(b.meta.circle, b.meta.author) ?? UI.unknownAuthor;
    const creatorTimeA = creatorLatest.get(creatorA) ?? 0;
    const creatorTimeB = creatorLatest.get(creatorB) ?? 0;
    const creatorTimeCompare =
      sortMode === "creator_updated_desc" ? creatorTimeB - creatorTimeA : creatorTimeA - creatorTimeB;

    return (
      creatorTimeCompare ||
      naturalCompare(creatorA, creatorB) ||
      (b.modified_at ?? 0) - (a.modified_at ?? 0) ||
      compareByTitle(a, b)
    );
  });

  return sorted;
}

function inputToTags(value: string) {
  return value
    .split(/[\/,，、]/)
    .map((tag) => tag.trim())
    .filter((tag) => tag && !isTranslationTag(tag));
}

function indexVolume(volume: ComicVolume): IndexedComicVolume {
  const meta = volume.meta;
  const creatorName = normalizeCreatorName(meta.circle, meta.author);
  const searchText = [
    volume.title,
    meta.raw_name,
    creatorName,
    meta.circle,
    meta.author,
    meta.parody,
    meta.event,
    releaseTypeLabels[meta.kind],
    ...displayTags(meta.tags)
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return {
    ...volume,
    creatorName,
    searchText
  };
}

function filterIndexedVolumes(items: IndexedComicVolume[], options: FilterOptions) {
  const text = (options.query ?? "").trim().toLowerCase();
  return items.filter((item) => {
    const meta = item.meta;
    if (options.releaseType && options.releaseType !== "all" && meta.kind !== options.releaseType) return false;
    if (options.creator && options.creator !== "all" && item.creatorName !== options.creator) return false;
    if (options.derivativeWork && options.derivativeWork !== "all" && meta.parody !== options.derivativeWork) return false;
    if (options.language && options.language !== "all" && meta.language !== options.language) return false;
    if (options.tag && options.tag !== "all" && !displayTags(meta.tags).includes(options.tag)) return false;
    if (!text) return true;

    return item.searchText.includes(text);
  });
}

function fallbackSkippedBuckets(summary: Pick<ScanSummary, "skipped_pdf" | "skipped_archive" | "skipped_other" | "skipped_pdf_samples" | "skipped_archive_samples" | "skipped_other_samples">): SkippedFileBucket[] {
  const buckets: SkippedFileBucket[] = [
    {
      key: "pdf",
      label: UI.pdfFiles,
      advice: "当前版本先记录但不导入；之后可以单独加 PDF 阅读或转换流程。",
      count: summary.skipped_pdf,
      extensions: { pdf: summary.skipped_pdf },
      samples: summary.skipped_pdf_samples
    },
    {
      key: "archive",
      label: UI.archiveFiles,
      advice: "这些通常是还没解压的漫画包；手动解压后重新扫描即可。",
      count: summary.skipped_archive,
      extensions: { zip: summary.skipped_archive },
      samples: summary.skipped_archive_samples
    },
    {
      key: "unknown",
      label: UI.otherFiles,
      advice: "应用无法判断用途，建议按样例路径人工检查。",
      count: summary.skipped_other,
      extensions: {},
      samples: summary.skipped_other_samples
    }
  ];

  return buckets.filter((bucket) => bucket.count > 0);
}

function skippedBucketExtensions(bucket: SkippedFileBucket) {
  return Object.entries(bucket.extensions)
    .sort((a, b) => b[1] - a[1] || naturalCompare(a[0], b[0]))
    .slice(0, 6)
    .map(([extension, count]) => `${extension} ${count}`)
    .join(" / ");
}

function FacetSection({
  title,
  allLabel,
  allCount,
  items,
  value,
  onChange,
  isOpen,
  onToggle,
  resetLabel,
  getLabel = (key) => key
}: {
  title: string;
  allLabel: string;
  allCount: number;
  items: Array<[string, number]>;
  value: string;
  onChange: (value: string) => void;
  isOpen: boolean;
  onToggle: () => void;
  resetLabel: string;
  getLabel?: (key: string) => string;
}) {
  const activeLabel = value === "all" ? allLabel : getLabel(value);
  const hasActiveFilter = value !== "all";

  return (
    <section className="border-t border-zinc-800 py-1.5">
      <button
        className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs hover:bg-zinc-800"
        onClick={onToggle}
        title={activeLabel}
      >
        {isOpen ? <ChevronDown size={14} className="shrink-0 text-zinc-500" /> : <ChevronRight size={14} className="shrink-0 text-zinc-500" />}
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-zinc-300">{title}</span>
          <span className={`block truncate ${value === "all" ? "text-zinc-500" : "text-cyan-200"}`}>{activeLabel}</span>
        </span>
        {hasActiveFilter ? (
          <span
            role="button"
            tabIndex={0}
            className="grid size-6 shrink-0 place-items-center rounded text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100"
            title={resetLabel}
            onClick={(event) => {
              event.stopPropagation();
              onChange("all");
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.preventDefault();
              event.stopPropagation();
              onChange("all");
            }}
          >
            <X size={13} />
          </span>
        ) : null}
        <span className="w-10 shrink-0 text-right tabular-nums text-zinc-500">{allCount}</span>
      </button>
      {isOpen ? (
        <div className="mt-1 space-y-0.5">
          <button
            className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs ${
              value === "all" ? "bg-cyan-950/70 text-cyan-100" : "text-zinc-400 hover:bg-zinc-800"
            }`}
            onClick={() => onChange("all")}
          >
            <span className="min-w-0 flex-1 truncate">{allLabel}</span>
            <span className="w-10 shrink-0 text-right tabular-nums text-zinc-500">{allCount}</span>
          </button>
          {items.map(([key, count]) => (
            <button
              key={key}
              className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs ${
                value === key ? "bg-cyan-950/70 text-cyan-100" : "text-zinc-400 hover:bg-zinc-800"
              }`}
              onClick={() => onChange(key)}
              title={getLabel(key)}
            >
              <span className="min-w-0 flex-1 truncate">{getLabel(key)}</span>
              <span className="w-10 shrink-0 text-right tabular-nums text-zinc-500">{count}</span>
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

function ResizeHandle({ direction, className }: { direction: ResizeDirection; className: string }) {
  return (
    <div
      className={`fixed z-50 ${className}`}
      onMouseDown={(event) => {
        event.preventDefault();
        void getCurrentWindow().startResizeDragging(direction);
      }}
    />
  );
}

function FilterCombobox({
  allLabel,
  memoryKey,
  options,
  value,
  onChange,
  scrollMemory
}: {
  allLabel: string;
  memoryKey: string;
  options: Array<[string, number]>;
  value: string;
  onChange: (value: string) => void;
  scrollMemory: React.MutableRefObject<Record<string, number>>;
}) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const selectedLabel = value === "all" ? allLabel : value;
  const normalizedFilter = filter.trim().toLowerCase();
  const matchingOptions = options.filter(([name]) => name.toLowerCase().includes(normalizedFilter));
  const selectedOption =
    value === "all" ? null : options.find(([name]) => name === value && name.toLowerCase().includes(normalizedFilter));
  const visibleOptions = matchingOptions.slice(0, 240);
  if (selectedOption && !visibleOptions.some(([name]) => name === selectedOption[0])) {
    visibleOptions.unshift(selectedOption);
  }
  const rememberScroll = useCallback(() => {
    if (listRef.current && filter.trim() === "") {
      scrollMemory.current[memoryKey] = listRef.current.scrollTop;
    }
  }, [filter, memoryKey, scrollMemory]);

  const closeDropdown = useCallback(() => {
    rememberScroll();
    setOpen(false);
  }, [rememberScroll]);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        closeDropdown();
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") closeDropdown();
    }

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [closeDropdown, open]);

  useLayoutEffect(() => {
    if (!open || filter.trim() !== "") return;
    const element = listRef.current;
    if (!element) return;
    element.scrollTop = scrollMemory.current[memoryKey] ?? 0;
  }, [filter, memoryKey, open, scrollMemory]);

  return (
    <div ref={rootRef} className="relative w-56">
      <button
        className="flex h-8 w-full items-center gap-2 rounded border border-zinc-700 bg-[#0b0f14] px-2 text-left text-xs text-zinc-200 hover:border-zinc-600"
        onClick={() => {
          if (open) {
            closeDropdown();
            return;
          }
          setOpen(true);
          setFilter("");
        }}
      >
        <span className="min-w-0 flex-1 truncate">{selectedLabel}</span>
        <ChevronsUpDown size={13} className="shrink-0 text-zinc-500" />
      </button>
      {open ? (
        <div className="absolute left-0 top-9 z-[80] w-72 rounded border border-zinc-700 bg-[#101722] p-2 text-xs shadow-2xl">
          <div className="relative mb-2">
            <Search className="absolute left-2 top-2 text-zinc-500" size={14} />
            <input
              autoFocus
              className="h-8 w-full rounded border border-zinc-700 bg-[#0b0f14] pl-7 pr-2 outline-none focus:border-cyan-500"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
          <div
            ref={listRef}
            className="max-h-72 overflow-auto reader-scrollbar"
            onScroll={rememberScroll}
          >
            <button
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-zinc-800"
              onClick={() => {
                onChange("all");
                closeDropdown();
              }}
            >
              <Check size={13} className={value === "all" ? "text-cyan-300" : "text-transparent"} />
              <span className="min-w-0 flex-1 truncate">{allLabel}</span>
            </button>
            {visibleOptions.map(([name, count]) => (
              <button
                key={name}
                className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-zinc-800"
                onClick={() => {
                  onChange(name);
                  closeDropdown();
                }}
              >
                <Check size={13} className={value === name ? "text-cyan-300" : "text-transparent"} />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="shrink-0 text-zinc-500">{count}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TagEditor({
  suggestions,
  tags,
  onChange
}: {
  suggestions: string[];
  tags: string[];
  onChange: (tags: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const normalizedTags = useMemo(() => new Set(tags.map((tag) => tag.toLowerCase())), [tags]);
  const visibleSuggestions = suggestions.filter((tag) => !normalizedTags.has(tag.toLowerCase())).slice(0, 12);

  function addTags(value: string) {
    const nextTags = inputToTags(value);
    if (nextTags.length === 0) return;
    const existing = new Set(tags.map((tag) => tag.toLowerCase()));
    const merged = [...tags];
    for (const tag of nextTags) {
      const key = tag.toLowerCase();
      if (existing.has(key)) continue;
      existing.add(key);
      merged.push(tag);
    }
    onChange(merged);
    setDraft("");
  }

  function removeTag(tag: string) {
    onChange(tags.filter((item) => item !== tag));
  }

  return (
    <div className="space-y-2">
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded border border-zinc-700 bg-[#0b0f14] p-1.5 focus-within:border-cyan-500">
        {tags.map((tag) => (
          <span key={tag} className="inline-flex max-w-full items-center gap-1 rounded-full bg-cyan-950/70 px-2 py-1 text-xs text-cyan-100">
            <span className="truncate">{tag}</span>
            <button className="text-cyan-300 hover:text-white" onClick={() => removeTag(tag)} type="button">
              x
            </button>
          </span>
        ))}
        <input
          className="min-w-24 flex-1 bg-transparent px-1 py-1 text-sm outline-none"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => addTags(draft)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "," || event.key === "/" || event.key === "、") {
              event.preventDefault();
              addTags(draft);
            }
            if (event.key === "Backspace" && !draft && tags.length > 0) {
              removeTag(tags[tags.length - 1]);
            }
          }}
        />
      </div>
      {visibleSuggestions.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {visibleSuggestions.map((tag) => (
            <button
              key={tag}
              className="rounded-full border border-zinc-700 px-2 py-1 text-xs text-zinc-400 hover:border-cyan-600 hover:text-cyan-100"
              onClick={() => addTags(tag)}
              type="button"
            >
              {tag}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function CategoryPicker({
  options,
  value,
  onChange,
  placeholder
}: {
  options: Array<[string, number]>;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  const [filter, setFilter] = useState("");
  const normalizedFilter = filter.trim().toLowerCase();
  const visibleOptions = options
    .filter(([name]) => !normalizedFilter || name.toLowerCase().includes(normalizedFilter))
    .slice(0, 80);

  return (
    <div className="space-y-2">
      <input
        className="w-full rounded border border-zinc-700 bg-[#0b0f14] px-2 py-2 outline-none focus:border-cyan-500"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
      />
      <div className="rounded border border-zinc-800 bg-[#0b0f14] p-2">
        <div className="mb-2 flex items-center gap-2 text-xs text-zinc-500">
          <span className="shrink-0">{UI.existingCategories}</span>
          <div className="relative min-w-0 flex-1">
            <Search className="absolute left-2 top-1.5 text-zinc-600" size={13} />
            <input
              className="h-7 w-full rounded border border-zinc-800 bg-[#101722] pl-7 pr-2 text-xs outline-none focus:border-cyan-500"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </div>
        </div>
        <div className="grid max-h-32 grid-cols-2 gap-1 overflow-auto pr-1 reader-scrollbar">
          {visibleOptions.map(([name, count]) => (
            <button
              key={name}
              className={`flex min-w-0 items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-zinc-800 ${
                value === name ? "bg-cyan-950/70 text-cyan-100" : "text-zinc-400"
              }`}
              onClick={() => onChange(name)}
              title={name}
              type="button"
            >
              <span className="min-w-0 flex-1 truncate">{name}</span>
              <span className="shrink-0 text-zinc-500">{count}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function SortMenu({ value, onChange }: { value: SortMode; onChange: (value: SortMode) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const label = sortOptions.find(([key]) => key === value)?.[1] ?? UI.sort;

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        className="flex h-8 w-36 items-center gap-2 rounded border border-zinc-700 bg-[#0b0f14] px-2 text-left text-xs text-zinc-200 hover:border-zinc-600"
        onClick={() => setOpen((current) => !current)}
      >
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronsUpDown size={13} className="shrink-0 text-zinc-500" />
      </button>
      {open ? (
        <div className="absolute left-0 top-9 z-[80] w-44 rounded border border-zinc-700 bg-[#101722] p-1 text-xs shadow-2xl">
          {sortOptions.map(([key, optionLabel]) => (
            <button
              key={key}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-zinc-800"
              onClick={() => {
                onChange(key);
                setOpen(false);
              }}
            >
              <Check size={13} className={value === key ? "text-cyan-300" : "text-transparent"} />
              <span>{optionLabel}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function runWindowAction(action: () => Promise<void>) {
  void action().catch((error) => {
    console.error("Window action failed", error);
  });
}

function useVirtualGrid(itemCount: number) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const [viewport, setViewport] = useState({ height: 0, scrollTop: 0, width: 0 });

  const refreshViewport = useCallback((scrollTop?: number) => {
    const element = scrollRef.current;
    if (!element) return;
    if (scrollTop !== undefined) {
      element.scrollTop = scrollTop;
    }
    const next = {
      height: element.clientHeight,
      scrollTop: element.scrollTop,
      width: element.clientWidth
    };
    setViewport((current) =>
      current.height === next.height && current.scrollTop === next.scrollTop && current.width === next.width
        ? current
        : next
    );
  }, []);

  const scheduleViewport = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      refreshViewport();
    });
  }, [refreshViewport]);

  const bindScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      scrollRef.current = node;
      if (!node) return;

      observerRef.current = new ResizeObserver(scheduleViewport);
      observerRef.current.observe(node);
      refreshViewport();
      window.requestAnimationFrame(() => refreshViewport());
    },
    [refreshViewport, scheduleViewport]
  );

  useEffect(() => {
    window.addEventListener("resize", scheduleViewport);
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      window.removeEventListener("resize", scheduleViewport);
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
      }
    };
  }, [scheduleViewport]);

  const layout = useMemo(() => {
    const usableWidth = Math.max(0, viewport.width - GRID_PADDING * 2);
    const columnCount = Math.max(1, Math.floor((usableWidth + GRID_GAP) / (GRID_MIN_CARD_WIDTH + GRID_GAP)));
    const columnWidth = Math.max(
      GRID_MIN_CARD_WIDTH,
      (usableWidth - GRID_GAP * (columnCount - 1)) / columnCount
    );
    const cardHeight = Math.ceil((columnWidth * 4) / 3 + GRID_META_HEIGHT);
    const rowHeight = cardHeight + GRID_GAP;
    const rowCount = Math.ceil(itemCount / columnCount);
    const startRow = Math.max(0, Math.floor((viewport.scrollTop - GRID_PADDING) / rowHeight) - GRID_OVERSCAN_ROWS);
    const endRow = Math.min(
      rowCount,
      Math.ceil((viewport.scrollTop + viewport.height - GRID_PADDING) / rowHeight) + GRID_OVERSCAN_ROWS
    );
    const startIndex = startRow * columnCount;
    const endIndex = Math.min(itemCount, endRow * columnCount);
    const totalHeight = GRID_PADDING * 2 + Math.max(0, rowCount * rowHeight - GRID_GAP);

    return {
      cardHeight,
      columnCount,
      columnWidth,
      endIndex,
      rowHeight,
      startIndex,
      totalHeight
    };
  }, [itemCount, viewport.height, viewport.scrollTop, viewport.width]);

  return { layout, refreshViewport, scrollElementRef: scrollRef, scrollRef: bindScrollRef, setViewport };
}

function useVirtualPageGrid(itemCount: number) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<number | null>(null);
  const observerRef = useRef<ResizeObserver | null>(null);
  const [viewport, setViewport] = useState({ height: 0, scrollTop: 0, width: 0 });

  const refreshViewport = useCallback((scrollTop?: number) => {
    const element = scrollRef.current;
    if (!element) return;
    if (scrollTop !== undefined) {
      element.scrollTop = scrollTop;
    }
    const next = {
      height: element.clientHeight,
      scrollTop: element.scrollTop,
      width: element.clientWidth
    };
    setViewport((current) =>
      current.height === next.height && current.scrollTop === next.scrollTop && current.width === next.width
        ? current
        : next
    );
  }, []);

  const scheduleViewport = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = window.requestAnimationFrame(() => {
      frameRef.current = null;
      refreshViewport();
    });
  }, [refreshViewport]);

  const bindScrollRef = useCallback(
    (node: HTMLDivElement | null) => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      scrollRef.current = node;
      if (!node) return;

      observerRef.current = new ResizeObserver(scheduleViewport);
      observerRef.current.observe(node);
      refreshViewport();
      window.requestAnimationFrame(() => refreshViewport());
    },
    [refreshViewport, scheduleViewport]
  );

  useEffect(() => {
    window.addEventListener("resize", scheduleViewport);
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      window.removeEventListener("resize", scheduleViewport);
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
      }
    };
  }, [scheduleViewport]);

  const layout = useMemo(() => {
    const usableWidth = Math.max(0, viewport.width - PAGE_GRID_PADDING * 2);
    const columnCount = Math.max(1, Math.floor((usableWidth + PAGE_GRID_GAP) / (PAGE_THUMB_MIN_WIDTH + PAGE_GRID_GAP)));
    const columnWidth = Math.max(
      PAGE_THUMB_MIN_WIDTH,
      (usableWidth - PAGE_GRID_GAP * (columnCount - 1)) / columnCount
    );
    const cardHeight = Math.ceil((columnWidth * 4) / 3 + PAGE_THUMB_META_HEIGHT);
    const rowHeight = cardHeight + PAGE_GRID_GAP;
    const rowCount = Math.ceil(itemCount / columnCount);
    const startRow = Math.max(0, Math.floor((viewport.scrollTop - PAGE_GRID_PADDING) / rowHeight) - PAGE_GRID_OVERSCAN_ROWS);
    const endRow = Math.min(
      rowCount,
      Math.ceil((viewport.scrollTop + viewport.height - PAGE_GRID_PADDING) / rowHeight) + PAGE_GRID_OVERSCAN_ROWS
    );
    const startIndex = startRow * columnCount;
    const endIndex = Math.min(itemCount, endRow * columnCount);
    const totalHeight = PAGE_GRID_PADDING * 2 + Math.max(0, rowCount * rowHeight - PAGE_GRID_GAP);

    return {
      cardHeight,
      columnCount,
      columnWidth,
      endIndex,
      rowHeight,
      startIndex,
      totalHeight
    };
  }, [itemCount, viewport.height, viewport.scrollTop, viewport.width]);

  return { layout, refreshViewport, scrollElementRef: scrollRef, scrollRef: bindScrollRef, setViewport };
}

export default function App() {
  const [root, setRoot] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.libraryRoot) || SAMPLE_ROOT;
    } catch {
      return SAMPLE_ROOT;
    }
  });
  const [volumes, setVolumes] = useState<ComicVolume[]>([]);
  const [selected, setSelected] = useState<ComicVolume | null>(null);
  const [readerView, setReaderView] = useState<ReaderView>("preview");
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isClearingCache, setIsClearingCache] = useState(false);
  const [isClearCacheConfirmOpen, setIsClearCacheConfirmOpen] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress>(EMPTY_SCAN_PROGRESS);
  const [lastScanSummary, setLastScanSummary] = useState<ScanSummary>(EMPTY_SCAN_SUMMARY);
  const [isSkippedOpen, setIsSkippedOpen] = useState(false);
  const [cacheMessage, setCacheMessage] = useState("");
  const [releaseType, setReleaseType] = useState("all");
  const [creator, setCreator] = useState("all");
  const [derivativeWork, setDerivativeWork] = useState("all");
  const [language, setLanguage] = useState("all");
  const [tag, setTag] = useState("all");
  const [openFacets, setOpenFacets] = useState<Record<string, boolean>>({});
  const [sortMode, setSortMode] = useState<SortMode>("title_az");
  const [rules, setRules] = useState<MangaRules>(EMPTY_RULES);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [editing, setEditing] = useState<EditState | null>(null);
  const [pageThumbnailMap, setPageThumbnailMap] = useState<Record<string, string>>({});
  const [readerImageMap, setReaderImageMap] = useState<Record<string, string>>({});
  const [readerDisplayPath, setReaderDisplayPath] = useState<string | null>(null);
  const [readerImageReady, setReaderImageReady] = useState(true);
  const wallScrollTopRef = useRef(0);
  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const lastPageTurnAtRef = useRef(0);
  const pagePreviewTargetPageRef = useRef<number | null>(0);
  const filterScrollMemoryRef = useRef<Record<string, number>>({});
  const pendingCoverThumbnailsRef = useRef<Map<string, string>>(new Map());
  const coverThumbnailFrameRef = useRef(0);
  const pendingPageThumbnailsRef = useRef<Map<string, string>>(new Map());
  const pageThumbnailFrameRef = useRef(0);

  const effectiveVolumes = useMemo(
    () => sortComicVolumes(volumes.map((volume) => applyRulesToVolume(volume, rules)), sortMode),
    [rules, sortMode, volumes]
  );
  const indexedVolumes = useMemo(() => effectiveVolumes.map(indexVolume), [effectiveVolumes]);
  const deferredQuery = useDeferredValue(query);
  const releaseFacetItems = useMemo(
    () => filterIndexedVolumes(indexedVolumes, { creator, derivativeWork, language, query: deferredQuery, tag }),
    [creator, deferredQuery, derivativeWork, indexedVolumes, language, tag]
  );
  const creatorFacetItems = useMemo(
    () => filterIndexedVolumes(indexedVolumes, { derivativeWork, language, query: deferredQuery, releaseType, tag }),
    [deferredQuery, derivativeWork, indexedVolumes, language, releaseType, tag]
  );
  const derivativeFacetItems = useMemo(
    () => filterIndexedVolumes(indexedVolumes, { creator, language, query: deferredQuery, releaseType, tag }),
    [creator, deferredQuery, indexedVolumes, language, releaseType, tag]
  );
  const languageFacetItems = useMemo(
    () => filterIndexedVolumes(indexedVolumes, { creator, derivativeWork, query: deferredQuery, releaseType, tag }),
    [creator, deferredQuery, derivativeWork, indexedVolumes, releaseType, tag]
  );
  const tagFacetItems = useMemo(
    () => filterIndexedVolumes(indexedVolumes, { creator, derivativeWork, language, query: deferredQuery, releaseType }),
    [creator, deferredQuery, derivativeWork, indexedVolumes, language, releaseType]
  );
  const releaseTypeCounts = useMemo(() => countBy(releaseFacetItems, (item) => item.meta.kind), [releaseFacetItems]);
  const languageCounts = useMemo(() => countBy(languageFacetItems, (item) => item.meta.language), [languageFacetItems]);
  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of tagFacetItems) {
      for (const tag of displayTags(item.meta.tags)) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || naturalCompare(a[0], b[0]))
      .slice(0, 40);
  }, [tagFacetItems]);
  const topTagNames = useMemo(() => topTags.map(([name]) => name), [topTags]);
  const topCreators = useMemo(() => {
    return Array.from(countBy(creatorFacetItems, (item) => item.creatorName).entries())
      .sort((a, b) => windowsNameCompare(a[0], b[0]) || b[1] - a[1]);
  }, [creatorFacetItems]);
  const topDerivativeWorks = useMemo(() => {
    return Array.from(countBy(derivativeFacetItems, (item) => item.meta.parody).entries())
      .filter(([name]) => !isReleaseLikeLabel(name))
      .sort((a, b) => windowsNameCompare(a[0], b[0]) || b[1] - a[1]);
  }, [derivativeFacetItems]);
  const filtered = useMemo(() => {
    return filterIndexedVolumes(indexedVolumes, { creator, derivativeWork, language, query: deferredQuery, releaseType, tag });
  }, [creator, deferredQuery, derivativeWork, indexedVolumes, language, releaseType, tag]);

  const virtualGrid = useVirtualGrid(filtered.length);
  const pageGrid = useVirtualPageGrid(selected?.images.length ?? 0);
  const visibleVolumes = useMemo(
    () => filtered.slice(virtualGrid.layout.startIndex, virtualGrid.layout.endIndex),
    [filtered, virtualGrid.layout.endIndex, virtualGrid.layout.startIndex]
  );
  const visiblePageImages = useMemo(
    () => selected?.images.slice(pageGrid.layout.startIndex, pageGrid.layout.endIndex) ?? [],
    [pageGrid.layout.endIndex, pageGrid.layout.startIndex, selected]
  );

  function toggleFacet(key: string) {
    setOpenFacets((items) => ({ ...items, [key]: !items[key] }));
  }

  async function scan() {
    setError("");
    setCacheMessage("");
    setScanProgress({
      ...EMPTY_SCAN_PROGRESS,
      phase: "\u6b63\u5728\u542f\u52a8\u626b\u63cf"
    });
    setLastScanSummary(EMPTY_SCAN_SUMMARY);
    setIsLoading(true);
    try {
      const [nextRules, result] = await Promise.all([
        invoke<MangaRules>("load_rules", { root }),
        invoke<ComicVolume[]>("scan_library", { root })
      ]);
      setRules(normalizeRules(nextRules));
      setVolumes(result);
      setSelected(null);
      setPage(0);
      setCreator("all");
      setDerivativeWork("all");
      setTag("all");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoading(false);
    }
  }

  useEffect(() => {
    try {
      if (root.trim()) {
        localStorage.setItem(STORAGE_KEYS.libraryRoot, root);
      } else {
        localStorage.removeItem(STORAGE_KEYS.libraryRoot);
      }
    } catch {
      // Ignore localStorage failures; scanning still works with the current input value.
    }
  }, [root]);

  async function clearCache() {
    setError("");
    setCacheMessage("");
    setIsClearingCache(true);
    try {
      const removed = await invoke<number>("clear_thumbnail_cache");
      setCacheMessage(`${UI.cacheCleared} ${removed} ${UI.cacheFiles}`);
      setVolumes((items) => items.map((item) => ({ ...item, thumbnail_path: null })));
      setPageThumbnailMap({});
      setReaderImageMap({});
      setReaderDisplayPath(null);
      setIsClearCacheConfirmOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsClearingCache(false);
    }
  }

  async function openVolume(volume: ComicVolume) {
    clearTextSelection();
    try {
      await invoke("open_folder", { path: volume.folder_path });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function closeReader() {
    clearTextSelection();
    setSelected(null);
    setReaderView("preview");
    setPage(0);
  }

  function startReading(pageIndex: number) {
    clearTextSelection();
    setPage(pageIndex);
    setReaderView("reader");
  }

  function returnToPagePreview() {
    clearTextSelection();
    pagePreviewTargetPageRef.current = page;
    setReaderView("preview");
  }

  function canTurnPageNow() {
    const now = window.performance.now();
    if (now - lastPageTurnAtRef.current < 160) {
      return false;
    }
    lastPageTurnAtRef.current = now;
    return true;
  }

  function previousPage() {
    if (!canTurnPageNow()) return;
    setPage((value) => Math.max(0, value - 1));
  }

  function nextPage() {
    if (!selected) return;
    if (!canTurnPageNow()) return;
    setPage((value) => Math.min(selected.images.length - 1, value + 1));
  }

  function goToPage(pageNumber: number) {
    if (!selected || !Number.isFinite(pageNumber)) return;
    const nextPageIndex = Math.min(selected.images.length - 1, Math.max(0, Math.floor(pageNumber) - 1));
    setPage(nextPageIndex);
  }

  function turnPageFromReaderClick(event: React.MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    if (x < rect.width * 0.35) {
      previousPage();
    } else {
      nextPage();
    }
  }

  function openEditor(volume: ComicVolume) {
    const sourceVolume = volumes.find((item) => item.id === volume.id) ?? volume;
    const override = rules.overrides[sourceVolume.folder_path];
    const baseMeta = override ? { ...sourceVolume.meta, ...override } : sourceVolume.meta;
    const originalCreator = normalizeCreatorName(baseMeta.circle, baseMeta.author);
    const canonicalCreator = originalCreator ? rules.creator_aliases[originalCreator] ?? originalCreator : null;
    setContextMenu(null);
    setEditing({
      volume,
      draft: makeEditableOverride(baseMeta, rules),
      originalParody: baseMeta.parody,
      saveParodyAlias: false,
      originalCreator: canonicalCreator,
      saveCreatorAlias: false
    });
  }

  async function saveEditingRule() {
    if (!editing) return;
    const draft = normalizeOverride(editing.draft);

    const parodyAliases = { ...rules.parody_aliases };
    if (
      editing.saveParodyAlias &&
      editing.originalParody &&
      draft.parody &&
      editing.originalParody !== draft.parody
    ) {
      parodyAliases[editing.originalParody] = draft.parody;
    }
    const creatorAliases = { ...rules.creator_aliases };
    const nextCreator = normalizeCreatorName(draft.circle, draft.author);
    if (
      editing.saveCreatorAlias &&
      editing.originalCreator &&
      nextCreator &&
      editing.originalCreator !== nextCreator
    ) {
      creatorAliases[editing.originalCreator] = nextCreator;
    }

    const nextRules = {
      ...rules,
      version: 1,
      overrides: {
        ...rules.overrides,
        [editing.volume.folder_path]: draft
      },
      parody_aliases: parodyAliases,
      creator_aliases: creatorAliases
    };

    const normalizedNextRules = normalizeRules(nextRules);
    const nextIndexedVolumes = volumes.map((volume) => indexVolume(applyRulesToVolume(volume, normalizedNextRules)));
    let nextDerivativeWork = derivativeWork;
    if (
      editing.originalParody &&
      draft.parody &&
      editing.originalParody !== draft.parody &&
      derivativeWork === editing.originalParody
    ) {
      const currentFilterStillHasItems =
        filterIndexedVolumes(nextIndexedVolumes, { creator, derivativeWork, language, query: deferredQuery, releaseType, tag }).length > 0;
      if (!currentFilterStillHasItems) {
        nextDerivativeWork = draft.parody;
        setDerivativeWork(draft.parody);
      }
    }
    if (
      editing.originalCreator &&
      nextCreator &&
      editing.originalCreator !== nextCreator &&
      creator === editing.originalCreator
    ) {
      const currentFilterStillHasItems =
        filterIndexedVolumes(nextIndexedVolumes, {
          creator,
          derivativeWork: nextDerivativeWork,
          language,
          query: deferredQuery,
          releaseType,
          tag
        }).length > 0;
      if (!currentFilterStillHasItems) {
        setCreator(nextCreator);
      }
    }

    setRules(normalizedNextRules);
    setEditing(null);
    setCacheMessage(UI.ruleSaved);
    try {
      await invoke("save_rules", { root, rules: nextRules });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function filterButton(key: string) {
    const count = key === "all" ? releaseFacetItems.length : releaseTypeCounts.get(key) ?? 0;
    return (
      <button
        key={key}
        className={`flex w-full items-center gap-2 rounded px-3 py-2 text-left ${
          releaseType === key ? "bg-cyan-950/70 text-cyan-100" : "text-zinc-400 hover:bg-zinc-800"
        }`}
        onClick={() => setReleaseType(key)}
      >
        <span className="truncate">{releaseTypeLabels[key]}</span>
        <span className="ml-auto shrink-0 text-xs text-zinc-500">{count}</span>
      </button>
    );
  }

  useEffect(() => {
    let unlisten: (() => void) | null = null;

    void listen<ScanProgress>("scan-progress", (event) => {
      const progress = event.payload;
      setScanProgress(progress);
      const skippedBuckets =
        progress.skipped_buckets?.length > 0
          ? progress.skipped_buckets
          : fallbackSkippedBuckets(progress);
      const skippedCount =
        skippedBuckets.reduce((total, bucket) => total + bucket.count, 0) ||
        progress.skipped_pdf + progress.skipped_archive + progress.skipped_other;

      if (progress.phase === "\u626b\u63cf\u5b8c\u6210" || skippedCount > 0) {
        setLastScanSummary({
          skipped_pdf: progress.skipped_pdf,
          skipped_archive: progress.skipped_archive,
          skipped_other: progress.skipped_other,
          skipped_pdf_samples: progress.skipped_pdf_samples,
          skipped_archive_samples: progress.skipped_archive_samples,
          skipped_other_samples: progress.skipped_other_samples,
          skipped_buckets: skippedBuckets
        });
      }
    }).then((handler) => {
      unlisten = handler;
    });

    return () => {
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | null = null;

    void listen<ThumbnailReady>("thumbnail-ready", (event) => {
      pendingCoverThumbnailsRef.current.set(event.payload.volume_id, event.payload.thumbnail_path);
      if (coverThumbnailFrameRef.current) return;
      coverThumbnailFrameRef.current = window.requestAnimationFrame(() => {
        coverThumbnailFrameRef.current = 0;
        const pending = pendingCoverThumbnailsRef.current;
        pendingCoverThumbnailsRef.current = new Map();
        setVolumes((items) => {
          let changed = false;
          const nextItems = items.map((item) => {
            const thumbnailPath = pending.get(item.id);
            if (!thumbnailPath || item.thumbnail_path === thumbnailPath) return item;
            changed = true;
            return { ...item, thumbnail_path: thumbnailPath };
          });
          return changed ? nextItems : items;
        });
      });
    }).then((handler) => {
      unlisten = handler;
    });

    return () => {
      if (coverThumbnailFrameRef.current) {
        window.cancelAnimationFrame(coverThumbnailFrameRef.current);
        coverThumbnailFrameRef.current = 0;
      }
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!selected) return;
      if (event.key === "Escape") {
        if (readerView === "reader") {
          returnToPagePreview();
        } else {
          closeReader();
        }
      }
      if (readerView !== "reader") return;
      if (event.repeat) return;
      if (event.key === "ArrowLeft") previousPage();
      if (event.key === "ArrowRight") nextPage();
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [page, readerView, selected]);

  useEffect(() => {
    const element = virtualGrid.scrollElementRef.current;
    if (!element) return;
    wallScrollTopRef.current = 0;
    element.scrollTop = 0;
    virtualGrid.setViewport((value) => ({ ...value, scrollTop: 0 }));
  }, [creator, derivativeWork, language, releaseType, sortMode, tag, deferredQuery, virtualGrid.scrollElementRef, virtualGrid.setViewport]);

  useLayoutEffect(() => {
    if (selected) return;

    const scrollTop = wallScrollTopRef.current;
    let secondFrame = 0;
    virtualGrid.refreshViewport(scrollTop);
    const frame = window.requestAnimationFrame(() => {
      virtualGrid.refreshViewport(scrollTop);
      secondFrame = window.requestAnimationFrame(() => virtualGrid.refreshViewport(scrollTop));
    });

    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [selected, virtualGrid.refreshViewport]);

  useLayoutEffect(() => {
    if (!selected || readerView !== "preview") return;

    const targetPage = pagePreviewTargetPageRef.current ?? 0;
    const targetRow = Math.floor(targetPage / Math.max(1, pageGrid.layout.columnCount));
    const targetScrollTop = Math.max(0, PAGE_GRID_PADDING + targetRow * pageGrid.layout.rowHeight - PAGE_GRID_GAP);
    pagePreviewTargetPageRef.current = null;
    let secondFrame = 0;
    pageGrid.refreshViewport(targetScrollTop);
    const frame = window.requestAnimationFrame(() => {
      pageGrid.refreshViewport(targetScrollTop);
      secondFrame = window.requestAnimationFrame(() => pageGrid.refreshViewport(targetScrollTop));
    });

    return () => {
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [pageGrid.refreshViewport, readerView, selected]);

  const appWindow = getCurrentWindow();
  const currentImage = selected?.images[page];

  function settleReaderImage() {
    readerScrollRef.current?.scrollTo({ top: 0 });
    window.requestAnimationFrame(() => setReaderImageReady(true));
  }

  const translatedCount = languageCounts.get("zh") ?? 0;
  const languageUnknownCount = languageCounts.get("unknown") ?? 0;
  const unsortedCount = releaseTypeCounts.get("unknown") ?? 0;
  const releaseFacetOptions: Array<[string, number]> = releaseSection
    .filter((key) => key !== "all")
    .map((key): [string, number] => [key, releaseTypeCounts.get(key) ?? 0])
    .filter(([, count]) => count > 0);
  if (unsortedCount > 0 && !releaseFacetOptions.some(([key]) => key === "unknown")) {
    releaseFacetOptions.push(["unknown", unsortedCount]);
  }
  const languageFacetOptions = ([
    ["zh", translatedCount],
    ["unknown", languageUnknownCount]
  ] as Array<[string, number]>).filter(([, count]) => count > 0);
  const firstVirtualIndex = virtualGrid.layout.startIndex;
  const firstPageVirtualIndex = pageGrid.layout.startIndex;
  const scanPercent =
    scanProgress.total > 0 ? Math.min(100, Math.round((scanProgress.current / scanProgress.total) * 100)) : null;
  const isBackgroundCovering = !isLoading && scanProgress.total > 0 && scanProgress.current < scanProgress.total;
  const skippedBuckets =
    lastScanSummary.skipped_buckets.length > 0 ? lastScanSummary.skipped_buckets : fallbackSkippedBuckets(lastScanSummary);
  const skippedTotal = skippedBuckets.reduce((total, bucket) => total + bucket.count, 0);

  return (
    <div className="flex h-full flex-col bg-[#0b0f14] text-zinc-200" onClick={() => setContextMenu(null)}>
      <ResizeHandle direction="North" className="left-16 right-40 top-0 h-1 cursor-n-resize" />
      <ResizeHandle direction="South" className="bottom-0 left-4 right-4 h-1 cursor-s-resize" />
      <ResizeHandle direction="West" className="bottom-4 left-0 top-10 w-1 cursor-w-resize" />
      <ResizeHandle direction="East" className="bottom-4 right-0 top-10 w-1 cursor-e-resize" />
      <header className="flex h-9 shrink-0 items-center border-b border-zinc-800 bg-[#101722]">
        <div
          className="flex h-full w-60 items-center gap-2 px-3 text-xs text-zinc-400"
          onMouseDown={(event) => {
            if (event.button === 0) runWindowAction(() => appWindow.startDragging());
          }}
          onDoubleClick={() => runWindowAction(() => appWindow.toggleMaximize())}
        >
          <Grid3X3 size={14} />
          <span className="font-medium text-zinc-300">{UI.appName}</span>
        </div>
        <div
          className="h-full flex-1"
          onMouseDown={(event) => {
            if (event.button === 0) runWindowAction(() => appWindow.startDragging());
          }}
          onDoubleClick={() => runWindowAction(() => appWindow.toggleMaximize())}
        />
        <button
          className="relative z-[60] grid h-9 w-11 place-items-center hover:bg-zinc-800"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => runWindowAction(() => appWindow.minimize())}
        >
          <Minus size={14} />
        </button>
        <button
          className="relative z-[60] grid h-9 w-11 place-items-center hover:bg-zinc-800"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => runWindowAction(() => appWindow.toggleMaximize())}
        >
          <Maximize2 size={13} />
        </button>
        <button
          className="relative z-[60] grid h-9 w-11 place-items-center hover:bg-red-600"
          onMouseDown={(event) => event.stopPropagation()}
          onClick={() => runWindowAction(() => appWindow.close())}
        >
          <X size={15} />
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        {selected && readerView === "reader" ? null : (
        <aside className="flex w-80 shrink-0 flex-col border-r border-zinc-800 bg-[#0f141c]">
          <div className="flex h-12 items-center gap-2 border-b border-zinc-800 px-3 text-sm font-semibold">
            <PanelLeft size={16} />
            {UI.library}
          </div>
          <div className="min-h-0 flex-1 overflow-y-scroll overflow-x-hidden p-2 [scrollbar-gutter:stable] reader-scrollbar">
            <button
              className="mb-2 flex w-full items-center gap-2 rounded bg-zinc-800 px-3 py-2 text-left text-sm hover:bg-zinc-700"
              onClick={() => {
                setReleaseType("all");
                setLanguage("all");
                setCreator("all");
                setDerivativeWork("all");
                setTag("all");
              }}
            >
              <Library size={16} />
              {UI.all}
              <span className="ml-auto text-xs text-zinc-500">{effectiveVolumes.length}</span>
            </button>

            <FacetSection
              allCount={releaseFacetItems.length}
              allLabel={UI.all}
              getLabel={(key) => releaseTypeLabels[key] ?? key}
              isOpen={Boolean(openFacets.release)}
              items={releaseFacetOptions}
              onChange={setReleaseType}
              onToggle={() => toggleFacet("release")}
              resetLabel={UI.reset}
              title={UI.releaseType}
              value={releaseType}
            />
            <FacetSection
              allCount={languageFacetItems.length}
              allLabel={UI.all}
              getLabel={(key) => (key === "zh" ? UI.chinese : UI.unsortedOther)}
              isOpen={Boolean(openFacets.language)}
              items={languageFacetOptions}
              onChange={setLanguage}
              onToggle={() => toggleFacet("language")}
              resetLabel={UI.reset}
              title={UI.language}
              value={language}
            />
            <FacetSection
              allCount={creatorFacetItems.length}
              allLabel={UI.allCreators}
              isOpen={Boolean(openFacets.creator)}
              items={topCreators}
              onChange={setCreator}
              onToggle={() => toggleFacet("creator")}
              resetLabel={UI.reset}
              title={UI.allCreators}
              value={creator}
            />
            <FacetSection
              allCount={derivativeFacetItems.length}
              allLabel={UI.allDerivative}
              isOpen={Boolean(openFacets.derivative)}
              items={topDerivativeWorks}
              onChange={setDerivativeWork}
              onToggle={() => toggleFacet("derivative")}
              resetLabel={UI.reset}
              title={UI.allDerivative}
              value={derivativeWork}
            />
            <FacetSection
              allCount={tagFacetItems.length}
              allLabel={UI.allTags}
              isOpen={Boolean(openFacets.tag)}
              items={topTags}
              onChange={setTag}
              onToggle={() => toggleFacet("tag")}
              resetLabel={UI.reset}
              title={UI.tags}
              value={tag}
            />
          </div>
          <div className="mt-auto border-t border-zinc-800 p-3">
            <div className="mb-2 text-xs uppercase tracking-wide text-zinc-500">{UI.libraryRoot}</div>
            <input
              className="mb-2 w-full rounded border border-zinc-700 bg-[#0b0f14] px-2 py-2 text-xs outline-none focus:border-cyan-500"
              value={root}
              onChange={(event) => setRoot(event.target.value)}
            />
            <button
              className="flex w-full items-center justify-center gap-2 rounded bg-cyan-600 px-3 py-2 text-sm font-medium text-white hover:bg-cyan-500 disabled:opacity-60"
              onClick={scan}
              disabled={isLoading}
            >
              <FolderOpen size={15} />
              {isLoading ? UI.scanning : UI.scan}
            </button>
            <button
              className="mt-2 flex w-full items-center justify-center gap-2 rounded border border-zinc-700 px-3 py-2 text-xs text-zinc-400 hover:bg-zinc-800 disabled:opacity-60"
              onClick={() => setIsClearCacheConfirmOpen(true)}
              disabled={isLoading || isClearingCache}
            >
              <Trash2 size={14} />
              {isClearingCache ? UI.clearingCache : UI.clearCache}
            </button>
            {cacheMessage ? <div className="mt-2 text-xs text-zinc-500">{cacheMessage}</div> : null}
            {skippedTotal > 0 ? (
              <div className="mt-2 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-100">
                <button
                  className="flex w-full items-center justify-between text-left"
                  onClick={() => setIsSkippedOpen((value) => !value)}
                >
                  <span>{UI.skippedFiles}</span>
                  <span>{isSkippedOpen ? "收起" : "展开"}</span>
                </button>
                <div className="mt-1 text-amber-200/80">{UI.skippedTotal} {skippedTotal} {UI.skippedItems}</div>
                {isSkippedOpen ? (
                  <div className="mt-2 max-h-64 space-y-2 overflow-auto pr-1 text-[11px] text-amber-100/80 reader-scrollbar">
                    {skippedBuckets.map((bucket) => {
                      const extensions = skippedBucketExtensions(bucket);
                      return (
                        <div key={bucket.key} className="rounded border border-amber-500/20 bg-black/10 p-2">
                          <div className="mb-1 flex items-center justify-between gap-2 font-medium text-amber-100">
                            <span>{bucket.label}</span>
                            <span className="shrink-0">{bucket.count}</span>
                          </div>
                          <div className="mb-1 text-amber-100/70">{bucket.advice}</div>
                          {extensions ? (
                            <div className="mb-1 text-amber-100/60">
                              {UI.skippedExtensions}: {extensions}
                            </div>
                          ) : null}
                          {bucket.samples.map((path) => (
                            <div key={path} className="truncate" title={path}>
                              {path}
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </aside>
        )}

        <main className={`min-w-0 flex-1 ${selected && readerView === "reader" ? "bg-black" : "bg-[#0b0f14]"}`}>
          {selected ? (
            <section className="flex h-full flex-col">
              <div className="flex h-12 shrink-0 items-center gap-3 border-b border-zinc-800 bg-[#101722] px-4">
                <button
                  className="flex w-36 shrink-0 items-center justify-center rounded border border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-800"
                  onClick={() => {
                    if (readerView === "reader") {
                      returnToPagePreview();
                    } else {
                      closeReader();
                    }
                  }}
                >
                  {readerView === "reader" ? UI.backToPreview : UI.back}
                </button>
                <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                  <button className="shrink-0 text-zinc-500 hover:text-zinc-200" onClick={closeReader}>
                    {UI.wall}
                  </button>
                  <span className="shrink-0 text-zinc-700">/</span>
                  <button
                    className={`min-w-0 truncate text-left hover:text-zinc-100 ${
                      readerView === "preview" ? "font-medium text-zinc-100" : "text-zinc-400"
                    }`}
                    onClick={returnToPagePreview}
                  >
                    {selected.title}
                  </button>
                  {readerView === "reader" ? (
                    <>
                      <span className="shrink-0 text-zinc-700">/</span>
                      <span className="shrink-0 font-medium text-zinc-100">
                        {page + 1} / {selected.images.length}
                      </span>
                      <input
                        className="h-7 w-20 rounded border border-zinc-700 bg-[#0b0f14] px-2 text-xs text-zinc-200 outline-none focus:border-cyan-500"
                        min={1}
                        max={selected.images.length}
                        type="number"
                        value={page + 1}
                        onChange={(event) => goToPage(Number(event.target.value))}
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => event.stopPropagation()}
                      />
                    </>
                  ) : null}
                  {selected.meta.parody ? <span className="shrink-0 text-zinc-500">/ {selected.meta.parody}</span> : null}
                </div>
                <div className="text-xs text-zinc-400">
                  {readerView === "reader" ? `${page + 1} / ${selected.images.length}` : `${selected.images.length}${UI.pageCount}`}
                </div>
              </div>
              {readerView === "preview" ? (
                <div
                  ref={pageGrid.scrollRef}
                  className="min-h-0 flex-1 overflow-auto bg-[#0b0f14] [overflow-anchor:none] reader-scrollbar"
                  onScroll={(event) => {
                    const element = event.currentTarget;
                    pageGrid.setViewport((value) => ({
                      ...value,
                      height: element.clientHeight,
                      scrollTop: element.scrollTop,
                      width: element.clientWidth
                    }));
                  }}
                >
                  {selected.images.length === 0 ? (
                    <div className="grid h-full place-items-center text-sm text-zinc-500">{UI.noImages}</div>
                  ) : (
                    <div className="relative [overflow-anchor:none]" style={{ height: pageGrid.layout.totalHeight }}>
                      {visiblePageImages.map((image, offset) => {
                        const index = firstPageVirtualIndex + offset;
                        const column = index % pageGrid.layout.columnCount;
                        const row = Math.floor(index / pageGrid.layout.columnCount);
                        const x = PAGE_GRID_PADDING + column * (pageGrid.layout.columnWidth + PAGE_GRID_GAP);
                        const y = PAGE_GRID_PADDING + row * pageGrid.layout.rowHeight;
                        const pageThumbnail = pageThumbnailMap[image.path];

                        return (
                          <button
                            key={`${image.path}-${index}`}
                            className="group absolute overflow-hidden rounded border border-zinc-800 bg-[#101722] text-left shadow-sm [overflow-anchor:none] hover:border-cyan-600"
                            onClick={() => startReading(index)}
                            style={{
                              height: pageGrid.layout.cardHeight,
                              transform: `translate3d(${x}px, ${y}px, 0)`,
                              width: pageGrid.layout.columnWidth
                            }}
                            title={image.name}
                          >
                            <div className="aspect-[3/4] bg-black p-1">
                              <img
                                className="h-full w-full object-contain [overflow-anchor:none] transition group-hover:scale-[1.015]"
                                src={asset(pageThumbnail ?? image.path)}
                                alt={image.name}
                                loading="lazy"
                                decoding="async"
                              />
                            </div>
                            <div className="flex h-8 items-center justify-between gap-3 px-3 text-xs text-zinc-500">
                              <span className="min-w-0 truncate">{image.name}</span>
                              <span className="shrink-0 rounded bg-zinc-900 px-1.5 py-0.5 text-zinc-500">{index + 1}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 flex-col bg-black">
                  <div
                    ref={readerScrollRef}
                    className="min-h-0 flex-1 cursor-pointer overflow-auto reader-scrollbar"
                    onClick={turnPageFromReaderClick}
                  >
                    {currentImage && readerDisplayPath ? (
                      <div className="mx-auto flex min-h-full w-full max-w-[1200px] items-start justify-center px-4 py-6">
                        <img
                          className={`block h-auto max-w-full select-none transition-opacity duration-100 ${
                            readerImageReady ? "opacity-100" : "opacity-0"
                          }`}
                          src={asset(readerDisplayPath)}
                          alt={currentImage.name}
                          draggable={false}
                          onLoad={settleReaderImage}
                          onError={() => setReaderImageReady(true)}
                        />
                      </div>
                    ) : currentImage ? (
                      <div className="grid h-full place-items-center text-sm text-zinc-600">{UI.scanning}</div>
                    ) : (
                      <div className="grid h-full place-items-center text-zinc-500">{UI.noImages}</div>
                    )}
                  </div>
                  <div className="flex h-14 shrink-0 items-center justify-center border-t border-zinc-900 bg-black">
                    <div
                      className="flex items-center gap-2 rounded border border-zinc-700 bg-[#101722]/95 px-2 py-1.5 text-sm text-zinc-200 shadow-2xl"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <button
                        className="grid h-8 w-8 place-items-center rounded hover:bg-zinc-800 disabled:opacity-40"
                        onClick={previousPage}
                        disabled={page <= 0}
                        title="上一页"
                      >
                        <ChevronLeft size={18} />
                      </button>
                      <div className="min-w-20 text-center text-xs text-zinc-400">
                        {page + 1} / {selected.images.length}
                      </div>
                      <button
                        className="grid h-8 w-8 place-items-center rounded hover:bg-zinc-800 disabled:opacity-40"
                        onClick={nextPage}
                        disabled={page >= selected.images.length - 1}
                        title="下一页"
                      >
                        <ChevronRight size={18} />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>
          ) : (
            <section className="flex h-full flex-col">
              <div className="flex h-12 shrink-0 items-center gap-3 border-b border-zinc-800 bg-[#101722] px-4">
                <div className="text-sm font-semibold">{UI.wall}</div>
                <SortMenu value={sortMode} onChange={setSortMode} />
                <div className="text-xs text-zinc-500">
                  {filtered.length} / {effectiveVolumes.length}
                </div>
                <div className="relative ml-auto w-96">
                  <Search className="absolute left-2 top-2.5 text-zinc-500" size={15} />
                  <input
                    className="w-full rounded border border-zinc-700 bg-[#0b0f14] py-2 pl-8 pr-3 text-sm outline-none focus:border-cyan-500"
                    placeholder={UI.search}
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </div>
              </div>
              {error ? <div className="border-b border-red-900 bg-red-950/40 px-4 py-2 text-sm text-red-200">{error}</div> : null}

              <div
                ref={virtualGrid.scrollRef}
                className="min-h-0 flex-1 overflow-auto reader-scrollbar"
                onScroll={(event) => {
                  const element = event.currentTarget;
                  wallScrollTopRef.current = element.scrollTop;
                  virtualGrid.setViewport((value) => ({
                    ...value,
                    height: element.clientHeight,
                    scrollTop: element.scrollTop,
                    width: element.clientWidth
                  }));
                }}
              >
                {filtered.length === 0 ? (
                  <div className="grid h-full place-items-center text-sm text-zinc-500">{UI.empty}</div>
                ) : (
                  <div className="relative" style={{ height: virtualGrid.layout.totalHeight }}>
                    {visibleVolumes.map((volume, offset) => {
                      const index = firstVirtualIndex + offset;
                      const column = index % virtualGrid.layout.columnCount;
                      const row = Math.floor(index / virtualGrid.layout.columnCount);
                      const x = GRID_PADDING + column * (virtualGrid.layout.columnWidth + GRID_GAP);
                      const y = GRID_PADDING + row * virtualGrid.layout.rowHeight;

                      return (
                      <button
                        key={volume.id}
                        className="group absolute overflow-hidden rounded border border-zinc-800 bg-[#101722] text-left hover:border-cyan-600"
                        onClick={() => openVolume(volume)}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setContextMenu({ x: event.clientX, y: event.clientY, volume });
                        }}
                        style={{
                          height: virtualGrid.layout.cardHeight,
                          transform: `translate3d(${x}px, ${y}px, 0)`,
                          width: virtualGrid.layout.columnWidth
                        }}
                        title={volume.meta.raw_name}
                      >
                        <div className="aspect-[3/4] bg-zinc-900">
                          {volume.thumbnail_path ? (
                            <img
                              className="h-full w-full object-cover object-left transition group-hover:scale-[1.02]"
                              src={asset(volume.thumbnail_path)}
                              alt={volume.title}
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <div className="grid h-full place-items-center text-zinc-600">{UI.noCover}</div>
                          )}
                        </div>
                        <div className="space-y-1.5 p-2">
                          <div className="line-clamp-2 min-h-10 text-sm font-medium leading-5 text-zinc-100">{volume.title}</div>
                          <div className="truncate text-xs text-zinc-500">
                            {normalizeCreatorName(volume.meta.circle, volume.meta.author) ?? UI.unknownAuthor}
                          </div>
                          <div className="flex items-center gap-1 overflow-hidden text-xs">
                            <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-400">
                              {volume.meta.event ?? releaseTypeLabels[volume.meta.kind] ?? UI.other}
                            </span>
                            {volume.meta.parody ? (
                              <span className="truncate rounded bg-cyan-950/60 px-1.5 py-0.5 text-cyan-200">{volume.meta.parody}</span>
                            ) : null}
                          </div>
                          <div className="flex items-center justify-between text-xs text-zinc-500">
                            <span>{volume.meta.language === "zh" ? UI.chineseTl : UI.languageUnknown}</span>
                            <span>{volume.images.length}p</span>
                          </div>
                        </div>
                      </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
          )}
        </main>
      </div>
      {contextMenu ? (
        <div
          className="fixed z-[120] w-44 rounded border border-zinc-700 bg-[#101722] p-1 text-sm text-zinc-200 shadow-2xl"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            className="w-full rounded px-3 py-2 text-left hover:bg-zinc-800"
            onClick={() => {
              const volume = contextMenu.volume;
              setContextMenu(null);
              void openVolume(volume);
            }}
          >
            {UI.openFolder}
          </button>
          <button
            className="w-full rounded px-3 py-2 text-left hover:bg-zinc-800"
            onClick={() => openEditor(contextMenu.volume)}
          >
            {UI.editMeta}
          </button>
        </div>
      ) : null}
      {isClearCacheConfirmOpen ? (
        <div className="fixed inset-0 z-[115] grid place-items-center bg-black/70 p-6 backdrop-blur-sm">
          <div
            className="w-[min(420px,calc(100vw-48px))] rounded border border-zinc-700 bg-[#101722] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="border-b border-zinc-800 px-4 py-3">
              <div className="text-sm font-semibold text-zinc-100">{UI.confirmClearCacheTitle}</div>
            </div>
            <div className="space-y-3 p-4 text-sm text-zinc-300">
              <div>{UI.confirmClearCacheBody}</div>
            </div>
            <div className="flex justify-end gap-2 border-t border-zinc-800 px-4 py-3">
              <button
                className="rounded border border-zinc-700 px-3 py-2 text-sm hover:bg-zinc-800"
                onClick={() => setIsClearCacheConfirmOpen(false)}
                disabled={isClearingCache}
              >
                {UI.cancel}
              </button>
              <button
                className="rounded bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-500 disabled:opacity-60"
                onClick={clearCache}
                disabled={isClearingCache}
              >
                {isClearingCache ? UI.clearingCache : UI.confirmClearCacheAction}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {editing ? (
        <div className="fixed inset-0 z-[110] grid place-items-center bg-black/70 p-6 backdrop-blur-sm">
          <div
            className="w-[min(720px,calc(100vw-48px))] rounded border border-zinc-700 bg-[#101722] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="border-b border-zinc-800 px-4 py-3">
              <div className="text-sm font-semibold text-zinc-100">{UI.editMeta}</div>
              <div className="mt-1 flex gap-1 text-xs text-zinc-500">
                <span className="shrink-0">{UI.currentFolder}:</span>
                <span
                  className="min-w-0 flex-1 cursor-text select-text truncate text-left [direction:rtl]"
                  title={editing.volume.folder_path}
                  onClick={(event) => event.stopPropagation()}
                >
                  {editing.volume.folder_path}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 p-4 text-sm">
              <label className="col-span-2 space-y-1">
                <span className="text-xs text-zinc-500">{UI.title}</span>
                <input
                  className="w-full rounded border border-zinc-700 bg-[#0b0f14] px-2 py-2 outline-none focus:border-cyan-500"
                  value={editing.draft.display_title}
                  onChange={(event) =>
                    setEditing({ ...editing, draft: { ...editing.draft, display_title: event.target.value } })
                  }
                />
              </label>
              <div className="col-span-2 space-y-1">
                <span className="text-xs text-zinc-500">{UI.allCreators}</span>
                <CategoryPicker
                  options={topCreators}
                  value={editing.draft.circle ?? ""}
                  placeholder={UI.allCreators}
                  onChange={(value) => setEditing({ ...editing, draft: { ...editing.draft, author: null, circle: value || null } })}
                />
                {editing.originalCreator &&
                editing.draft.circle &&
                editing.originalCreator !== normalizeCreatorName(editing.draft.circle, editing.draft.author) ? (
                  <label className="flex items-center gap-2 pt-1 text-xs text-zinc-400">
                    <input
                      type="checkbox"
                      checked={editing.saveCreatorAlias}
                      onChange={(event) => setEditing({ ...editing, saveCreatorAlias: event.target.checked })}
                    />
                    <span>
                      {UI.saveCreatorAlias}: {editing.originalCreator} -&gt; {normalizeCreatorName(editing.draft.circle, editing.draft.author)}
                    </span>
                  </label>
                ) : null}
              </div>
              <label className="space-y-1">
                <span className="text-xs text-zinc-500">{UI.event}</span>
                <input
                  className="w-full rounded border border-zinc-700 bg-[#0b0f14] px-2 py-2 outline-none focus:border-cyan-500"
                  value={editing.draft.event ?? ""}
                  onChange={(event) =>
                    setEditing({ ...editing, draft: { ...editing.draft, event: event.target.value || null } })
                  }
                />
              </label>
              <label className="space-y-1">
                <span className="text-xs text-zinc-500">{UI.releaseType}</span>
                <select
                  className="w-full rounded border border-zinc-700 bg-[#0b0f14] px-2 py-2 outline-none focus:border-cyan-500"
                  value={editing.draft.kind}
                  onChange={(event) =>
                    setEditing({ ...editing, draft: { ...editing.draft, kind: event.target.value } })
                  }
                >
                  {Object.entries(releaseTypeLabels)
                    .filter(([key]) => key !== "all")
                    .map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                </select>
              </label>
              <div className="space-y-1">
                <span className="text-xs text-zinc-500">{UI.derivative}</span>
                <CategoryPicker
                  options={topDerivativeWorks}
                  value={editing.draft.parody ?? ""}
                  placeholder={UI.derivative}
                  onChange={(value) => setEditing({ ...editing, draft: { ...editing.draft, parody: value || null } })}
                />
                {editing.originalParody && editing.draft.parody && editing.originalParody !== editing.draft.parody ? (
                  <label className="flex items-center gap-2 pt-1 text-xs text-zinc-400">
                    <input
                      type="checkbox"
                      checked={editing.saveParodyAlias}
                      onChange={(event) => setEditing({ ...editing, saveParodyAlias: event.target.checked })}
                    />
                    <span>
                      {UI.saveDerivativeAlias}: {editing.originalParody} -&gt; {editing.draft.parody}
                    </span>
                  </label>
                ) : null}
              </div>
              <label className="space-y-1">
                <span className="text-xs text-zinc-500">{UI.language}</span>
                <select
                  className="w-full rounded border border-zinc-700 bg-[#0b0f14] px-2 py-2 outline-none focus:border-cyan-500"
                  value={editing.draft.language}
                  onChange={(event) =>
                    setEditing({ ...editing, draft: { ...editing.draft, language: event.target.value } })
                  }
                >
                  <option value="zh">{UI.chineseTl}</option>
                  <option value="unknown">{UI.languageUnknown}</option>
                </select>
              </label>
              <label className="col-span-2 space-y-1">
                <span className="text-xs text-zinc-500">{UI.tags}</span>
                <TagEditor
                  suggestions={topTagNames}
                  tags={editing.draft.tags}
                  onChange={(tags) => setEditing({ ...editing, draft: { ...editing.draft, tags } })}
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 border-t border-zinc-800 px-4 py-3">
              <button className="rounded border border-zinc-700 px-3 py-2 text-sm hover:bg-zinc-800" onClick={() => setEditing(null)}>
                {UI.cancel}
              </button>
              <button className="rounded bg-cyan-600 px-3 py-2 text-sm font-medium text-white hover:bg-cyan-500" onClick={saveEditingRule}>
                {UI.saveRule}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {isLoading ? (
        <div className="fixed inset-0 z-[100] grid place-items-center bg-black/60 backdrop-blur-sm">
          <div className="w-[min(520px,calc(100vw-48px))] rounded border border-zinc-700 bg-[#101722] p-5 shadow-2xl">
            <div className="mb-2 flex items-center justify-between gap-4">
              <div className="text-sm font-semibold text-zinc-100">{UI.scanOverlayTitle}</div>
              <div className="text-2xl font-semibold text-cyan-100">{scanPercent ?? "--"}%</div>
            </div>
            <div className="mb-3 h-2 overflow-hidden rounded bg-zinc-800">
              <div
                className="h-full rounded bg-cyan-500 transition-[width]"
                style={{ width: `${scanPercent ?? 12}%` }}
              />
            </div>
            <div className="space-y-1 text-xs text-zinc-400">
              <div className="flex justify-between gap-4">
                <span>{scanProgress.phase}</span>
                <span>
                  {scanProgress.total > 0 ? `${scanProgress.current} / ${scanProgress.total}` : "\u6b63\u5728\u7edf\u8ba1"}
                </span>
              </div>
              {scanProgress.current_title ? <div className="truncate text-zinc-500">{scanProgress.current_title}</div> : null}
              <div className="flex justify-between gap-4 text-zinc-500">
                <span>{UI.scanOverlayHint}</span>
                <span className="shrink-0">
                  cache {scanProgress.cached} / new {scanProgress.generated}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : null}
      {isBackgroundCovering ? (
        <div className="fixed bottom-4 right-4 z-[90] w-80 rounded border border-zinc-700 bg-[#101722] p-3 text-xs text-zinc-300 shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <span>{UI.backgroundCovers}</span>
            <span>{scanPercent ?? 0}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-zinc-800">
            <div className="h-full rounded bg-cyan-500" style={{ width: `${scanPercent ?? 0}%` }} />
          </div>
          <div className="mt-2 flex justify-between text-zinc-500">
            <span>{scanProgress.current_title ?? scanProgress.phase}</span>
            <span>{scanProgress.current} / {scanProgress.total}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
