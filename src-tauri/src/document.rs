use atomic_write_file::AtomicWriteFile;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chardetng::{EncodingDetector, Iso2022JpDetection, Utf8Detection};
use encoding_rs::Encoding;
use percent_encoding::percent_decode_str;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};

const UTF8_BOM: &[u8] = &[0xEF, 0xBB, 0xBF];
const UTF16_LE_BOM: &[u8] = &[0xFF, 0xFE];
const UTF16_BE_BOM: &[u8] = &[0xFE, 0xFF];
const MAX_LOCAL_IMAGE_BYTES: u64 = 5 * 1024 * 1024;
const MAX_LOCAL_IMAGE_TOTAL_BYTES: u64 = 10 * 1024 * 1024;
const MAX_LOCAL_IMAGE_COUNT: usize = 32;
const MAX_LOCAL_IMAGE_SOURCE_LENGTH: usize = 2_048;
const MAX_DOCUMENT_BYTES: u64 = 64 * 1024 * 1024;
const MAX_IMAGE_DOCUMENT_BYTES: u64 = 32 * 1024 * 1024;
const MAX_PDF_DOCUMENT_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocumentPayload {
    pub path: String,
    pub name: String,
    pub content: String,
    pub encoding: String,
    pub has_bom: bool,
    pub line_ending: String,
    pub size: u64,
    pub lossy: bool,
    pub version: String,
    /// The file system reports the file as write protected.
    pub read_only: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub path: String,
    pub size: u64,
    pub version: String,
}

/// Read-only binary document (image or PDF) delivered to the viewer as base64.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BinaryDocumentPayload {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub mime: String,
    pub base64: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImagePayload {
    pub source: String,
    pub data_url: Option<String>,
    pub path: Option<String>,
    pub error: Option<String>,
}

struct DecodedText {
    content: String,
    encoding: String,
    has_bom: bool,
    lossy: bool,
}

/// File commands run on the blocking pool: a slow or unreachable network share
/// must never freeze the window (synchronous commands run on the main thread).
async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(task)
        .await
        .map_err(|error| format!("Der Dateizugriff wurde abgebrochen: {error}"))?
}

#[tauri::command]
pub async fn read_document(
    path: String,
    encoding: Option<String>,
) -> Result<DocumentPayload, String> {
    blocking(move || read_document_blocking(path, encoding)).await
}

pub(crate) fn read_document_blocking(
    path: String,
    encoding: Option<String>,
) -> Result<DocumentPayload, String> {
    let (path, bytes) = read_document_file(&path, MAX_DOCUMENT_BYTES, Path::canonicalize)?;
    let decoded = match encoding.as_deref() {
        Some(name) => decode_text_as(&bytes, name)?,
        None => decode_text(&bytes)?,
    };

    Ok(DocumentPayload {
        path: display_path(&path),
        name: display_name(&path),
        line_ending: detect_line_ending(&decoded.content).to_string(),
        content: decoded.content,
        encoding: decoded.encoding,
        has_bom: decoded.has_bom,
        size: bytes.len() as u64,
        lossy: decoded.lossy,
        version: content_version(&bytes),
        read_only: fs::metadata(&path).is_ok_and(|metadata| metadata.permissions().readonly()),
    })
}

/// Images and PDF files are never decoded as text. The content type is taken
/// from the file signature, not the extension, so a mislabeled file is either
/// shown with its real type or rejected.
#[tauri::command]
pub async fn read_binary_document(
    path: String,
    kind: String,
) -> Result<BinaryDocumentPayload, String> {
    blocking(move || read_binary_document_blocking(path, kind)).await
}

pub(crate) fn read_binary_document_blocking(
    path: String,
    kind: String,
) -> Result<BinaryDocumentPayload, String> {
    let limit = match kind.as_str() {
        "image" => MAX_IMAGE_DOCUMENT_BYTES,
        "pdf" => MAX_PDF_DOCUMENT_BYTES,
        _ => return Err("Unbekannte Binärdokumentart.".into()),
    };
    let (path, bytes) = read_document_file(&path, limit, Path::canonicalize)?;
    let mime = if kind == "pdf" {
        if !bytes.starts_with(b"%PDF-") {
            return Err(
                "Die Datei beginnt nicht mit einer PDF-Signatur und wird nicht dargestellt.".into(),
            );
        }
        "application/pdf"
    } else {
        image_mime(&bytes)?
    };

    Ok(BinaryDocumentPayload {
        path: display_path(&path),
        name: display_name(&path),
        size: bytes.len() as u64,
        mime: mime.into(),
        base64: BASE64.encode(bytes),
    })
}

#[tauri::command]
pub async fn write_document(
    path: String,
    content: String,
    encoding: String,
    has_bom: bool,
    line_ending: String,
    expected_version: Option<String>,
) -> Result<SaveResult, String> {
    blocking(move || {
        write_document_blocking(
            path,
            content,
            encoding,
            has_bom,
            line_ending,
            expected_version,
        )
    })
    .await
}

