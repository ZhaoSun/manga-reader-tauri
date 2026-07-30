use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    collections::hash_map::DefaultHasher,
    fs,
    hash::{Hash, Hasher},
    path::{Path, PathBuf},
    process::Command,
    time::UNIX_EPOCH,
};
use image::GenericImageView;
use tauri::{Emitter, Manager};
use walkdir::WalkDir;

#[derive(Debug, Serialize)]
struct ImageFile {
    name: String,
    path: String,
}

#[derive(Debug, Serialize, Clone)]
struct NameMeta {
    raw_name: String,
    kind: String,
    event: Option<String>,
    circle: Option<String>,
    author: Option<String>,
    parody: Option<String>,
    language: String,
    characters: Vec<String>,
    tags: Vec<String>,
    display_title: String,
    group_key: String,
}

#[derive(Debug, Serialize)]
struct ComicVolume {
    id: String,
    title: String,
    volume: Option<String>,
    folder_path: String,
    cover_path: Option<String>,
    thumbnail_path: Option<String>,
    modified_at: u64,
    images: Vec<ImageFile>,
    meta: NameMeta,
}

#[derive(Debug)]
struct ScanIndexResult {
    volumes: Vec<ComicVolume>,
    thumbnail_jobs: Vec<ThumbnailJob>,
    thumbnail_dir: Option<PathBuf>,
}

#[derive(Clone, Debug)]
struct ThumbnailJob {
    volume_id: String,
    sources: Vec<String>,
    title: String,
}

#[derive(Clone, Debug, Serialize)]
struct ThumbnailReady {
    volume_id: String,
    cover_path: String,
    thumbnail_path: String,
}

#[derive(Clone, Debug)]
struct CoverThumbnail {
    source: String,
    thumbnail_path: String,
}

#[derive(Clone, Debug, Serialize)]
struct ScanProgress {
    phase: String,
    current: usize,
    total: usize,
    current_title: Option<String>,
    cached: usize,
    generated: usize,
    skipped_pdf: usize,
    skipped_archive: usize,
    skipped_other: usize,
    skipped_pdf_samples: Vec<String>,
    skipped_archive_samples: Vec<String>,
    skipped_other_samples: Vec<String>,
    skipped_buckets: Vec<SkippedFileBucket>,
}

#[derive(Clone, Debug, Serialize)]
struct SkippedFileBucket {
    key: String,
    label: String,
    advice: String,
    count: usize,
    extensions: BTreeMap<String, usize>,
    samples: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct NameMetaOverride {
    kind: String,
    event: Option<String>,
    circle: Option<String>,
    author: Option<String>,
    parody: Option<String>,
    language: String,
    #[serde(default)]
    characters: Vec<String>,
    tags: Vec<String>,
    #[serde(default)]
    excluded_tags: Vec<String>,
    display_title: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct MangaRules {
    version: u32,
    overrides: BTreeMap<String, NameMetaOverride>,
    #[serde(default)]
    parody_aliases: BTreeMap<String, String>,
    #[serde(default)]
    creator_aliases: BTreeMap<String, String>,
    #[serde(default)]
    hidden_paths: Vec<String>,
    #[serde(default)]
    translation_markers: Vec<String>,
    #[serde(default)]
    ignored_tag_patterns: Vec<String>,
    #[serde(default)]
    magazine_event_patterns: Vec<String>,
    #[serde(default)]
    collection_tag_parent_patterns: Vec<String>,
    #[serde(default)]
    creator_groups: Vec<CreatorGroupRule>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct CreatorGroupRule {
    canonical: String,
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    names: Vec<String>,
}

impl Default for MangaRules {
    fn default() -> Self {
        Self {
            version: 1,
            overrides: BTreeMap::new(),
            parody_aliases: BTreeMap::new(),
            creator_aliases: BTreeMap::new(),
            hidden_paths: Vec::new(),
            translation_markers: Vec::new(),
            ignored_tag_patterns: Vec::new(),
            magazine_event_patterns: Vec::new(),
            collection_tag_parent_patterns: Vec::new(),
            creator_groups: Vec::new(),
        }
    }
}

#[tauri::command]
async fn scan_library(app: tauri::AppHandle, root: String) -> Result<Vec<ComicVolume>, String> {
    let scan_app = app.clone();
    let scan_result = tauri::async_runtime::spawn_blocking(move || scan_library_blocking(scan_app, root))
        .await
        .map_err(|error| format!("Scan task failed: {error}"))??;

    if let Some(thumbnail_dir) = scan_result.thumbnail_dir.clone() {
        let thumbnail_app = app.clone();
        let jobs = scan_result.thumbnail_jobs.clone();
        tauri::async_runtime::spawn_blocking(move || {
            generate_thumbnail_jobs(thumbnail_app, jobs, thumbnail_dir);
        });
    }

    Ok(scan_result.volumes)
}

fn scan_library_blocking(app: tauri::AppHandle, root: String) -> Result<ScanIndexResult, String> {
    const SKIPPED_SAMPLE_LIMIT: usize = 20;
    const COVER_CANDIDATE_LIMIT: usize = 8;

    let root_path = PathBuf::from(root);
    if !root_path.exists() {
        return Err("Directory does not exist".to_string());
    }
    if !root_path.is_dir() {
        return Err("Path is not a directory".to_string());
    }

    let mut groups: BTreeMap<PathBuf, Vec<ImageFile>> = BTreeMap::new();
    let mut skipped_pdf = 0usize;
    let mut skipped_archive = 0usize;
    let mut skipped_other = 0usize;
    let mut skipped_pdf_samples = Vec::new();
    let mut skipped_archive_samples = Vec::new();
    let mut skipped_other_samples = Vec::new();
    let mut skipped_buckets: BTreeMap<String, SkippedFileBucket> = BTreeMap::new();
    emit_scan_progress(
        &app,
        ScanProgress {
            phase: "正在扫描图片文件".to_string(),
            current: 0,
            total: 0,
            current_title: None,
            cached: 0,
            generated: 0,
            skipped_pdf,
            skipped_archive,
            skipped_other,
            skipped_pdf_samples: skipped_pdf_samples.clone(),
            skipped_archive_samples: skipped_archive_samples.clone(),
            skipped_other_samples: skipped_other_samples.clone(),
            skipped_buckets: skipped_buckets_snapshot(&skipped_buckets),
        },
    );

    for entry in WalkDir::new(&root_path)
        .follow_links(false)
        .into_iter()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_file())
    {
        let path = entry.path();
        if !is_image(path) {
            let path_text = path.to_string_lossy().to_string();
            let bucket_key = record_skipped_file(&mut skipped_buckets, path, path_text.clone(), SKIPPED_SAMPLE_LIMIT);
            match bucket_key {
                "pdf" => {
                    skipped_pdf += 1;
                    push_sample(&mut skipped_pdf_samples, path_text, SKIPPED_SAMPLE_LIMIT);
                }
                "archive" => {
                    skipped_archive += 1;
                    push_sample(&mut skipped_archive_samples, path_text, SKIPPED_SAMPLE_LIMIT);
                }
                _ => {
                    skipped_other += 1;
                    push_sample(&mut skipped_other_samples, path_text, SKIPPED_SAMPLE_LIMIT);
                }
            }
            continue;
        }

        let parent = path.parent().unwrap_or(&root_path).to_path_buf();
        groups.entry(parent).or_default().push(ImageFile {
            name: entry.file_name().to_string_lossy().to_string(),
            path: path.to_string_lossy().to_string(),
        });
    }

    let thumbnail_dir = app
        .path()
        .app_cache_dir()
        .map(|path| path.join("cover-thumbnails"))
        .ok();

    if let Some(dir) = thumbnail_dir.as_deref() {
        cleanup_partial_thumbnails(dir);
    }

    let total = groups.len();
    let mut cached = 0usize;
    let mut thumbnail_jobs = Vec::new();
    let mut volumes = Vec::new();
    for (index, (folder, mut images)) in groups.into_iter().enumerate() {
        images.sort_by(|a, b| natural_key(&a.name).cmp(&natural_key(&b.name)));
        let folder_name = folder
            .file_name()
            .map(|name| name.to_string_lossy().to_string())
            .unwrap_or_else(|| "Unknown".to_string());
        let cover_candidates = images
            .iter()
            .take(COVER_CANDIDATE_LIMIT)
            .map(|image| image.path.clone())
            .collect::<Vec<_>>();
        let mut cover_path = cover_candidates.first().cloned();
        let modified_at = latest_modified_ms(&images);
        if should_emit_progress(index, total, 25) {
        emit_scan_progress(
            &app,
            ScanProgress {
                phase: "正在生成封面缓存".to_string(),
                current: index,
                total,
                current_title: Some(folder_name.clone()),
                cached,
                generated: thumbnail_jobs.len(),
                skipped_pdf,
                skipped_archive,
                skipped_other,
                skipped_pdf_samples: skipped_pdf_samples.clone(),
                skipped_archive_samples: skipped_archive_samples.clone(),
                skipped_other_samples: skipped_other_samples.clone(),
                skipped_buckets: skipped_buckets_snapshot(&skipped_buckets),
            },
        );
        }
        let cached_cover = thumbnail_dir
            .as_deref()
            .and_then(|dir| existing_cover_thumbnail(&cover_candidates, dir));
        let thumbnail_path = cached_cover.as_ref().map(|cover| cover.thumbnail_path.clone());
        if let Some(cover) = cached_cover {
            cover_path = Some(cover.source);
        }
        if thumbnail_path.is_some() {
            cached += 1;
        } else if !cover_candidates.is_empty() {
            thumbnail_jobs.push(ThumbnailJob {
                volume_id: folder.to_string_lossy().to_string(),
                sources: cover_candidates,
                title: folder_name.clone(),
            });
        }
        let mut meta = parse_name_meta(&folder_name);
        if let Some(collection_meta) = find_collection_context(&folder, &root_path) {
            inherit_collection_context(&mut meta, &collection_meta);
        }
        let volume = extract_volume(&folder_name);

        volumes.push(ComicVolume {
            id: folder.to_string_lossy().to_string(),
            title: meta.display_title.clone(),
            volume,
            folder_path: folder.to_string_lossy().to_string(),
            cover_path,
            thumbnail_path,
            modified_at,
            images,
            meta,
        });
    }

    emit_scan_progress(
        &app,
        ScanProgress {
            phase: "扫描完成".to_string(),
            current: total,
            total,
            current_title: None,
            cached,
            generated: thumbnail_jobs.len(),
            skipped_pdf,
            skipped_archive,
            skipped_other,
            skipped_pdf_samples,
            skipped_archive_samples,
            skipped_other_samples,
            skipped_buckets: skipped_buckets_snapshot(&skipped_buckets),
        },
    );

    Ok(ScanIndexResult {
        volumes,
        thumbnail_jobs,
        thumbnail_dir,
    })
}

#[tauri::command]
fn load_rules(root: String) -> Result<MangaRules, String> {
    let path = rules_path(&root)?;
    if !path.exists() {
        return Ok(MangaRules::default());
    }

    let content = fs::read_to_string(&path).map_err(|error| error.to_string())?;
    serde_json::from_str(&content).map_err(|error| format!("Invalid rules file: {error}"))
}

#[tauri::command]
fn save_rules(root: String, mut rules: MangaRules) -> Result<(), String> {
    let path = rules_path(&root)?;
    if !Path::new(&root).is_dir() {
        return Err("Library root is not a directory".to_string());
    }

    rules.version = 1;
    rules.hidden_paths.sort();
    rules.hidden_paths.dedup();
    rules.translation_markers.sort();
    rules.translation_markers.dedup();
    rules.ignored_tag_patterns.sort();
    rules.ignored_tag_patterns.dedup();
    rules.magazine_event_patterns.sort();
    rules.magazine_event_patterns.dedup();
    rules.collection_tag_parent_patterns.sort();
    rules.collection_tag_parent_patterns.dedup();
    for override_rule in rules.overrides.values_mut() {
        override_rule.characters.sort();
        override_rule.characters.dedup();
        override_rule.excluded_tags.sort();
        override_rule.excluded_tags.dedup();
    }
    for group in &mut rules.creator_groups {
        group.names.sort();
        group.names.dedup();
    }
    rules.creator_groups
        .sort_by(|left, right| left.canonical.cmp(&right.canonical));
    rules.creator_groups
        .dedup_by(|left, right| left.canonical == right.canonical);
    let content = serde_json::to_string_pretty(&rules).map_err(|error| error.to_string())?;
    fs::write(path, content).map_err(|error| error.to_string())
}

fn rules_path(root: &str) -> Result<PathBuf, String> {
    let root_path = PathBuf::from(root);
    if !root_path.exists() {
        return Err("Directory does not exist".to_string());
    }
    if !root_path.is_dir() {
        return Err("Path is not a directory".to_string());
    }

    Ok(root_path.join(".manga-reader-rules.json"))
}

#[tauri::command]
fn clear_thumbnail_cache(app: tauri::AppHandle) -> Result<usize, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?;
    let thumbnail_dirs = [cache_dir.join("cover-thumbnails")];
    let mut removed = 0usize;

    for thumbnail_dir in thumbnail_dirs {
        if !thumbnail_dir.exists() {
            continue;
        }
        for entry in fs::read_dir(&thumbnail_dir).map_err(|error| error.to_string())? {
            let Ok(entry) = entry else {
                continue;
            };
            let path = entry.path();
            if path.is_file() && fs::remove_file(&path).is_ok() {
                removed += 1;
            }
        }
    }

    Ok(removed)
}

#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    let folder = PathBuf::from(path);
    if !folder.exists() {
        return Err("Folder does not exist".to_string());
    }
    if !folder.is_dir() {
        return Err("Path is not a folder".to_string());
    }