pub(crate) fn write_document_blocking(
    path: String,
    content: String,
    encoding: String,
    has_bom: bool,
    line_ending: String,
    expected_version: Option<String>,
) -> Result<SaveResult, String> {
    let mut path = checked_path(&path)?;

    if path.exists() && path.is_dir() {
        return Err("Der gewählte Pfad ist ein Ordner.".into());
    }

    if path.exists() {
        let metadata = fs::symlink_metadata(&path)
            .map_err(|error| format!("Dateimetadaten können nicht gelesen werden: {error}"))?;
        if metadata.file_type().is_symlink() {
            path = path.canonicalize().map_err(|error| {
                format!("Dateiverknüpfung kann nicht aufgelöst werden: {error}")
            })?;
        }
    }

    let parent = path
        .parent()
        .ok_or_else(|| "Der Zielpfad besitzt keinen gültigen übergeordneten Ordner.".to_string())?;
    if !parent.is_dir() {
        return Err("Der Zielordner existiert nicht.".into());
    }

    let normalized = normalize_line_endings(&content, &line_ending)?;
    let bytes = encode_text(&normalized, &encoding, has_bom)?;
    let size = bytes.len() as u64;
    if size > MAX_DOCUMENT_BYTES {
        return Err(format!(
            "Das Dokument ist größer als {} MiB und wird nicht gespeichert.",
            MAX_DOCUMENT_BYTES / 1024 / 1024
        ));
    }

    check_file_version(&path, expected_version.as_deref())?;
    let mut file = AtomicWriteFile::open(&path)
        .map_err(|error| format!("Temporäre Speicherdatei kann nicht erstellt werden: {error}"))?;
    file.write_all(&bytes)
        .map_err(|error| format!("Datei kann nicht geschrieben werden: {error}"))?;
    // Check again after staging bytes, immediately before the atomic replacement.
    check_file_version(&path, expected_version.as_deref())?;
    file.commit()
        .map_err(|error| format!("Datei kann nicht atomar ersetzt werden: {error}"))?;

    Ok(SaveResult {
        path: display_path(&path),
        size,
        version: content_version(&bytes),
    })
}