    Command::new("explorer")
        .arg(folder)
        .spawn()
        .map_err(|error| format!("Failed to open folder: {error}"))?;

    Ok(())
}

#[derive(Debug)]
struct ThumbnailResult {
    source: String,
    path: String,
    from_cache: bool,
}

fn emit_scan_progress(app: &tauri::AppHandle, progress: ScanProgress) {
    let _ = app.emit("scan-progress", progress);
}

fn should_emit_progress(index: usize, total: usize, interval: usize) -> bool {
    index == 0 || index + 1 >= total || index % interval == 0
}

fn cleanup_partial_thumbnails(thumbnail_dir: &Path) {
    let Ok(entries) = fs::read_dir(thumbnail_dir) else {
        return;
    };

    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) == Some("tmp") {
            let _ = fs::remove_file(path);
        }
    }
}

fn existing_thumbnail(source: &str, thumbnail_dir: &Path) -> Option<String> {
    let thumbnail_path = thumbnail_path_for_source(source, thumbnail_dir)?;
    thumbnail_path
        .exists()
        .then(|| thumbnail_path.to_string_lossy().to_string())
}

fn existing_cover_thumbnail(sources: &[String], thumbnail_dir: &Path) -> Option<CoverThumbnail> {
    sources.iter().find_map(|source| {
        existing_thumbnail(source, thumbnail_dir).map(|thumbnail_path| CoverThumbnail {
            source: source.clone(),
            thumbnail_path,
        })
    })
}

fn generate_thumbnail_jobs(app: tauri::AppHandle, jobs: Vec<ThumbnailJob>, thumbnail_dir: PathBuf) {
    let total = jobs.len();
    let mut cached = 0usize;
    let mut generated = 0usize;

    for (index, job) in jobs.into_iter().enumerate() {
        if should_emit_progress(index, total, 10) {
        emit_scan_progress(
            &app,
            ScanProgress {
                phase: "正在后台生成封面".to_string(),
                current: index,
                total,
                current_title: Some(job.title.clone()),
                cached,
                generated,
                skipped_pdf: 0,
                skipped_archive: 0,
                skipped_other: 0,
                skipped_pdf_samples: Vec::new(),
                skipped_archive_samples: Vec::new(),
                skipped_other_samples: Vec::new(),
                skipped_buckets: Vec::new(),
            },
        );
        }

        if let Some(result) = make_thumbnail_from_candidates(&job.sources, &thumbnail_dir) {
            if result.from_cache {
                cached += 1;
            } else {
                generated += 1;
            }
            let _ = app.emit(
                "thumbnail-ready",
                ThumbnailReady {
                    volume_id: job.volume_id,
                    cover_path: result.source,
                    thumbnail_path: result.path,
                },
            );
        }
    }

    emit_scan_progress(
        &app,
        ScanProgress {
            phase: "封面缓存完成".to_string(),
            current: total,
            total,
            current_title: None,
            cached,
            generated,
            skipped_pdf: 0,
            skipped_archive: 0,
            skipped_other: 0,
            skipped_pdf_samples: Vec::new(),
            skipped_archive_samples: Vec::new(),
            skipped_other_samples: Vec::new(),
            skipped_buckets: Vec::new(),
        },
    );
}

fn thumbnail_path_for_source(source: &str, thumbnail_dir: &Path) -> Option<PathBuf> {
    const COVER_CROP_VERSION: &str = "cover-crop-left-25-v1";

    let source_path = Path::new(source);
    let metadata = fs::metadata(source_path).ok()?;
    let mut hasher = DefaultHasher::new();
    COVER_CROP_VERSION.hash(&mut hasher);
    source.hash(&mut hasher);
    metadata.len().hash(&mut hasher);
    metadata
        .modified()
        .ok()
        .hash(&mut hasher);

    Some(thumbnail_dir.join(format!("{:016x}.jpg", hasher.finish())))
}

fn make_thumbnail(source: &str, thumbnail_dir: &Path) -> Option<ThumbnailResult> {
    let source_path = Path::new(source);
    let thumbnail_path = thumbnail_path_for_source(source, thumbnail_dir)?;
    if thumbnail_path.exists() {
        return Some(ThumbnailResult {
            source: source.to_string(),
            path: thumbnail_path.to_string_lossy().to_string(),
            from_cache: true,
        });
    }

    fs::create_dir_all(thumbnail_dir).ok()?;
    let temp_path = thumbnail_path.with_extension("tmp");
    let reader = image::ImageReader::open(source_path)
        .ok()?
        .with_guessed_format()
        .ok()?;
    let image = match reader.decode() {
        Ok(image) => image,
        Err(_) => {
            let _ = fs::remove_file(&temp_path);
            return None;
        }
    };
    let thumbnail = make_left_focused_cover(image);
    let mut file = fs::File::create(&temp_path).ok()?;
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut file, 78);
    encoder.encode_image(&thumbnail).ok()?;
    drop(file);
    fs::rename(&temp_path, &thumbnail_path).ok()?;

    Some(ThumbnailResult {
        source: source.to_string(),
        path: thumbnail_path.to_string_lossy().to_string(),
        from_cache: false,
    })
}

fn make_thumbnail_from_candidates(sources: &[String], thumbnail_dir: &Path) -> Option<ThumbnailResult> {
    sources.iter().find_map(|source| make_thumbnail(source, thumbnail_dir))
}