fn content_version(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn check_file_version(path: &Path, expected: Option<&str>) -> Result<(), String> {
    if let Some(expected) = expected {
        let current = read_bounded_file(path, MAX_DOCUMENT_BYTES)
            .map_err(|_| "Die ursprüngliche Datei fehlt oder kann nicht mehr gelesen werden. Bitte mit Speichern unter an einem anderen Ort sichern.".to_string())?;
        if content_version(&current) != expected {
            return Err("Die Datei wurde außerhalb von P-Viewer geändert. Zum Schutz dieser Änderungen wurde nicht gespeichert. Bitte mit Speichern unter an einem anderen Ort sichern oder die Datei neu öffnen.".into());
        }
    }
    Ok(())
}

/// Opening an explicitly selected document must not depend on canonicalization:
/// Windows network providers can read a file but fail GetFinalPathNameByHandle
/// (used by canonicalize), e.g. on SMB/NAS or virtual mapped drives. Read through
/// the supplied path first, then use the canonical path only when available.
/// Keep an absolute fallback so subsequent saves do not depend on the cwd.
///
/// This is NOT a containment check. Preview resource loaders must still require
/// canonical paths before checking their document-directory security boundary.
/// The resolver is injectable so tests can reproduce provider failures without
/// requiring a particular NAS, credentials or a globally mapped drive.
fn read_document_file(
    value: &str,
    limit: u64,
    canonicalize: impl FnOnce(&Path) -> std::io::Result<PathBuf>,
) -> Result<(PathBuf, Vec<u8>), String> {
    let path = std::path::absolute(checked_path(value)?)
        .map_err(|error| format!("Dateipfad kann nicht aufgelöst werden: {error}"))?;
    let bytes = read_bounded_file(&path, limit)?;
    let path = canonicalize(&path).unwrap_or(path);
    Ok((path, bytes))
}

pub(crate) fn read_bounded_file(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    // Reject ordinary special-file inputs before open (e.g. a Unix FIFO would
    // otherwise block). The opened handle is still checked below for file races.
    let before = fs::metadata(path).map_err(|error| format!("Dateimetadaten fehlen: {error}"))?;
    if !before.is_file() {
        return Err("Der gewählte Pfad ist keine reguläre Datei.".into());
    }
    let file = fs::File::open(path)
        .map_err(|error| format!("Datei kann nicht geöffnet werden: {error}"))?;
    let metadata = file
        .metadata()
        .map_err(|error| format!("Dateimetadaten fehlen: {error}"))?;
    if !metadata.is_file() {
        return Err("Der gewählte Pfad ist keine reguläre Datei.".into());
    }
    if metadata.len() > limit {
        return Err(format!(
            "Die Datei überschreitet das Größenlimit von {limit} Bytes."
        ));
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Datei kann nicht gelesen werden: {error}"))?;
    if bytes.len() as u64 > limit {
        return Err("Das Dateilimit wurde während des Lesens überschritten.".into());
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn read_local_images(
    document_path: String,
    sources: Vec<String>,
) -> Result<Vec<LocalImagePayload>, String> {
    blocking(move || read_local_images_blocking(document_path, sources)).await
}

pub(crate) fn read_local_images_blocking(
    document_path: String,
    sources: Vec<String>,
) -> Result<Vec<LocalImagePayload>, String> {
    if sources.len() > MAX_LOCAL_IMAGE_COUNT {
        return Err(format!(
            "Pro Vorschau werden höchstens {MAX_LOCAL_IMAGE_COUNT} lokale Bilder geladen."
        ));
    }

    let document_path = checked_path(&document_path)?
        .canonicalize()
        .map_err(|error| format!("Dokumentpfad kann nicht aufgelöst werden: {error}"))?;
    if !document_path.is_file() {
        return Err("Der Dokumentpfad zeigt nicht auf eine Datei.".into());
    }
    let parent = document_path
        .parent()
        .ok_or_else(|| "Das Dokument besitzt keinen gültigen übergeordneten Ordner.".to_string())?;

    let mut seen = HashSet::new();
    let mut total_bytes = 0u64;
    let mut payloads = Vec::with_capacity(sources.len());

    for source in sources {
        if !seen.insert(source.clone()) {
            continue;
        }
        payloads.push(
            match resolve_local_image(parent, &source, &mut total_bytes) {
                Ok((data_url, path)) => LocalImagePayload {
                    source,
                    data_url: Some(data_url),
                    path: Some(path),
                    error: None,
                },
                Err(error) => LocalImagePayload {
                    source,
                    data_url: None,
                    path: None,
                    error: Some(error),
                },
            },
        );
    }

    Ok(payloads)
}

fn resolve_local_image(
    parent: &Path,
    source: &str,
    total_bytes: &mut u64,
) -> Result<(String, String), String> {
    if source.trim().is_empty() {
        return Err("Die Bildreferenz ist leer.".into());
    }
    if source.len() > MAX_LOCAL_IMAGE_SOURCE_LENGTH {
        return Err("Die Bildreferenz ist zu lang.".into());
    }

    let source_without_suffix = source
        .split(['?', '#'])
        .next()
        .ok_or_else(|| "Die Bildreferenz ist leer.".to_string())?;
    let decoded_source = percent_decode_str(source_without_suffix)
        .decode_utf8()
        .map_err(|_| "Die Bildreferenz enthält ungültige URL-Zeichen.".to_string())?;
    let source_path = PathBuf::from(decoded_source.as_ref());
    if source_path.is_absolute()
        || source_path
            .components()
            .any(|component| matches!(component, Component::Prefix(_) | Component::RootDir))
    {
        return Err("Aus Sicherheitsgründen sind nur relative Bildpfade erlaubt.".into());
    }

    let canonical = parent
        .join(source_path)
        .canonicalize()
        .map_err(|error| format!("Lokales Bild kann nicht gefunden werden: {error}"))?;
    if !canonical.starts_with(parent) {
        return Err("Die Bildreferenz liegt außerhalb des Dokumentordners.".into());
    }

    let metadata = fs::metadata(&canonical)
        .map_err(|error| format!("Bildmetadaten können nicht gelesen werden: {error}"))?;
    if !metadata.is_file() {
        return Err("Die Bildreferenz zeigt nicht auf eine Datei.".into());
    }
    if metadata.len() > MAX_LOCAL_IMAGE_BYTES {
        return Err(format!(
            "Das Bild ist größer als {} MiB.",
            MAX_LOCAL_IMAGE_BYTES / 1024 / 1024
        ));
    }
    if total_bytes.saturating_add(metadata.len()) > MAX_LOCAL_IMAGE_TOTAL_BYTES {
        return Err(format!(
            "Lokale Bilder überschreiten zusammen das Limit von {} MiB.",
            MAX_LOCAL_IMAGE_TOTAL_BYTES / 1024 / 1024
        ));
    }

    let bytes = read_bounded_file(&canonical, MAX_LOCAL_IMAGE_BYTES)?;
    if bytes.len() as u64 > MAX_LOCAL_IMAGE_BYTES
        || total_bytes.saturating_add(bytes.len() as u64) > MAX_LOCAL_IMAGE_TOTAL_BYTES
    {
        return Err("Das lokale Bildlimit wurde während des Lesens überschritten.".into());
    }
    let mime = image_mime(&bytes)?;
    *total_bytes += bytes.len() as u64;

    Ok((
        format!("data:{mime};base64,{}", BASE64.encode(bytes)),
        display_path(&canonical),
    ))
}

fn image_mime(bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Ok("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Ok("image/gif")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Ok("image/webp")
    } else if bytes.starts_with(b"BM") {
        Ok("image/bmp")
    } else if bytes.starts_with(&[0x00, 0x00, 0x01, 0x00]) {
        Ok("image/x-icon")
    } else if bytes.len() >= 12
        && &bytes[4..8] == b"ftyp"
        && (&bytes[8..12] == b"avif" || &bytes[8..12] == b"avis")
    {
        Ok("image/avif")
    } else {
        Err("Aus Sicherheitsgründen werden nur geprüfte PNG-, JPEG-, GIF-, WebP-, BMP-, ICO- und AVIF-Bilder geladen.".into())
    }
}

fn checked_path(value: &str) -> Result<PathBuf, String> {
    if value.trim().is_empty() {
        return Err("Es wurde kein Dateipfad angegeben.".into());
    }
    Ok(PathBuf::from(value))
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| display_path(path))
}

/// Canonicalized Windows paths carry the `\\?\` extended-length prefix, which is
/// confusing in the UI and rejected by some third-party tools. Regular paths are
/// returned unchanged; other platforms never produce the prefix.
fn display_path(path: &Path) -> String {
    simplify_extended_path(&path.to_string_lossy())
}

fn simplify_extended_path(value: &str) -> String {
    if let Some(rest) = value.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    if let Some(rest) = value.strip_prefix(r"\\?\") {
        let bytes = rest.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return rest.to_string();
        }
    }
    value.to_string()
}

fn decode_text_as(bytes: &[u8], name: &str) -> Result<DecodedText, String> {
    match name.to_ascii_uppercase().as_str() {
        "UTF-16LE" => decode_utf16(
            bytes.strip_prefix(UTF16_LE_BOM).unwrap_or(bytes),
            true,
            bytes.starts_with(UTF16_LE_BOM),
        ),
        "UTF-16BE" => decode_utf16(
            bytes.strip_prefix(UTF16_BE_BOM).unwrap_or(bytes),
            false,
            bytes.starts_with(UTF16_BE_BOM),
        ),
        "UTF-8" => {
            let content = std::str::from_utf8(bytes.strip_prefix(UTF8_BOM).unwrap_or(bytes))
                .map_err(|_| "Die Datei enthält kein gültiges UTF-8.".to_string())?;
            if content.contains('\0') {
                return Err("Binärdateien werden nicht als Text geöffnet.".into());
            }
            Ok(DecodedText {
                content: content.into(),
                encoding: "UTF-8".into(),
                has_bom: bytes.starts_with(UTF8_BOM),
                lossy: false,
            })
        }
        _ => {
            if looks_binary(bytes) {
                return Err("Binärdateien werden nicht als Text geöffnet.".into());
            }
            let encoding = Encoding::for_label(name.as_bytes())
                .ok_or_else(|| "Unbekannte Zeichenkodierung.".to_string())?;
            let (content, lossy) = encoding.decode_without_bom_handling(bytes);
            Ok(DecodedText {
                content: content.into_owned(),
                encoding: encoding.name().into(),
                has_bom: false,
                lossy,
            })
        }
    }
}

fn decode_text(bytes: &[u8]) -> Result<DecodedText, String> {
    if bytes.starts_with(UTF8_BOM) {
        let content = std::str::from_utf8(&bytes[UTF8_BOM.len()..])
            .map_err(|_| "Die Datei enthält ungültiges UTF-8 nach dem BOM.".to_string())?;
        return Ok(DecodedText {
            content: content.to_owned(),
            encoding: "UTF-8".into(),
            has_bom: true,
            lossy: false,
        });
    }

    if bytes.starts_with(UTF16_LE_BOM) {
        return decode_utf16(&bytes[UTF16_LE_BOM.len()..], true, true);
    }

    if bytes.starts_with(UTF16_BE_BOM) {
        return decode_utf16(&bytes[UTF16_BE_BOM.len()..], false, true);
    }

    // Registry exports, some PowerShell files and Windows tools write UTF-16
    // without a BOM. Their interleaved NUL bytes must not be mistaken for binary.
    if let Some(little_endian) = detect_utf16_without_bom(bytes) {
        if let Ok(decoded) = decode_utf16(bytes, little_endian, false) {
            return Ok(decoded);
        }
    }

    if looks_binary(bytes) {
        return Err("Binärdateien werden derzeit nicht als Text geöffnet.".into());
    }

    if let Ok(content) = std::str::from_utf8(bytes) {
        return Ok(DecodedText {
            content: content.to_owned(),
            encoding: "UTF-8".into(),
            has_bom: false,
            lossy: false,
        });
    }

    let mut detector = EncodingDetector::new(Iso2022JpDetection::Allow);
    detector.feed(bytes, true);
    let encoding = detector.guess(None, Utf8Detection::Allow);
    let (content, lossy) = encoding.decode_without_bom_handling(bytes);

    Ok(DecodedText {
        content: content.into_owned(),
        encoding: encoding.name().to_string(),
        has_bom: false,
        lossy,
    })
}

fn decode_utf16(bytes: &[u8], little_endian: bool, has_bom: bool) -> Result<DecodedText, String> {
    if !bytes.len().is_multiple_of(2) {
        return Err("Die UTF-16-Datei besitzt eine unvollständige Bytefolge.".into());
    }

    let units: Vec<u16> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| {
            if little_endian {
                u16::from_le_bytes(*pair)
            } else {
                u16::from_be_bytes(*pair)
            }
        })
        .collect();

    let content = String::from_utf16(&units)
        .map_err(|_| "Die Datei enthält ungültige UTF-16-Zeichen.".to_string())?;

    Ok(DecodedText {
        content,
        encoding: if little_endian {
            "UTF-16LE"
        } else {
            "UTF-16BE"
        }
        .into(),
        has_bom,
        lossy: false,
    })
}

fn looks_binary(bytes: &[u8]) -> bool {
    bytes.contains(&0)
}

/// Returns `Some(little_endian)` when the sample looks like BOM-less UTF-16 text:
/// almost every code unit is a printable ASCII character paired with a NUL byte
/// in a consistent byte order.
fn detect_utf16_without_bom(bytes: &[u8]) -> Option<bool> {
    if bytes.len() < 4 || !bytes.len().is_multiple_of(2) {
        return None;
    }
    let sample = &bytes[..bytes.len().min(8_192)];
    let pairs = sample.len() / 2;
    let mut little_endian_text = 0usize;
    let mut big_endian_text = 0usize;
    for pair in sample.as_chunks::<2>().0 {
        if pair[1] == 0 && is_text_byte(pair[0]) {
            little_endian_text += 1;
        }
        if pair[0] == 0 && is_text_byte(pair[1]) {
            big_endian_text += 1;
        }
    }

    let threshold = pairs.saturating_mul(9) / 10;
    if little_endian_text >= threshold && little_endian_text > big_endian_text {
        Some(true)
    } else if big_endian_text >= threshold && big_endian_text > little_endian_text {
        Some(false)
    } else {
        None
    }
}

fn is_text_byte(byte: u8) -> bool {
    matches!(byte, b'\t' | b'\n' | b'\r' | 0x20..=0x7E)
}

fn detect_line_ending(content: &str) -> &'static str {
    let bytes = content.as_bytes();
    let mut crlf = 0usize;
    let mut lf = 0usize;
    let mut cr = 0usize;
    let mut index = 0usize;

    while index < bytes.len() {
        match bytes[index] {
            b'\r' if bytes.get(index + 1) == Some(&b'\n') => {
                crlf += 1;
                index += 2;
            }
            b'\r' => {
                cr += 1;
                index += 1;
            }
            b'\n' => {
                lf += 1;
                index += 1;
            }
            _ => index += 1,
        }
    }

    if crlf >= lf && crlf >= cr && crlf > 0 {
        "crlf"
    } else if cr > lf && cr > 0 {
        "cr"
    } else {
        "lf"
    }
}