fn make_left_focused_cover(image: image::DynamicImage) -> image::DynamicImage {
    const TARGET_WIDTH: u32 = 360;
    const TARGET_HEIGHT: u32 = 480;
    const LANDSCAPE_CROP_ANCHOR: f32 = 0.25;

    let (width, height) = image.dimensions();
    if width == 0 || height == 0 {
        return image;
    }

    let target_ratio = TARGET_WIDTH as f32 / TARGET_HEIGHT as f32;
    let source_ratio = width as f32 / height as f32;

    let cropped = if source_ratio > target_ratio {
        let crop_width = ((height as f32 * target_ratio).round() as u32).clamp(1, width);
        let max_x = width.saturating_sub(crop_width);
        let x = ((max_x as f32) * LANDSCAPE_CROP_ANCHOR).round() as u32;
        image.crop_imm(x.min(max_x), 0, crop_width, height)
    } else if source_ratio < target_ratio {
        let crop_height = ((width as f32 / target_ratio).round() as u32).clamp(1, height);
        let y = (height - crop_height) / 2;
        image.crop_imm(0, y, width, crop_height)
    } else {
        image
    };

    cropped.resize_exact(TARGET_WIDTH, TARGET_HEIGHT, image::imageops::FilterType::Triangle)
}

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            matches!(
                ext.to_ascii_lowercase().as_str(),
                "jpg" | "jpeg" | "png" | "webp" | "gif" | "bmp" | "avif"
            )
        })
        .unwrap_or(false)
}

fn record_skipped_file(
    buckets: &mut BTreeMap<String, SkippedFileBucket>,
    path: &Path,
    path_text: String,
    sample_limit: usize,
) -> &'static str {
    let (key, label, advice) = classify_skipped_file(path);
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .filter(|ext| !ext.is_empty())
        .unwrap_or_else(|| "(无扩展名)".to_string());
    let bucket = buckets.entry(key.to_string()).or_insert_with(|| SkippedFileBucket {
        key: key.to_string(),
        label: label.to_string(),
        advice: advice.to_string(),
        count: 0,
        extensions: BTreeMap::new(),
        samples: Vec::new(),
    });

    bucket.count += 1;
    *bucket.extensions.entry(extension).or_insert(0) += 1;
    push_sample(&mut bucket.samples, path_text, sample_limit);

    key
}

fn classify_skipped_file(path: &Path) -> (&'static str, &'static str, &'static str) {
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let ext = path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let in_macosx_dir = path.components().any(|component| {
        component
            .as_os_str()
            .to_str()
            .map(|value| value.eq_ignore_ascii_case("__MACOSX"))
            .unwrap_or(false)
    });

    if in_macosx_dir
        || matches!(
            file_name.as_str(),
            "desktop.ini" | "thumbs.db" | ".ds_store" | "zone.identifier"
        )
        || matches!(ext.as_str(), "tmp" | "bak" | "old" | "orig")
    {
        return (
            "clean",
            "建议删除",
            "系统缓存、临时文件或解压残留，确认无误后可以在资源管理器里删除。",
        );
    }

    match ext.as_str() {
        "zip" | "cbz" | "rar" | "cbr" | "7z" => (
            "archive",
            "未解压压缩包",
            "这些通常是还没解压的漫画包；手动解压后重新扫描即可。",
        ),
        "pdf" => (
            "pdf",
            "PDF",
            "当前版本先记录但不导入；之后可以单独加 PDF 阅读或转换流程。",
        ),
        "html" | "htm" => (
            "html_gallery",
            "HTML 画廊",
            "可能是旧式静态网页分发，建议人工检查；以后可考虑解析 HTML 引用的图片。",
        ),
        "txt" | "nfo" | "json" | "xml" | "md" | "url" => (
            "metadata",
            "说明 / 元数据",
            "多半是说明、来源链接或配置文件，保留或人工处理即可。",
        ),
        _ => (
            "unknown",
            "未知类型",
            "应用无法判断用途，建议按样例路径人工检查。",
        ),
    }
}

fn skipped_buckets_snapshot(buckets: &BTreeMap<String, SkippedFileBucket>) -> Vec<SkippedFileBucket> {
    let order = ["clean", "archive", "pdf", "html_gallery", "metadata", "unknown"];
    let mut items = buckets.values().cloned().collect::<Vec<_>>();
    items.sort_by(|a, b| {
        let a_order = order.iter().position(|key| *key == a.key).unwrap_or(order.len());
        let b_order = order.iter().position(|key| *key == b.key).unwrap_or(order.len());
        a_order.cmp(&b_order).then_with(|| a.label.cmp(&b.label))
    });
    items
}

fn latest_modified_ms(images: &[ImageFile]) -> u64 {
    images
        .iter()
        .filter_map(|image| {
            fs::metadata(&image.path)
                .ok()?
                .modified()
                .ok()?
                .duration_since(UNIX_EPOCH)
                .ok()
                .map(|duration| duration.as_millis() as u64)
        })
        .max()
        .unwrap_or(0)
}

fn push_sample(samples: &mut Vec<String>, value: String, limit: usize) {
    if samples.len() < limit {
        samples.push(value);
    }
}

fn natural_key(value: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut digit_mode = None;

    for ch in value.chars() {
        let is_digit = ch.is_ascii_digit();
        if digit_mode == Some(is_digit) || digit_mode.is_none() {
            current.push(ch);
            digit_mode = Some(is_digit);
        } else {
            parts.push(normalize_part(&current, digit_mode.unwrap_or(false)));
            current.clear();
            current.push(ch);
            digit_mode = Some(is_digit);
        }
    }

    if !current.is_empty() {
        parts.push(normalize_part(&current, digit_mode.unwrap_or(false)));
    }
    parts
}

fn normalize_part(value: &str, is_digit: bool) -> String {
    if is_digit {
        format!("{:0>12}", value)
    } else {
        value.to_ascii_lowercase()
    }
}