fn normalize_line_endings(content: &str, line_ending: &str) -> Result<String, String> {
    let normalized = content.replace("\r\n", "\n").replace('\r', "\n");
    match line_ending {
        "lf" => Ok(normalized),
        "crlf" => Ok(normalized.replace('\n', "\r\n")),
        "cr" => Ok(normalized.replace('\n', "\r")),
        _ => Err(format!("Unbekannter Zeilenumbruch: {line_ending}")),
    }
}

fn encode_text(content: &str, encoding_name: &str, has_bom: bool) -> Result<Vec<u8>, String> {
    let normalized_name = encoding_name.trim().to_ascii_uppercase();

    match normalized_name.as_str() {
        "UTF-8" | "UTF8" => {
            let mut bytes =
                Vec::with_capacity(content.len() + usize::from(has_bom) * UTF8_BOM.len());
            if has_bom {
                bytes.extend_from_slice(UTF8_BOM);
            }
            bytes.extend_from_slice(content.as_bytes());
            Ok(bytes)
        }
        "UTF-16LE" | "UTF16LE" => encode_utf16(content, true, has_bom),
        "UTF-16BE" | "UTF16BE" => encode_utf16(content, false, has_bom),
        _ => {
            let encoding = Encoding::for_label(encoding_name.as_bytes())
                .ok_or_else(|| format!("Nicht unterstützte Zeichenkodierung: {encoding_name}"))?;
            let (bytes, _, had_errors) = encoding.encode(content);
            if had_errors {
                return Err(format!(
                    "Der Text enthält Zeichen, die nicht als {} gespeichert werden können. Bitte UTF-8 wählen.",
                    encoding.name()
                ));
            }
            Ok(bytes.into_owned())
        }
    }
}

fn encode_utf16(content: &str, little_endian: bool, has_bom: bool) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::with_capacity(content.len() * 2 + usize::from(has_bom) * 2);
    if has_bom {
        bytes.extend_from_slice(if little_endian {
            UTF16_LE_BOM
        } else {
            UTF16_BE_BOM
        });
    }

    for unit in content.encode_utf16() {
        let encoded = if little_endian {
            unit.to_le_bytes()
        } else {
            unit.to_be_bytes()
        };
        bytes.extend_from_slice(&encoded);
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf8_and_detects_crlf() {
        let decoded = decode_text(b"hello\r\nworld\r\n").unwrap();
        assert_eq!(decoded.content, "hello\r\nworld\r\n");
        assert_eq!(decoded.encoding, "UTF-8");
        assert_eq!(detect_line_ending(&decoded.content), "crlf");
    }

    #[test]
    fn round_trips_utf16_le_with_bom() {
        let original = "P-Viewer \u{1F43C}\nFormel";
        let encoded = encode_text(original, "UTF-16LE", true).unwrap();
        let decoded = decode_text(&encoded).unwrap();
        assert_eq!(decoded.content, original);
        assert_eq!(decoded.encoding, "UTF-16LE");
        assert!(decoded.has_bom);
    }

    #[test]
    fn normalizes_line_endings() {
        let normalized = normalize_line_endings("a\r\nb\nc\r", "crlf").unwrap();
        assert_eq!(normalized, "a\r\nb\r\nc\r\n");
    }

    #[test]
    fn rejects_binary_input() {
        let error = decode_text(&[0x41, 0x00, 0x42]).err().unwrap();
        assert!(error.contains("Binärdateien"));
        let mixed = decode_text(&[0x41, 0x00, 0x42, 0x00, 0x00, 0x00, 0xFF, 0xFE])
            .err()
            .unwrap();
        assert!(mixed.contains("Binärdateien"));
    }

    #[test]
    fn decodes_utf16_without_bom_in_both_byte_orders() {
        let little_endian =
            encode_text("Windows Registry Editor\r\n[HKEY]\r\n", "UTF-16LE", false).unwrap();
        let decoded = decode_text(&little_endian).unwrap();
        assert_eq!(decoded.content, "Windows Registry Editor\r\n[HKEY]\r\n");
        assert_eq!(decoded.encoding, "UTF-16LE");
        assert!(!decoded.has_bom);

        let big_endian = encode_text("Alpha Beta Gamma", "UTF-16BE", false).unwrap();
        let decoded = decode_text(&big_endian).unwrap();
        assert_eq!(decoded.content, "Alpha Beta Gamma");
        assert_eq!(decoded.encoding, "UTF-16BE");
    }

    #[test]
    fn simplifies_extended_windows_paths_for_display() {
        assert_eq!(
            simplify_extended_path(r"\\?\C:\Users\me\notes.md"),
            r"C:\Users\me\notes.md"
        );
        assert_eq!(
            simplify_extended_path(r"\\?\UNC\server\share\doc.txt"),
            r"\\server\share\doc.txt"
        );
        assert_eq!(simplify_extended_path(r"C:\plain.txt"), r"C:\plain.txt");
        assert_eq!(
            simplify_extended_path("/home/me/plain.txt"),
            "/home/me/plain.txt"
        );
        assert_eq!(
            simplify_extended_path(r"\\?\Volume{guid}\x"),
            r"\\?\Volume{guid}\x"
        );
    }

    #[test]
    fn document_reads_survive_provider_canonicalization_errors() {
        let directory = tempfile::tempdir().unwrap();
        // These are real reads; only the provider's final-path query is mocked.
        for (name, content) in [
            ("Notizen ä.txt", b"hello\r\n".as_slice()),
            ("photo.png", b"\x89PNG\r\n\x1a\ncontent".as_slice()),
            ("paper.pdf", b"%PDF-1.7\n".as_slice()),
        ] {
            let path = directory.path().join(name);
            fs::write(&path, content).unwrap();
            for code in [2, 3, 5, 50] {
                let (opened_path, bytes) =
                    read_document_file(&path.to_string_lossy(), 1024, |_| {
                        Err(std::io::Error::from_raw_os_error(code))
                    })
                    .unwrap();
                assert_eq!(bytes, content);
                assert_eq!(opened_path, std::path::absolute(&path).unwrap());
                assert!(opened_path.is_absolute());
                assert_eq!(fs::read(&opened_path).unwrap(), content);
            }
        }
    }

    #[test]
    fn fallback_path_supports_conditional_save_and_conflict_detection() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("save.txt");
        fs::write(&path, "original").unwrap();
        let (opened_path, bytes) = read_document_file(&path.to_string_lossy(), 1024, |_| {
            Err(std::io::Error::from_raw_os_error(2))
        })
        .unwrap();
        let name = display_path(&opened_path);
        let saved = write_document_blocking(
            name.clone(),
            "changed".into(),
            "UTF-8".into(),
            false,
            "lf".into(),
            Some(content_version(&bytes)),
        )
        .unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"changed");
        fs::write(&path, "external").unwrap();
        assert!(write_document_blocking(
            name,
            "mine".into(),
            "UTF-8".into(),
            false,
            "lf".into(),
            Some(saved.version),
        )
        .unwrap_err()
        .contains("außerhalb"));
        assert_eq!(fs::read(&path).unwrap(), b"external");
    }

    #[test]
    fn document_read_still_requires_a_regular_existing_file_within_limit() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("bounded.txt");
        fs::write(&path, b"12345").unwrap();
        for (value, limit) in [
            (path.to_string_lossy().into_owned(), 4),
            (directory.path().to_string_lossy().into_owned(), 1024),
            (
                directory
                    .path()
                    .join("missing")
                    .to_string_lossy()
                    .into_owned(),
                1024,
            ),
            (" ".into(), 1024),
        ] {
            assert!(read_document_file(&value, limit, |_| {
                panic!("invalid input must fail before optional canonicalization")
            })
            .is_err());
        }
    }

    #[test]
    fn document_read_keeps_canonical_identity_when_available() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("document.txt");
        fs::write(&path, "content").unwrap();
        let (opened_path, _) =
            read_document_file(&path.to_string_lossy(), 1024, Path::canonicalize).unwrap();
        assert_eq!(opened_path, path.canonicalize().unwrap());
    }

    #[cfg(unix)]
    #[test]
    fn document_symlink_keeps_target_identity_and_save_behavior() {
        let directory = tempfile::tempdir().unwrap();
        let target = directory.path().join("target.txt");
        let link = directory.path().join("link.txt");
        fs::write(&target, "original").unwrap();
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let opened = read_document_blocking(link.to_string_lossy().into_owned(), None).unwrap();
        assert_eq!(opened.path, display_path(&target.canonicalize().unwrap()));
        write_document_blocking(
            opened.path,
            "changed".into(),
            "UTF-8".into(),
            false,
            "lf".into(),
            Some(opened.version),
        )
        .unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"changed");
        assert!(fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
    }

    #[test]
    fn relative_document_fallback_is_absolute_without_changing_cwd() {
        let directory = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
        let path = directory.path().join("relative.txt");
        fs::write(&path, "relative").unwrap();
        let relative = path.strip_prefix(std::env::current_dir().unwrap()).unwrap();
        let (opened_path, bytes) = read_document_file(&relative.to_string_lossy(), 1024, |_| {
            Err(std::io::Error::from_raw_os_error(2))
        })
        .unwrap();
        assert_eq!(opened_path, path);
        assert_eq!(bytes, b"relative");
    }

    #[cfg(windows)]
    #[test]
    fn absolute_windows_paths_preserve_network_roots() {
        // Pure path handling does not access these fictitious shares/drives.
        for value in [
            r"\\server\share\Folder ä\notes.txt",
            r"\\?\UNC\server\share\Folder ä\notes.txt",
            r"Z:\Folder ä\notes.txt",
            r"\\?\Z:\Folder ä\notes.txt",
        ] {
            let path = std::path::absolute(checked_path(value).unwrap()).unwrap();
            assert_eq!(path, PathBuf::from(value));
            assert_eq!(display_path(&path), simplify_extended_path(value));
        }
    }

    #[test]
    fn legacy_encoding_reports_unrepresentable_text() {
        let error = encode_text("snowman: \u{2603}", "windows-1252", false)
            .err()
            .unwrap();
        assert!(error.contains("UTF-8"));
    }

    #[test]
    fn conflict_detection_preserves_external_changes_and_deletion() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("conflict.txt");
        let name = path.to_string_lossy().into_owned();
        fs::write(&path, "original").unwrap();
        let opened = read_document_blocking(name.clone(), None).unwrap();
        fs::write(&path, "external").unwrap(); // Same length; mtime is irrelevant.
        let error = write_document_blocking(
            name.clone(),
            "mine".into(),
            "UTF-8".into(),
            false,
            "lf".into(),
            Some(opened.version.clone()),
        )
        .unwrap_err();
        assert!(error.contains("außerhalb"));
        assert_eq!(fs::read(&path).unwrap(), b"external");
        fs::remove_file(&path).unwrap();
        assert!(write_document_blocking(
            name,
            "mine".into(),
            "UTF-8".into(),
            false,
            "lf".into(),
            Some(opened.version)
        )
        .is_err());
        assert!(!path.exists());
    }

    #[test]
    fn conditional_save_returns_new_version_and_allows_next_save() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("save.txt");
        let name = path.to_string_lossy().into_owned();
        fs::write(&path, "original").unwrap();
        let opened = read_document_blocking(name.clone(), None).unwrap();
        let saved = write_document_blocking(
            name.clone(),
            "changed".into(),
            "UTF-8".into(),
            false,
            "lf".into(),
            Some(opened.version.clone()),
        )
        .unwrap();
        assert_ne!(opened.version, saved.version);
        assert_eq!(
            saved.version,
            read_document_blocking(name.clone(), None).unwrap().version
        );
        assert!(write_document_blocking(
            name,
            "again".into(),
            "UTF-8".into(),
            false,
            "lf".into(),
            Some(saved.version)
        )
        .is_ok());
    }

    #[test]
    fn bounded_read_checks_actual_size_and_binary_suffix() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("bounded.txt");
        fs::write(&path, b"12345").unwrap();
        assert!(read_bounded_file(&path, 4).is_err());
        assert_eq!(read_bounded_file(&path, 5).unwrap(), b"12345");
        assert!(read_bounded_file(directory.path(), 5).is_err());
        let mut bytes = vec![b'A'; 8192];
        bytes.push(0);
        assert!(decode_text(&bytes).is_err());
    }

    #[test]
    fn explicit_encoding_handles_ambiguous_bomless_unicode() {
        for text in ["你好", "Привет", "γειά", "😀"] {
            for little in [true, false] {
                let bytes = encode_utf16(text, little, false).unwrap();
                let decoded =
                    decode_text_as(&bytes, if little { "UTF-16LE" } else { "UTF-16BE" }).unwrap();
                assert_eq!(decoded.content, text);
                assert!(!decoded.has_bom);
            }
        }
        assert!(decode_text_as(&[0xff], "UTF-8").is_err());
        assert_eq!(
            decode_text_as(&[0xe4], "windows-1252").unwrap().content,
            "ä"
        );
    }

    #[test]
    fn command_round_trip_preserves_utf16_bom_and_crlf() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("paper.txt");
        let path_string = path.to_string_lossy().into_owned();

        let saved = write_document_blocking(
            path_string.clone(),
            "Alpha α\nBeta β\n".into(),
            "UTF-16LE".into(),
            true,
            "crlf".into(),
            None,
        )
        .unwrap();
        let raw = fs::read(&path).unwrap();
        let opened = read_document_blocking(path_string, None).unwrap();

        assert_eq!(saved.size, raw.len() as u64);
        assert!(raw.starts_with(UTF16_LE_BOM));
        assert_eq!(opened.content, "Alpha α\r\nBeta β\r\n");
        assert_eq!(opened.encoding, "UTF-16LE");
        assert!(opened.has_bom);
        assert_eq!(opened.line_ending, "crlf");
    }

    #[test]
    fn local_image_loader_uses_content_type_and_reports_individual_errors() {
        let directory = tempfile::tempdir().unwrap();
        let document = directory.path().join("paper.md");
        let image = directory.path().join("figure.asset");
        let disguised_svg = directory.path().join("figure.png");
        fs::write(&document, "![figure](figure.asset)").unwrap();
        fs::write(&image, b"\x89PNG\r\n\x1a\ncontent").unwrap();
        fs::write(&disguised_svg, "<svg/>").unwrap();

        let payloads = read_local_images_blocking(
            document.to_string_lossy().into_owned(),
            vec!["figure.asset".into(), "figure.png".into()],
        )
        .unwrap();

        assert_eq!(payloads.len(), 2);
        assert!(payloads[0]
            .data_url
            .as_deref()
            .unwrap()
            .starts_with("data:image/png;base64,"));
        assert!(payloads[0].error.is_none());
        assert!(payloads[1].data_url.is_none());
        assert!(payloads[1]
            .error
            .as_deref()
            .unwrap()
            .contains("Sicherheitsgründen"));
    }

    #[test]
    fn local_image_loader_blocks_paths_outside_document_directory() {
        let directory = tempfile::tempdir().unwrap();
        let document_directory = directory.path().join("document");
        fs::create_dir(&document_directory).unwrap();
        let document = document_directory.join("paper.html");
        let outside = directory.path().join("outside.png");
        fs::write(&document, "<img src=\"../outside.png\">").unwrap();
        fs::write(&outside, b"\x89PNG\r\n\x1a\ncontent").unwrap();

        let payloads = read_local_images_blocking(
            document.to_string_lossy().into_owned(),
            vec!["../outside.png".into()],
        )
        .unwrap();

        assert!(payloads[0].data_url.is_none());
        assert!(payloads[0].error.as_deref().unwrap().contains("außerhalb"));
    }

    #[test]
    fn local_image_loader_enforces_aggregate_size() {
        let directory = tempfile::tempdir().unwrap();
        let document = directory.path().join("paper.html");
        fs::write(&document, "<p>Preview</p>").unwrap();
        let mut image = vec![0u8; 4 * 1024 * 1024];
        image[..8].copy_from_slice(b"\x89PNG\r\n\x1a\n");
        for index in 0..3 {
            fs::write(directory.path().join(format!("image-{index}.png")), &image).unwrap();
        }

        let payloads = read_local_images_blocking(
            document.to_string_lossy().into_owned(),
            vec![
                "image-0.png".into(),
                "image-1.png".into(),
                "image-2.png".into(),
            ],
        )
        .unwrap();

        assert!(payloads[0].data_url.is_some());
        assert!(payloads[1].data_url.is_some());
        assert!(payloads[2].data_url.is_none());
        assert!(payloads[2].error.as_deref().unwrap().contains("zusammen"));
    }

    #[test]
    fn binary_documents_use_signatures_and_reject_text_or_mislabeled_input() {
        let directory = tempfile::tempdir().unwrap();
        let png = directory.path().join("photo.png");
        let jpeg_as_png = directory.path().join("really-jpeg.png");
        let pdf = directory.path().join("paper.pdf");
        let text = directory.path().join("notes.pdf");
        let avif = directory.path().join("modern.avif");
        fs::write(&png, b"\x89PNG\r\n\x1a\ncontent").unwrap();
        fs::write(&jpeg_as_png, [0xFF, 0xD8, 0xFF, 0xE0, 0x00]).unwrap();
        fs::write(&pdf, b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n").unwrap();
        fs::write(&text, "Nur Text").unwrap();
        let mut avif_bytes = vec![0x00, 0x00, 0x00, 0x1C];
        avif_bytes.extend_from_slice(b"ftypavif");
        avif_bytes.extend_from_slice(&[0u8; 8]);
        fs::write(&avif, &avif_bytes).unwrap();

        let opened =
            read_binary_document_blocking(png.to_string_lossy().into_owned(), "image".into())
                .unwrap();
        assert_eq!(opened.mime, "image/png");
        assert_eq!(opened.name, "photo.png");
        assert_eq!(opened.size, 15);
        assert_eq!(opened.base64, BASE64.encode(fs::read(&png).unwrap()));

        let mislabeled = read_binary_document_blocking(
            jpeg_as_png.to_string_lossy().into_owned(),
            "image".into(),
        )
        .unwrap();
        assert_eq!(mislabeled.mime, "image/jpeg");
        assert_eq!(
            read_binary_document_blocking(avif.to_string_lossy().into_owned(), "image".into())
                .unwrap()
                .mime,
            "image/avif"
        );
        assert_eq!(
            read_binary_document_blocking(pdf.to_string_lossy().into_owned(), "pdf".into())
                .unwrap()
                .mime,
            "application/pdf"
        );
        assert!(
            read_binary_document_blocking(text.to_string_lossy().into_owned(), "pdf".into())
                .unwrap_err()
                .contains("PDF-Signatur")
        );
        assert!(
            read_binary_document_blocking(text.to_string_lossy().into_owned(), "image".into())
                .unwrap_err()
                .contains("Sicherheitsgründen")
        );
        assert!(
            read_binary_document_blocking(png.to_string_lossy().into_owned(), "video".into())
                .unwrap_err()
                .contains("Unbekannte")
        );
        assert!(read_binary_document_blocking(
            directory.path().to_string_lossy().into_owned(),
            "image".into()
        )
        .is_err());
    }

    #[test]
    fn local_image_loader_limits_source_count() {
        let directory = tempfile::tempdir().unwrap();
        let document = directory.path().join("paper.html");
        fs::write(&document, "<p>Preview</p>").unwrap();
        let sources = (0..=MAX_LOCAL_IMAGE_COUNT)
            .map(|index| format!("image-{index}.png"))
            .collect();

        let error = read_local_images_blocking(document.to_string_lossy().into_owned(), sources)
            .unwrap_err();
        assert!(error.contains("höchstens"));
    }
}