fn parse_name_meta(folder_name: &str) -> NameMeta {
    let raw_name = folder_name.trim().to_string();
    let mut rest = raw_name.as_str();

    // Fixed slots:
    // (release kind) [circle/author (alias)] title (source work) [extra tags...]
    // Newer or not-yet-normalized folders may start directly with [author].
    let (mut event, after_event) = take_leading_group(rest, '(', ')')
        .map(|(value, tail)| (Some(value), tail))
        .unwrap_or((None, rest));
    rest = after_event.trim_start();

    let (mut circle_author, after_author) = take_leading_group(rest, '[', ']')
        .map(|(value, tail)| (Some(value), tail))
        .unwrap_or((None, rest));
    rest = after_author.trim_start();

    if circle_author.as_deref().is_some_and(is_year_or_date_label) {
        circle_author = None;
    }

    if event.is_none() {
        if let Some((maybe_release, tail)) = take_leading_group(rest, '(', ')') {
            if is_release_like_v2(&maybe_release) {
                event = Some(maybe_release);
                rest = tail.trim_start();
            }
        }
    }

    if event.as_deref().is_some_and(is_collection_label_v2) {
        event = None;
    }
    let release_event = event.clone();
    let is_magazine_or_short_event = release_event.as_deref().is_some_and(is_magazine_or_short_label_v2);

    let leading_title_tag = take_leading_title_tag(rest);
    let (parody_raw, title_part) = split_title_and_parody(rest);
    let mut parody = parody_raw
        .as_deref()
        .filter(|value| !is_release_like_v2(value))
        .map(canonicalize_parody);

    if is_magazine_or_short_event {
        event = parody_raw
            .as_deref()
            .filter(|value| !value.trim().is_empty() && !is_release_like_v2(value))
            .map(|value| value.trim().to_string());
        parody = None;
    } else if let Some(issue_label) = parody_raw.as_deref().filter(|value| is_magazine_issue_label(value)) {
        event = Some(issue_label.trim().to_string());
        parody = None;
    }

    let mut tags = Vec::new();
    for tag in extract_groups(&raw_name, '[', ']') {
        if Some(&tag) != circle_author.as_ref() && Some(&tag) != leading_title_tag.as_ref() {
            tags.push(tag);
        }
    }
    tags.extend(extract_groups(&raw_name, '\u{3010}', '\u{3011}'));

    let (circle, author) = split_circle_author(circle_author.as_deref());
    let kind = classify_kind_v2(event.as_deref(), circle_author.as_deref(), &raw_name);
    let language = detect_language(&raw_name, &tags);
    tags.retain(|tag| !is_translation_tag(tag));
    let display_title = clean_title(title_part);
    let group_key = make_group_key(&display_title, parody.as_deref(), circle.as_deref());

    NameMeta {
        raw_name,
        kind,
        event,
        circle,
        author,
        parody,
        language,
        characters: Vec::new(),
        tags,
        display_title,
        group_key,
    }
}

fn find_collection_context(folder: &Path, root_path: &Path) -> Option<NameMeta> {
    let mut current = folder.parent();

    while let Some(path) = current {
        if path == root_path {
            break;
        }
        if !path.starts_with(root_path) {
            break;
        }

        if let Some(name) = path.file_name().and_then(|name| name.to_str()) {
            let meta = parse_name_meta(name);
            if meta.kind == "collection" || is_collection_label_v2(name) {
                return Some(meta);
            }
        }

        current = path.parent();
    }

    None
}

fn inherit_collection_context(meta: &mut NameMeta, collection_meta: &NameMeta) {
    let collection_creator = collection_meta
        .author
        .as_deref()
        .or(collection_meta.circle.as_deref())
        .filter(|value| !is_year_or_date_label(value));
    let child_matches_collection_creator = collection_creator.is_some_and(|creator| {
        meta.circle
            .as_deref()
            .is_some_and(|value| same_creator_label(value, creator))
            || meta
                .author
                .as_deref()
                .is_some_and(|value| same_creator_label(value, creator))
    });

    if child_matches_collection_creator {
        meta.circle = collection_meta.circle.clone();
        meta.author = collection_meta.author.clone();
    } else {
        if meta.circle.as_deref().map(is_year_or_date_label).unwrap_or(true) {
            meta.circle = collection_meta.circle.clone();
        }
        if meta.author.as_deref().map(is_year_or_date_label).unwrap_or(true) {
            meta.author = collection_meta.author.clone();
        }
    }

    for tag in &collection_meta.tags {
        if !meta.tags.contains(tag) {
            meta.tags.push(tag.clone());
        }
    }

    meta.group_key = make_group_key(&meta.display_title, meta.parody.as_deref(), meta.circle.as_deref());
}

fn same_creator_label(left: &str, right: &str) -> bool {
    normalize_alias_key(left) == normalize_alias_key(right)
}

fn take_leading_group(value: &str, open: char, close: char) -> Option<(String, &str)> {
    let trimmed = value.trim_start();
    if !trimmed.starts_with(open) {
        return None;
    }

    let mut depth = 0usize;
    for (idx, ch) in trimmed.char_indices() {
        if ch == open {
            depth += 1;
        } else if ch == close {
            depth = depth.saturating_sub(1);
            if depth == 0 {
                let content = trimmed[open.len_utf8()..idx].trim().to_string();
                let tail = &trimmed[idx + close.len_utf8()..];
                return Some((content, tail));
            }
        }
    }

    None
}

fn split_title_and_parody(value: &str) -> (Option<String>, &str) {
    let paren = find_top_level_group(value, '(', ')');
    let tag_start = find_metadata_tag_start(value);

    if let Some((start, _end, content)) = paren {
        let title = value[..start].trim();
        return (some_non_empty(&content), title);
    }

    if let Some(start) = tag_start {
        return (None, value[..start].trim());
    }

    (None, value.trim())
}

fn take_leading_title_tag(value: &str) -> Option<String> {
    let first_content_start = value.find(|ch: char| !ch.is_whitespace())?;
    let first_square = value.find('[')?;
    if first_content_start != first_square {
        return None;
    }

    let (tag, tail) = take_leading_group(value, '[', ']')?;
    let tail = tail.trim_start();
    if !tail.is_empty() && !tail.starts_with('[') && !tail.starts_with('\u{3010}') {
        return Some(tag);
    }

    None
}

fn find_metadata_tag_start(value: &str) -> Option<usize> {
    let first_square = find_top_level_char(value, '[');

    if let Some(start) = first_square {
        let first_content_start = value.find(|ch: char| !ch.is_whitespace()).unwrap_or(usize::MAX);
        if start == first_content_start {
            if let Some((_tag, tail)) = take_leading_group(value, '[', ']') {
                let tail_trimmed = tail.trim_start();
                if !tail_trimmed.is_empty() && !tail_trimmed.starts_with('[') && !tail_trimmed.starts_with('\u{3010}') {
                    let search_start = value.len() - tail.len();
                    let next_square = value[search_start..].find('[').map(|idx| search_start + idx);
                    let next_corner = value[search_start..].find('\u{3010}').map(|idx| search_start + idx);
                    return next_square.into_iter().chain(next_corner).min();
                }
            }
        }
    }

    first_square
        .into_iter()
        .chain(find_top_level_char(value, '\u{3010}'))
        .min()
}

fn find_top_level_group(value: &str, open: char, close: char) -> Option<(usize, usize, String)> {
    let mut depth = 0usize;
    let mut start = None;

    for (idx, ch) in value.char_indices() {
        if ch == open {
            if depth == 0 {
                start = Some(idx);
            }
            depth += 1;
        } else if ch == close && depth > 0 {
            depth -= 1;
            if depth == 0 {
                let start_idx = start?;
                let content_start = start_idx + open.len_utf8();
                return Some((start_idx, idx + close.len_utf8(), value[content_start..idx].trim().to_string()));
            }
        }
    }

    None
}

fn find_top_level_char(value: &str, target: char) -> Option<usize> {
    value.char_indices().find_map(|(idx, ch)| (ch == target).then_some(idx))
}

fn extract_groups(value: &str, open: char, close: char) -> Vec<String> {
    let mut groups = Vec::new();
    let mut start = None;
    let mut depth = 0usize;

    for (idx, ch) in value.char_indices() {
        if ch == open {
            if depth == 0 {
                start = Some(idx + ch.len_utf8());
            }
            depth += 1;
        } else if ch == close && depth > 0 {
            depth -= 1;
            if depth == 0 {
                if let Some(start_idx) = start.take() {
                    groups.push(value[start_idx..idx].trim().to_string());
                }
            }
        }
    }

    groups
}

fn split_circle_author(value: Option<&str>) -> (Option<String>, Option<String>) {
    let Some(value) = value else {
        return (None, None);
    };

    if let Some(start) = value.rfind('(') {
        if value.ends_with(')') && start > 0 {
            let circle = value[..start].trim();
            let author = value[start + 1..value.len() - 1].trim();
            return (some_non_empty(circle), some_non_empty(author));
        }
    }

    (some_non_empty(value.trim()), None)
}

#[allow(dead_code)]
fn classify_kind(event: Option<&str>, circle_author: Option<&str>, raw_name: &str) -> String {
    let event_text = event.unwrap_or("").trim();

    if event_text == "単行本" {
        "commercial_book".to_string()
    } else if event_text.contains("合集") {
        "collection".to_string()
    } else if event_text.contains("雑誌") || event_text.contains("雜誌") || event_text.contains("短篇") {
        "magazine_short".to_string()
    } else if is_release_like(event_text) {
        "doujin_event".to_string()
    } else if event.is_some() {
        "event_or_tagged".to_string()
    } else if circle_author.is_some() || raw_name.starts_with('[') {
        "artist_work".to_string()
    } else {
        "unknown".to_string()
    }
}

#[allow(dead_code)]
fn is_release_like(value: &str) -> bool {
    let text = value.trim();
    let key = normalize_alias_key(text);

    text == "単行本"
        || text == "同人誌"
        || text == "同人志"
        || text.contains("合集")
        || text.contains("雑誌")
        || text.contains("雜誌")
        || text.contains("短篇")
        || (key.starts_with('c') && key[1..].chars().all(|ch| ch.is_ascii_digit()))
        || key.starts_with("comic1")
        || key.contains("summer")
        || key.starts_with("ff")
        || key.starts_with("ct")
}

fn classify_kind_v2(event: Option<&str>, circle_author: Option<&str>, raw_name: &str) -> String {
    let event_text = event.unwrap_or("").trim();

    if is_commercial_book_label_v2(event_text) {
        "commercial_book".to_string()
    } else if is_magazine_or_short_label_v2(event_text) || is_magazine_issue_label(event_text) {
        "magazine_short".to_string()
    } else if is_release_like_v2(event_text) {
        "doujin_event".to_string()
    } else if event.is_some() {
        "event_or_tagged".to_string()
    } else if circle_author.is_some() || raw_name.starts_with('[') {
        "artist_work".to_string()
    } else {
        "unknown".to_string()
    }
}

fn is_release_like_v2(value: &str) -> bool {
    let text = value.trim();
    let key = normalize_alias_key(text);

    is_commercial_book_label_v2(text)
        || is_magazine_or_short_label_v2(text)
        || contains_any(text, &["同人誌", "同人志", "同人", "鍚層汉瑾", "鍚層汉蹇", "鍚層汉"])
        || (key.starts_with('c') && key[1..].chars().all(|ch| ch.is_ascii_digit()))
        || key.starts_with("comic1")
        || key.contains("summer")
        || key.starts_with("ff")
        || key.starts_with("ct")
}

fn is_collection_label_v2(value: &str) -> bool {
    contains_any(value, &["合集", "総集", "総集編", "鍚堥泦"])
}

fn is_commercial_book_label_v2(value: &str) -> bool {
    contains_any(value, &["单行本", "単行本", "單行本", "鍗樿"])
}

fn is_magazine_or_short_label_v2(value: &str) -> bool {
    contains_any(value, &["雑誌", "雜誌", "杂志", "短篇", "短編", "闆戣", "闆滆", "鐭"])
}

fn is_magazine_issue_label(value: &str) -> bool {
    let text = value.trim();
    if text.is_empty() {
        return false;
    }

    let chars = text.chars().collect::<Vec<_>>();
    for (month_marker, ch) in chars.iter().enumerate() {
        if *ch != '月' {
            continue;
        }

        let mut month_start = month_marker;
        while month_start > 0 && chars[month_start - 1].is_ascii_digit() {
            month_start -= 1;
        }
        let month_digits = month_marker.saturating_sub(month_start);
        if !(1..=2).contains(&month_digits) {
            continue;
        }

        let mut suffix = month_marker + 1;
        while suffix < chars.len() && chars[suffix].is_whitespace() {
            suffix += 1;
        }
        if suffix >= chars.len() || !matches!(chars[suffix], '号' | '號') {
            continue;
        }

        let has_year = month_start >= 5
            && chars[month_start - 1] == '年'
            && chars[month_start - 5..month_start - 1]
                .iter()
                .all(|candidate| candidate.is_ascii_digit());
        let prefix = chars[..month_start].iter().collect::<String>();
        if has_year || looks_like_magazine_title(&prefix) {
            return true;
        }
    }

    false
}

fn looks_like_magazine_title(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    lower.contains("comic")
        || lower.contains("hotmilk")
        || lower.contains("angel")
        || lower.contains("sigma")
        || lower.contains("megastore")
        || contains_any(value, &["コミック", "メガストア", "マショウ", "阿吽", "阿呍", "華漫", "倶楽部", "俱楽部"])
}

fn is_year_or_date_label(value: &str) -> bool {
    let text = value.trim();
    let digits = text.chars().filter(|ch| ch.is_ascii_digit()).count();
    if digits < 4 || digits > 8 {
        return false;
    }

    text.chars()
        .all(|ch| ch.is_ascii_digit() || matches!(ch, '.' | '-' | '_' | '/' | ' ' | '年' | '月' | '日'))
}

fn contains_any(value: &str, needles: &[&str]) -> bool {
    needles.iter().any(|needle| value.contains(needle))
}

fn detect_language(raw_name: &str, tags: &[String]) -> String {
    let haystack = std::iter::once(raw_name)
        .chain(tags.iter().map(String::as_str))
        .collect::<Vec<_>>()
        .join(" ");

    if haystack.contains("中国翻訳")
        || haystack.contains("中国翻译")
        || haystack.contains("漢化")
        || haystack.contains("汉化")
        || haystack.contains("中文")
    {
        "zh".to_string()
    } else {
        "unknown".to_string()
    }
}

fn is_translation_tag(value: &str) -> bool {
    let key = normalize_alias_key(value);
    key == "chinese"
        || key.contains("中国翻")
        || key.contains("中國翻")
        || key.contains("汉化")
        || key.contains("漢化")
        || key.contains("中文")
        || key.contains("翻译")
        || key.contains("翻訳")
}

fn canonicalize_parody(value: &str) -> String {
    let key = normalize_alias_key(value);

    match key.as_str() {
        "fategrandorder" | "fatego" | "fgo" => "Fate/Grand Order".to_string(),
        "kantaicollectionkancolle" | "艦隊これくしょん艦これ" => {
            "艦隊これくしょん -艦これ-".to_string()
        }
        "idolmastercinderellagirls" | "theidolmastercinderellagirls" | "アイドルマスターシンデレラガールズ" => {
            "アイドルマスター シンデレラガールズ".to_string()
        }
        "idolmaster" | "theidolmaster" | "アイドルマスター" => "アイドルマスター".to_string(),
        "lovelive" | "ラブライブ" => "ラブライブ!".to_string(),
        "touhouproject" | "tohoproject" | "東方project" => "東方Project".to_string(),
        "naruto" | "narutoナルト" => "NARUTO -ナルト-".to_string(),
        "onepiece" => "ONE PIECE".to_string(),
        "dragonquestxi" | "dqxi" => "Dragon Quest XI".to_string(),
        "dragoncrown" | "dragonscrown" => "Dragon's Crown".to_string(),
        "persona5" | "p5" | "ペルソナ5" => "Persona5".to_string(),
        "ssssgridman" => "SSSS.GRIDMAN".to_string(),
        "toloveるとらぶる" | "toloveru" | "tolove" => "To LOVEる -とらぶる-".to_string(),
        _ => value.trim().to_string(),
    }
}

fn normalize_alias_key(value: &str) -> String {
    value
        .chars()
        .filter_map(|ch| {
            if ch.is_ascii_alphanumeric() {
                Some(ch.to_ascii_lowercase())
            } else if ch.is_whitespace() {
                None
            } else {
                match ch {
                    '!' | '?' | '！' | '？' | '-' | '‐' | '‑' | '–' | '—' | '_' | '/' | '\\'
                    | ':' | '：' | '\'' | '"' | '.' | '・' | '☆' | '★' | '&' | '(' | ')' | '['
                    | ']' | '（' | '）' | '\u{3010}' | '\u{3011}' => None,
                    _ => Some(ch),
                }
            }
        })
        .collect::<String>()
}

fn clean_title(value: &str) -> String {
    let before_tags = find_metadata_tag_start(value).map(|idx| &value[..idx]).unwrap_or(value);
    let cleaned = before_tags.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.is_empty() {
        "Untitled".to_string()
    } else {
        cleaned
    }
}

fn extract_volume(value: &str) -> Option<String> {
    let lower = value.to_ascii_lowercase();
    if let Some(idx) = lower.find("vol.") {
        return take_volume_tail(&value[idx..]);
    }
    if let Some(idx) = lower.find("vol") {
        return take_volume_tail(&value[idx..]);
    }

    for marker in ["第", "巻", "卷", "上巻", "下巻", "上卷", "下卷", "前編", "後編", "Final"] {
        if let Some(idx) = value.find(marker) {
            return take_volume_tail(&value[idx..]);
        }
    }

    None
}

fn take_volume_tail(value: &str) -> Option<String> {
    let mut out = String::new();
    for ch in value.chars() {
        if ch.is_whitespace() && !out.is_empty() {
            break;
        }
        if ch == '[' || ch == '(' || ch == '\u{3010}' {
            break;
        }
        out.push(ch);
        if out.chars().count() >= 16 {
            break;
        }
    }
    some_non_empty(out.trim())
}

fn make_group_key(title: &str, parody: Option<&str>, circle: Option<&str>) -> String {
    [circle.unwrap_or(""), parody.unwrap_or(""), title]
        .join("|")
        .chars()
        .filter(|ch| !ch.is_whitespace() && !matches!(ch, '[' | ']' | '(' | ')' | '\u{3010}' | '\u{3011}'))
        .collect::<String>()
        .to_lowercase()
}

fn some_non_empty(value: &str) -> Option<String> {
    if value.trim().is_empty() {
        None
    } else {
        Some(value.trim().to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            scan_library,
            load_rules,
            save_rules,
            clear_thumbnail_cache,
            open_folder
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_fixed_release_author_title_parody_tags_slots() {
        let meta = parse_name_meta(
            "(同人誌) [こーひーめーかー (朝峰テル)] Another Personality (Fate Grand Order) [DL版] [中国翻訳]",
        );

        assert_eq!(meta.event.as_deref(), Some("同人誌"));
        assert_eq!(meta.kind, "doujin_event");
        assert_eq!(meta.circle.as_deref(), Some("こーひーめーかー"));
        assert_eq!(meta.author.as_deref(), Some("朝峰テル"));
        assert_eq!(meta.display_title, "Another Personality");
        assert_eq!(meta.parody.as_deref(), Some("Fate/Grand Order"));
        assert_eq!(meta.language, "zh");
        assert_eq!(meta.tags, vec!["DL版".to_string()]);
    }

    #[test]
    fn parses_new_author_first_folders_without_release_kind() {
        let meta = parse_name_meta("[COMEX (珍緑)] 婦長の搾精療法 (FateGrand Order) [中国翻訳] [DL版]");

        assert_eq!(meta.event, None);
        assert_eq!(meta.kind, "artist_work");
        assert_eq!(meta.circle.as_deref(), Some("COMEX"));
        assert_eq!(meta.author.as_deref(), Some("珍緑"));
        assert_eq!(meta.display_title, "婦長の搾精療法");
        assert_eq!(meta.parody.as_deref(), Some("Fate/Grand Order"));
        assert_eq!(meta.tags, vec!["DL版".to_string()]);
    }

    #[test]
    fn parses_author_first_with_release_after_author() {
        let meta = parse_name_meta("[A極振り (sian)] (C87) ワイチョイス (よろず)");

        assert_eq!(meta.event.as_deref(), Some("C87"));
        assert_eq!(meta.kind, "doujin_event");
        assert_eq!(meta.circle.as_deref(), Some("A極振り"));
        assert_eq!(meta.author.as_deref(), Some("sian"));
        assert_eq!(meta.display_title, "ワイチョイス");
        assert_eq!(meta.parody.as_deref(), Some("よろず"));
    }

    #[test]
    fn inherits_collection_parent_author_for_child_folder() {
        let mut child = parse_name_meta("Another Personality (Fate Grand Order)");
        let parent = parse_name_meta("(合集) [こーひーめーかー (朝峰テル)]");

        inherit_collection_context(&mut child, &parent);

        assert_eq!(child.kind, "unknown");
        assert_eq!(child.event, None);
        assert_eq!(child.circle.as_deref(), Some("こーひーめーかー"));
        assert_eq!(child.author.as_deref(), Some("朝峰テル"));
        assert_eq!(child.display_title, "Another Personality");
        assert_eq!(child.parody.as_deref(), Some("Fate/Grand Order"));
    }

    #[test]
    fn finds_collection_context_multiple_levels_up() {
        let root = PathBuf::from("E:/Library");
        let child_folder = PathBuf::from("E:/Library/(合集) [こーひーめーかー (朝峰テル)]/FGO/Another Personality");

        let context = find_collection_context(&child_folder, &root).expect("collection parent");

        assert_eq!(context.kind, "artist_work");
        assert_eq!(context.event, None);
        assert_eq!(context.circle.as_deref(), Some("こーひーめーかー"));
        assert_eq!(context.author.as_deref(), Some("朝峰テル"));
    }

    #[test]
    fn inherits_collection_author_when_child_starts_with_year_tag() {
        let mut child = parse_name_meta("[2019] とろかせおるがずむ [汉化拼接版]");
        let parent = parse_name_meta("(合集) [Vadass (おるとろ)] (MILF)(肉感)");

        inherit_collection_context(&mut child, &parent);

        assert_eq!(parent.kind, "artist_work");
        assert_eq!(child.kind, "artist_work");
        assert_eq!(child.circle.as_deref(), Some("Vadass"));
        assert_eq!(child.author.as_deref(), Some("おるとろ"));
        assert_eq!(child.display_title, "とろかせおるがずむ");
    }

    #[test]
    fn collection_parent_creator_overrides_matching_child_alias() {
        let mut child = parse_name_meta("(C81) [ABDG包囲網 (皿成高味)] BEAST ATTACK! (スイートプリキュア)");
        let parent = parse_name_meta("(合集) [皿成高味] (古早味)");

        inherit_collection_context(&mut child, &parent);

        assert_eq!(child.circle.as_deref(), Some("皿成高味"));
        assert_eq!(child.author, None);
    }

    #[test]
    fn keeps_leading_square_title_after_author() {
        let meta = parse_name_meta("[御堂つかさ] [M] MUSEUM [汉化][高清]");

        assert_eq!(meta.circle.as_deref(), Some("御堂つかさ"));
        assert_eq!(meta.display_title, "[M] MUSEUM");
        assert_eq!(meta.tags, vec!["高清".to_string()]);
    }

    #[test]
    fn treats_first_parentheses_as_release_not_parody() {
        let meta = parse_name_meta("(単行本) [DISTANCE] HHH トリプルエッチ [中国翻訳]");

        assert_eq!(meta.event.as_deref(), Some("単行本"));
        assert_eq!(meta.kind, "commercial_book");
        assert_eq!(meta.circle.as_deref(), Some("DISTANCE"));
        assert_eq!(meta.display_title, "HHH トリプルエッチ");
        assert_eq!(meta.parody, None);
    }

    #[test]
    fn moves_magazine_source_to_event_without_duplicate_release_label() {
        let meta = parse_name_meta("(雜誌&短篇) [Sample] Short Story (COMIC Example 2020年05月号) [中国翻訳]");

        assert_eq!(meta.kind, "magazine_short");
        assert_eq!(meta.event.as_deref(), Some("COMIC Example 2020年05月号"));
        assert_eq!(meta.display_title, "Short Story");
        assert_eq!(meta.parody, None);
    }

    #[test]
    fn moves_year_month_magazine_issue_to_event() {
        let meta = parse_name_meta("[Sample] Short Story (COMIC HOTMILK 2010\u{5e74}10\u{6708}\u{53f7}) [DL\u{7248}]");

        assert_eq!(meta.kind, "magazine_short");
        assert_eq!(meta.event.as_deref(), Some("COMIC HOTMILK 2010\u{5e74}10\u{6708}\u{53f7}"));
        assert_eq!(meta.display_title, "Short Story");
        assert_eq!(meta.parody, None);
    }

    #[test]
    fn moves_month_only_comic_magazine_issue_to_event() {
        let meta = parse_name_meta(
            "[Sample] Short Story (\u{30b3}\u{30df}\u{30c3}\u{30af}\u{30e1}\u{30ac}\u{30b9}\u{30c8}\u{30a2}10\u{6708}\u{53f7})",
        );

        assert_eq!(meta.kind, "magazine_short");
        assert_eq!(
            meta.event.as_deref(),
            Some("\u{30b3}\u{30df}\u{30c3}\u{30af}\u{30e1}\u{30ac}\u{30b9}\u{30c8}\u{30a2}10\u{6708}\u{53f7}")
        );
        assert_eq!(meta.display_title, "Short Story");
        assert_eq!(meta.parody, None);
    }

    #[test]
    fn treats_summer_release_labels_as_doujin_events() {
        let meta = parse_name_meta("(xxxSummer) [Sample Circle] Summer Book [DL版]");

        assert_eq!(meta.event.as_deref(), Some("xxxSummer"));
        assert_eq!(meta.kind, "doujin_event");
        assert_eq!(meta.display_title, "Summer Book");
    }
}
