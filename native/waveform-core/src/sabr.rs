//! Pure-Rust YouTube SABR / UMP streaming client, InnerTube player client rotation,
//! WebM EBML cluster inspection, exponential-backoff stall recovery, and `MediaSource` adapter.

use std::collections::{BTreeMap, VecDeque};
use std::io::{Error as IoError, ErrorKind, Read, Seek, SeekFrom};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use parking_lot::{Mutex as FastMutex, RwLock};
use serde::{Deserialize, Serialize};
use symphonia::core::io::MediaSource;

pub const UMP_MEDIA_HEADER: u32 = 20;
pub const UMP_MEDIA: u32 = 21;
pub const UMP_MEDIA_END: u32 = 22;
pub const UMP_NEXT_REQUEST_POLICY: u32 = 35;
pub const UMP_FORMAT_INITIALIZATION_METADATA: u32 = 42;
pub const UMP_SABR_REDIRECT: u32 = 43;
pub const UMP_SABR_ERROR: u32 = 44;
pub const UMP_RELOAD_PLAYER_RESPONSE: u32 = 46;
pub const UMP_SABR_CONTEXT_UPDATE: u32 = 57;
pub const UMP_STREAM_PROTECTION_STATUS: u32 = 58;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UmpPart {
    pub part_type: u32,
    pub data: Vec<u8>,
}

/// Decode a UMP variable-length integer at `offset`, returning `(value, next_offset)`.
pub fn read_ump_varint(buf: &[u8], offset: usize) -> Result<(u32, usize), String> {
    let first = *buf
        .get(offset)
        .ok_or_else(|| "Unexpected EOF reading UMP varint".to_string())?;
    let leading_ones = first.leading_ones() as usize;
    let total_bytes = (leading_ones + 1).min(5);
    if offset + total_bytes > buf.len() {
        return Err("Truncated UMP varint".to_string());
    }
    let val = match total_bytes {
        1 => first as u32,
        2 => (((first & 0x3F) as u32) << 8) | buf[offset + 1] as u32,
        3 => {
            (((first & 0x1F) as u32) << 16)
                | ((buf[offset + 1] as u32) << 8)
                | buf[offset + 2] as u32
        }
        4 => {
            (((first & 0x0F) as u32) << 24)
                | ((buf[offset + 1] as u32) << 16)
                | ((buf[offset + 2] as u32) << 8)
                | buf[offset + 3] as u32
        }
        5 => u32::from_le_bytes([
            buf[offset + 1],
            buf[offset + 2],
            buf[offset + 3],
            buf[offset + 4],
        ]),
        _ => unreachable!(),
    };
    Ok((val, offset + total_bytes))
}

/// Encode a `u32` as a canonical UMP variable-length integer.
pub fn write_ump_varint(val: u32, out: &mut Vec<u8>) {
    if val < 128 {
        out.push(val as u8);
    } else if val < 16_384 {
        out.push(((val >> 8) as u8 & 0x3F) | 0x80);
        out.push((val & 0xFF) as u8);
    } else if val < 2_097_152 {
        out.push(((val >> 16) as u8 & 0x1F) | 0xC0);
        out.push(((val >> 8) & 0xFF) as u8);
        out.push((val & 0xFF) as u8);
    } else if val < 268_435_456 {
        out.push(((val >> 24) as u8 & 0x0F) | 0xE0);
        out.push(((val >> 16) & 0xFF) as u8);
        out.push(((val >> 8) & 0xFF) as u8);
        out.push((val & 0xFF) as u8);
    } else {
        out.push(0xF0);
        out.extend_from_slice(&val.to_le_bytes());
    }
}

/// Parse complete UMP parts from a binary buffer.
pub fn parse_ump_parts(buf: &[u8]) -> Result<Vec<UmpPart>, String> {
    let mut parts = Vec::new();
    let mut cursor = 0usize;
    while cursor < buf.len() {
        let (part_type, after_type) = read_ump_varint(buf, cursor)?;
        let (part_size, after_size) = read_ump_varint(buf, after_type)?;
        let end = after_size.saturating_add(part_size as usize);
        if end > buf.len() {
            return Err(format!(
                "Truncated UMP part type={part_type}: declared {part_size} bytes, only {} remaining",
                buf.len().saturating_sub(after_size)
            ));
        }
        parts.push(UmpPart {
            part_type,
            data: buf[after_size..end].to_vec(),
        });
        cursor = end;
    }
    Ok(parts)
}

pub fn encode_ump_part(part_type: u32, payload: &[u8], out: &mut Vec<u8>) {
    write_ump_varint(part_type, out);
    write_ump_varint(payload.len() as u32, out);
    out.extend_from_slice(payload);
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SabrStreamOptions {
    pub cookie: Option<String>,
    pub po_token: Option<String>,
    pub visitor_data: Option<String>,
    pub preferred_itag: Option<u32>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SabrTelemetry {
    pub video_id: String,
    pub client: String,
    pub format_itag: u32,
    pub mime_type: String,
    pub bitrate: u64,
    pub bytes_downloaded: u64,
    pub content_length: Option<u64>,
    pub stream_duration_ms: u64,
    pub rebuffer_count: u32,
    pub recovery_count: u32,
    pub seek_count: u32,
    pub using_sabr_fallback: bool,
    pub last_error: Option<String>,
}

#[derive(Clone, Debug)]
struct PlayerClientProfile {
    name: &'static str,
    client_name_num: u32,
    client_version: &'static str,
    user_agent: &'static str,
    os_name: &'static str,
    os_version: &'static str,
    device_make: &'static str,
    device_model: &'static str,
    android_sdk_version: Option<u32>,
}

const PLAYER_CLIENTS: &[PlayerClientProfile] = &[
    PlayerClientProfile {
        name: "ANDROID_VR",
        client_name_num: 28,
        client_version: "1.65.10",
        user_agent: "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
        os_name: "Android",
        os_version: "12L",
        device_make: "Oculus",
        device_model: "Quest 3",
        android_sdk_version: Some(32),
    },
    PlayerClientProfile {
        name: "IOS",
        client_name_num: 5,
        client_version: "20.10.4",
        user_agent: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
        os_name: "iPhone",
        os_version: "18.3.2.22D82",
        device_make: "Apple",
        device_model: "iPhone16,2",
        android_sdk_version: None,
    },
    PlayerClientProfile {
        name: "VISIONOS",
        client_name_num: 101,
        client_version: "0.1",
        user_agent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
        os_name: "visionOS",
        os_version: "1.3.21O771",
        device_make: "Apple",
        device_model: "RealityDevice14,1",
        android_sdk_version: None,
    },
    PlayerClientProfile {
        name: "ANDROID_VR",
        client_name_num: 28,
        client_version: "1.61.48",
        user_agent: "com.google.android.apps.youtube.vr.oculus/1.61.48 (Linux; U; Android 12; en_US; Oculus Quest 3; Build/SQ3A.220605.009.A1; Cronet/132.0.6808.3)",
        os_name: "Android",
        os_version: "12",
        device_make: "Oculus",
        device_model: "Quest 3",
        android_sdk_version: Some(32),
    },
];

#[derive(Clone, Debug)]
pub struct CandidateAudioFormat {
    pub itag: u32,
    pub mime_type: String,
    pub bitrate: u64,
    pub content_length: Option<u64>,
    pub url: Option<String>,
    pub audio_channels: u32,
    pub approx_duration_ms: u64,
}

#[derive(Clone, Debug)]
pub struct ResolvedYouTubeStream {
    pub video_id: String,
    pub client: String,
    pub user_agent: String,
    pub format: CandidateAudioFormat,
    pub server_abr_url: Option<String>,
    pub ustreamer_config: Option<String>,
    pub duration_ms: u64,
    pub cookie: Option<String>,
}

/// Select the highest quality audio-only format (prefer Opus `251/250/249` or high-bitrate AAC/M4A `141/140`).
pub fn select_best_audio_format(
    formats: &[CandidateAudioFormat],
    preferred_itag: Option<u32>,
) -> Option<CandidateAudioFormat> {
    if let Some(pref) = preferred_itag {
        if let Some(hit) = formats.iter().find(|f| f.itag == pref) {
            return Some(hit.clone());
        }
    }
    formats
        .iter()
        .filter(|f| f.mime_type.to_ascii_lowercase().starts_with("audio/"))
        .max_by_key(|f| {
            let mime = f.mime_type.to_ascii_lowercase();
            let direct_bonus = if f.url.is_some() { 1_000_000_000u64 } else { 0 };
            let codec_bonus = if mime.contains("opus") {
                200_000_000
            } else if mime.contains("mp4a") {
                100_000_000
            } else {
                0
            };
            direct_bonus + codec_bonus + f.bitrate
        })
        .cloned()
}

fn build_http_agent(timeout_secs: u64) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(timeout_secs)))
        .build();
    config.into()
}

fn build_range_agent(timeout_secs: u64) -> ureq::Agent {
    let config = ureq::Agent::config_builder()
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(timeout_secs)))
        .build();
    config.into()
}

fn is_googlevideo_host(url: &str) -> bool {
    let without_scheme = url
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(url);
    let host_port = without_scheme.split(['/', '?', '#']).next().unwrap_or("");
    let host = host_port.split(':').next().unwrap_or("").to_ascii_lowercase();
    host == "googlevideo.com" || host.ends_with(".googlevideo.com")
}

fn parse_content_range_total(header_val: &str) -> Option<u64> {
    let total_str = header_val.trim().rsplit('/').next()?.trim();
    if total_str == "*" {
        return None;
    }
    total_str.parse::<u64>().ok()
}

/// Query YouTube InnerTube `/youtubei/v1/player` rotating client profiles with cookie & PO token support.
pub fn resolve_youtube_stream(
    video_id: &str,
    opts: &SabrStreamOptions,
) -> Result<ResolvedYouTubeStream, String> {
    let agent = build_http_agent(12);
    let mut visitor_data = opts.visitor_data.clone();
    if visitor_data.is_none() {
        visitor_data = fetch_visitor_data_best_effort(&agent);
    }

    let mut last_err = "All InnerTube player clients failed".to_string();
    for pass in 0..2 {
        for profile in PLAYER_CLIENTS {
            let mut client_ctx = serde_json::json!({
                "clientName": profile.name,
                "clientVersion": profile.client_version,
                "hl": "en",
                "gl": "US",
                "osName": profile.os_name,
                "osVersion": profile.os_version,
                "deviceMake": profile.device_make,
                "deviceModel": profile.device_model,
            });
            if let Some(sdk) = profile.android_sdk_version {
                client_ctx["androidSdkVersion"] = serde_json::json!(sdk);
            }
            if let Some(ref vd) = visitor_data {
                client_ctx["visitorData"] = serde_json::json!(vd);
            }

            let mut payload = serde_json::json!({
                "context": {
                    "client": client_ctx,
                    "user": { "lockedSafetyMode": false },
                    "request": { "useSsl": true },
                },
                "videoId": video_id,
                "contentCheckOk": true,
                "racyCheckOk": true,
            });
            if let Some(ref po) = opts.po_token {
                payload["serviceIntegrityDimensions"] = serde_json::json!({ "poToken": po });
            }

            let mut req = agent
                .post("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
                .header("Content-Type", "application/json")
                .header("User-Agent", profile.user_agent)
                .header("X-YouTube-Client-Name", &profile.client_name_num.to_string())
                .header("X-YouTube-Client-Version", profile.client_version)
                .header("Origin", "https://www.youtube.com")
                .header("Referer", "https://www.youtube.com/");

            if let Some(ref vd) = visitor_data {
                req = req.header("X-Goog-Visitor-Id", vd);
            }
            if let Some(ref cookie) = opts.cookie {
                if !cookie.trim().is_empty() {
                    req = req.header("Cookie", cookie);
                }
            }

            match req.send_json(&payload) {
                Ok(mut resp) => {
                    let body = resp
                        .body_mut()
                        .read_to_string()
                        .unwrap_or_default();
                    let Ok(data) = serde_json::from_str::<serde_json::Value>(&body) else {
                        last_err = format!("{} invalid JSON response", profile.name);
                        continue;
                    };
                    let status = data["playabilityStatus"]["status"]
                        .as_str()
                        .unwrap_or("UNKNOWN");
                    if status != "OK" {
                        let reason = data["playabilityStatus"]["reason"]
                            .as_str()
                            .unwrap_or("");
                        last_err = format!("{} playability={}: {}", profile.name, status, reason);
                        continue;
                    }

                    let duration_ms = data["videoDetails"]["lengthSeconds"]
                        .as_str()
                        .and_then(|s| s.parse::<u64>().ok())
                        .unwrap_or(0)
                        * 1000;
                    let server_abr_url = data["streamingData"]["serverAbrStreamingUrl"]
                        .as_str()
                        .map(|s| s.to_string());
                    let ustreamer_config = data["playerConfig"]["mediaCommonConfig"]
                        ["mediaUstreamerRequestConfig"]["videoPlaybackUstreamerConfig"]
                        .as_str()
                        .map(|s| s.to_string());

                    let adaptive = data["streamingData"]["adaptiveFormats"]
                        .as_array()
                        .cloned()
                        .unwrap_or_default();

                    let mut candidates = Vec::new();
                    for item in adaptive {
                        let mime = item["mimeType"].as_str().unwrap_or("").to_string();
                        if !mime.to_ascii_lowercase().starts_with("audio/") {
                            continue;
                        }
                        let itag = item["itag"].as_u64().unwrap_or(0) as u32;
                        let bitrate = item["bitrate"]
                            .as_u64()
                            .or_else(|| item["averageBitrate"].as_u64())
                            .unwrap_or(0);
                        let content_length = item["contentLength"]
                            .as_str()
                            .and_then(|s| s.parse::<u64>().ok());
                        let url = item["url"].as_str().map(|s| s.to_string());
                        let audio_channels = item["audioChannels"].as_u64().unwrap_or(2) as u32;
                        let approx_duration_ms = item["approxDurationMs"]
                            .as_str()
                            .and_then(|s| s.parse::<u64>().ok())
                            .unwrap_or(duration_ms);
                        candidates.push(CandidateAudioFormat {
                            itag,
                            mime_type: mime,
                            bitrate,
                            content_length,
                            url,
                            audio_channels,
                            approx_duration_ms,
                        });
                    }

                    if let Some(best) = select_best_audio_format(&candidates, opts.preferred_itag) {
                        if best.url.is_some() || server_abr_url.is_some() {
                            return Ok(ResolvedYouTubeStream {
                                video_id: video_id.to_string(),
                                client: profile.name.to_string(),
                                user_agent: profile.user_agent.to_string(),
                                duration_ms: duration_ms.max(best.approx_duration_ms),
                                format: best,
                                server_abr_url,
                                ustreamer_config,
                                cookie: opts.cookie.clone(),
                            });
                        }
                    }
                    last_err = format!("{} missing playable audio stream", profile.name);
                }
                Err(err) => {
                    last_err = format!("{} request failed: {err}", profile.name);
                }
            }
        }
        if pass == 0 {
            std::thread::sleep(Duration::from_millis(250));
        }
    }
    Err(last_err)
}

fn fetch_visitor_data_best_effort(agent: &ureq::Agent) -> Option<String> {
    let body = agent
        .get("https://www.youtube.com/sw.js_data")
        .header(
            "User-Agent",
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        )
        .call()
        .ok()?
        .body_mut()
        .read_to_string()
        .ok()?;
    let trimmed = body.strip_prefix(")]}'").unwrap_or(&body).trim();
    let parsed = serde_json::from_str::<serde_json::Value>(trimmed).ok()?;
    fn find_cg(v: &serde_json::Value) -> Option<String> {
        match v {
            serde_json::Value::String(s) if s.starts_with("Cg") && s.len() > 16 => {
                Some(s.clone())
            }
            serde_json::Value::Array(arr) => arr.iter().find_map(find_cg),
            _ => None,
        }
    }
    find_cg(&parsed)
}

/// Infer file extension hint from MIME type or path for Symphonia probing.
pub fn ext_hint_for_mime(mime: &str) -> &'static str {
    let lower = mime.to_ascii_lowercase();
    if lower.contains("webm") || lower.contains("matroska") {
        "webm"
    } else if lower.contains("mp4") || lower.contains("m4a") || lower.contains("mp4a") {
        "m4a"
    } else if lower.contains("aac") {
        "aac"
    } else if lower.contains("flac") {
        "flac"
    } else if lower.contains("ogg") || lower.contains("opus") {
        "ogg"
    } else if lower.contains("mpeg") || lower.contains("mp3") {
        "mp3"
    } else if lower.contains("wav") || lower.contains("wave") {
        "wav"
    } else {
        "webm"
    }
}

pub type RefreshStreamUrlFn = Arc<dyn Fn() -> Result<String, String> + Send + Sync>;

const HTTP_CHUNK_SIZE: u64 = 256 * 1024;
const HTTP_MAX_CACHED_CHUNKS: usize = 32; // 8 MiB rolling cache with pinned header chunk 0
const PROGRESSIVE_SEEK_DRAIN_CAP: usize = 16 * 1024 * 1024;

struct ProgressiveStreamState {
    reader: FastMutex<Box<dyn Read + Send>>,
    buffer: Vec<u8>,
    eof: bool,
}

/// Chunked seekable `MediaSource` backed by HTTP byte-range prefetching (`206 Partial Content`)
/// with automatic `200 OK` / chunked-transfer progressive streaming fallback, redirect & header
/// sanitization, URL refresh on 403/410, and header-pinned LRU chunk caching.
pub struct HttpRangeMediaSource {
    url: String,
    headers: Vec<(String, String)>,
    user_agent: String,
    content_type: Option<String>,
    refresh_cb: Option<RefreshStreamUrlFn>,
    refreshed_once: bool,
    ext_override: Option<&'static str>,
    duration_ms: u64,
    agent: ureq::Agent,
    pos: u64,
    total_len: Option<u64>,
    chunks: BTreeMap<u64, Vec<u8>>,
    chunk_lru: VecDeque<u64>,
    chunk_size: u64,
    progressive: Option<ProgressiveStreamState>,
    telemetry: Arc<RwLock<SabrTelemetry>>,
}

/// Backwards-compatible alias for YouTube & generic HTTP streaming media sources.
pub type SabrHttpMediaSource = HttpRangeMediaSource;

impl HttpRangeMediaSource {
    pub fn from_http(
        url: impl Into<String>,
        headers: Vec<(String, String)>,
        mime_hint: Option<String>,
        duration_ms: u64,
        refresh_cb: Option<RefreshStreamUrlFn>,
    ) -> Self {
        let raw_url = url.into();
        let default_ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36".to_string();
        let user_agent = headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("user-agent"))
            .map(|(_, v)| v.clone())
            .filter(|v| !v.trim().is_empty())
            .unwrap_or(default_ua);
        let ext_override = mime_hint.as_deref().map(ext_hint_for_mime);
        let telemetry = Arc::new(RwLock::new(SabrTelemetry {
            video_id: raw_url.clone(),
            client: "HTTP".to_string(),
            format_itag: 0,
            mime_type: mime_hint.clone().unwrap_or_default(),
            bitrate: 0,
            bytes_downloaded: 0,
            content_length: None,
            stream_duration_ms: duration_ms,
            rebuffer_count: 0,
            recovery_count: 0,
            seek_count: 0,
            using_sabr_fallback: false,
            last_error: None,
        }));

        Self {
            url: raw_url,
            headers,
            user_agent,
            content_type: mime_hint,
            refresh_cb,
            refreshed_once: false,
            ext_override,
            duration_ms,
            agent: build_range_agent(20),
            pos: 0,
            total_len: None,
            chunks: BTreeMap::new(),
            chunk_lru: VecDeque::new(),
            chunk_size: HTTP_CHUNK_SIZE,
            progressive: None,
            telemetry,
        }
    }

    pub fn connect(video_id: &str, opts: &SabrStreamOptions) -> Result<Self, String> {
        let resolved = resolve_youtube_stream(video_id, opts)?;
        let Some(direct_url) = resolved.format.url.as_ref().cloned() else {
            return Err(format!(
                "SABR_REQUIRES_PROXY: YouTube client {} omitted direct URL for {video_id}; route via Electron SABR proxy",
                resolved.client
            ));
        };

        let mut headers = Vec::new();
        headers.push(("User-Agent".to_string(), resolved.user_agent.clone()));
        if let Some(ref cookie) = resolved.cookie {
            if !cookie.trim().is_empty() {
                headers.push(("Cookie".to_string(), cookie.clone()));
            }
        }

        let telemetry = Arc::new(RwLock::new(SabrTelemetry {
            video_id: video_id.to_string(),
            client: resolved.client.clone(),
            format_itag: resolved.format.itag,
            mime_type: resolved.format.mime_type.clone(),
            bitrate: resolved.format.bitrate,
            bytes_downloaded: 0,
            content_length: resolved.format.content_length,
            stream_duration_ms: resolved.duration_ms,
            rebuffer_count: 0,
            recovery_count: 0,
            seek_count: 0,
            using_sabr_fallback: false,
            last_error: None,
        }));

        let vid_owned = video_id.to_string();
        let opts_owned = opts.clone();
        let refresh_cb: RefreshStreamUrlFn = Arc::new(move || {
            let refreshed = resolve_youtube_stream(&vid_owned, &opts_owned)?;
            refreshed.format.url.ok_or_else(|| {
                format!(
                    "SABR_REQUIRES_PROXY: refreshed YouTube stream for {vid_owned} omitted direct URL"
                )
            })
        });

        Ok(Self {
            url: direct_url,
            headers,
            user_agent: resolved.user_agent,
            content_type: Some(resolved.format.mime_type.clone()),
            refresh_cb: Some(refresh_cb),
            refreshed_once: false,
            ext_override: Some(ext_hint_for_mime(&resolved.format.mime_type)),
            duration_ms: resolved.duration_ms,
            agent: build_range_agent(20),
            pos: 0,
            total_len: resolved.format.content_length,
            chunks: BTreeMap::new(),
            chunk_lru: VecDeque::new(),
            chunk_size: HTTP_CHUNK_SIZE,
            progressive: None,
            telemetry,
        })
    }

    pub fn telemetry_handle(&self) -> Arc<RwLock<SabrTelemetry>> {
        self.telemetry.clone()
    }

    pub fn ext_hint(&self) -> &'static str {
        if let Some(ext) = self.ext_override {
            return ext;
        }
        self.content_type
            .as_deref()
            .map(ext_hint_for_mime)
            .unwrap_or("webm")
    }

    pub fn content_type(&self) -> Option<&str> {
        self.content_type.as_deref()
    }

    pub fn duration_ms(&self) -> u64 {
        self.duration_ms
    }

    /// Prefetch container header bytes without mutating stream read position so magic-byte sniffing
    /// and HTTP `Content-Type`/`Content-Range` discovery complete before Symphonia probes.
    pub fn peek_header(&mut self, max_len: usize) -> Vec<u8> {
        let wanted = max_len.clamp(16, 4096);
        let _ = self.ensure_chunk_or_progressive(0);
        if let Some(ref mut prog) = self.progressive {
            let _ = Self::fill_progressive_to(prog, wanted, &self.telemetry);
            let n = prog.buffer.len().min(wanted);
            return prog.buffer[..n].to_vec();
        }
        if let Some(chunk0) = self.chunks.get(&0) {
            let n = chunk0.len().min(wanted);
            return chunk0[..n].to_vec();
        }
        Vec::new()
    }

    fn apply_headers(
        &self,
        mut req: ureq::RequestBuilder<ureq::typestate::WithoutBody>,
        url: &str,
    ) -> ureq::RequestBuilder<ureq::typestate::WithoutBody> {
        let strip_origin_referer = is_googlevideo_host(url);
        let mut has_ua = false;
        for (name, value) in &self.headers {
            let key = name.trim();
            if key.is_empty()
                || key.eq_ignore_ascii_case("range")
                || key.eq_ignore_ascii_case("host")
                || key.eq_ignore_ascii_case("content-length")
                || key.eq_ignore_ascii_case("connection")
            {
                continue;
            }
            if strip_origin_referer
                && (key.eq_ignore_ascii_case("origin") || key.eq_ignore_ascii_case("referer"))
            {
                continue;
            }
            if key.eq_ignore_ascii_case("user-agent") {
                has_ua = true;
            }
            req = req.header(key, value.as_str());
        }
        if !has_ua {
            req = req.header("User-Agent", &self.user_agent);
        }
        req
    }

    fn record_chunk(&mut self, chunk_idx: u64, data: Vec<u8>) {
        if self.chunks.contains_key(&chunk_idx) {
            self.chunks.insert(chunk_idx, data);
            self.touch_lru(chunk_idx);
            return;
        }
        let last_chunk_idx = self
            .total_len
            .filter(|&len| len > 0)
            .map(|len| (len - 1) / self.chunk_size);
        while self.chunks.len() >= HTTP_MAX_CACHED_CHUNKS {
            if let Some(oldest) = self.chunk_lru.pop_front() {
                if oldest == 0 || Some(oldest) == last_chunk_idx || oldest == chunk_idx {
                    self.chunk_lru.push_back(oldest);
                    if self.chunk_lru.len() <= 2 {
                        break;
                    }
                    continue;
                }
                self.chunks.remove(&oldest);
            } else {
                break;
            }
        }
        self.chunks.insert(chunk_idx, data);
        self.touch_lru(chunk_idx);
    }

    fn touch_lru(&mut self, chunk_idx: u64) {
        if let Some(pos) = self.chunk_lru.iter().position(|&k| k == chunk_idx) {
            self.chunk_lru.remove(pos);
        }
        self.chunk_lru.push_back(chunk_idx);
    }

    fn fill_progressive_to(
        prog: &mut ProgressiveStreamState,
        target_end: usize,
        telemetry: &Arc<RwLock<SabrTelemetry>>,
    ) -> Result<(), IoError> {
        let mut tmp = [0u8; 32 * 1024];
        let reader = prog.reader.get_mut();
        while prog.buffer.len() < target_end && !prog.eof {
            match reader.read(&mut tmp) {
                Ok(0) => {
                    prog.eof = true;
                    break;
                }
                Ok(n) => {
                    prog.buffer.extend_from_slice(&tmp[..n]);
                    telemetry.write().bytes_downloaded += n as u64;
                }
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(e) => {
                    telemetry.write().last_error = Some(e.to_string());
                    return Err(e);
                }
            }
        }
        Ok(())
    }

    fn fetch_chunk_or_progressive(&mut self, chunk_idx: u64) -> Result<(), IoError> {
        let start = chunk_idx * self.chunk_size;
        let mut end = start + self.chunk_size - 1;
        if let Some(total) = self.total_len {
            if total == 0 || start >= total {
                return Ok(());
            }
            end = end.min(total - 1);
        }

        let mut backoff_ms = 150u64;
        for attempt in 0..4u32 {
            let url = self.url.clone();
            let range_hdr = format!("bytes={start}-{end}");
            let req = self
                .apply_headers(self.agent.get(&url), &url)
                .header("Range", &range_hdr);

            match req.call() {
                Ok(resp) => {
                    let status = resp.status().as_u16();
                    if let Some(ct) = resp
                        .headers()
                        .get("content-type")
                        .and_then(|v| v.to_str().ok())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                    {
                        self.content_type = Some(ct.clone());
                        if self.ext_override.is_none() {
                            self.ext_override = Some(ext_hint_for_mime(&ct));
                        }
                        self.telemetry.write().mime_type = ct;
                    }

                    if status == 206 {
                        if let Some(cr) = resp
                            .headers()
                            .get("content-range")
                            .and_then(|v| v.to_str().ok())
                        {
                            if let Some(total) = parse_content_range_total(cr) {
                                self.total_len = Some(total);
                                self.telemetry.write().content_length = Some(total);
                            }
                        }
                        let (_, body) = resp.into_parts();
                        match body.into_with_config().limit(16 * 1024 * 1024).read_to_vec() {
                            Ok(bytes) => {
                                self.telemetry.write().bytes_downloaded += bytes.len() as u64;
                                if bytes.len() < self.chunk_size as usize && self.total_len.is_none()
                                {
                                    self.total_len = Some(start + bytes.len() as u64);
                                    self.telemetry.write().content_length = self.total_len;
                                }
                                self.record_chunk(chunk_idx, bytes);
                                return Ok(());
                            }
                            Err(e) => {
                                let mut t = self.telemetry.write();
                                t.rebuffer_count += 1;
                                t.last_error = Some(e.to_string());
                            }
                        }
                    } else if status == 200 {
                        // Server ignored Range (e.g. chunked transfer or dynamic proxy): switch to progressive buffering!
                        if let Some(cl) = resp
                            .headers()
                            .get("content-length")
                            .and_then(|v| v.to_str().ok())
                            .and_then(|s| s.trim().parse::<u64>().ok())
                        {
                            self.total_len = Some(cl);
                            self.telemetry.write().content_length = Some(cl);
                        }
                        let (_, body) = resp.into_parts();
                        let reader = body.into_with_config().limit(u64::MAX).reader();
                        let mut prog = ProgressiveStreamState {
                            reader: FastMutex::new(Box::new(reader)),
                            buffer: Vec::with_capacity(64 * 1024),
                            eof: false,
                        };
                        let initial_target = ((start as usize).saturating_add(64 * 1024))
                            .min(PROGRESSIVE_SEEK_DRAIN_CAP);
                        Self::fill_progressive_to(&mut prog, initial_target, &self.telemetry)?;
                        if prog.eof && self.total_len.is_none() {
                            self.total_len = Some(prog.buffer.len() as u64);
                            self.telemetry.write().content_length = self.total_len;
                        }
                        self.progressive = Some(prog);
                        return Ok(());
                    } else if status == 416 {
                        if let Some(cr) = resp
                            .headers()
                            .get("content-range")
                            .and_then(|v| v.to_str().ok())
                        {
                            if let Some(total) = parse_content_range_total(cr) {
                                self.total_len = Some(total);
                                self.telemetry.write().content_length = Some(total);
                            }
                        }
                        return Ok(());
                    } else if (status == 403 || status == 410) && !self.refreshed_once {
                        if let Some(ref refresh_cb) = self.refresh_cb {
                            if let Ok(new_url) = refresh_cb() {
                                self.url = new_url;
                                self.refreshed_once = true;
                                self.telemetry.write().recovery_count += 1;
                                continue;
                            }
                        }
                        let msg = format!("HTTP {status} from stream server");
                        self.telemetry.write().last_error = Some(msg.clone());
                        return Err(IoError::new(ErrorKind::PermissionDenied, msg));
                    } else if status == 429 || status >= 500 {
                        let mut t = self.telemetry.write();
                        t.rebuffer_count += 1;
                        t.last_error = Some(format!("Transient HTTP {status}"));
                    } else {
                        let msg = format!("HTTP {status} fetching range {range_hdr}");
                        self.telemetry.write().last_error = Some(msg.clone());
                        return Err(IoError::new(ErrorKind::Other, msg));
                    }
                }
                Err(e) => {
                    let mut t = self.telemetry.write();
                    t.rebuffer_count += 1;
                    t.recovery_count += 1;
                    t.last_error = Some(e.to_string());
                }
            }

            if attempt < 3 {
                std::thread::sleep(Duration::from_millis(backoff_ms));
                backoff_ms = (backoff_ms * 2).min(1500);
            }
        }

        Err(IoError::new(
            ErrorKind::Other,
            self.telemetry
                .read()
                .last_error
                .clone()
                .unwrap_or_else(|| "HTTP audio stream fetch failed after retries".to_string()),
        ))
    }

    fn ensure_chunk_or_progressive(&mut self, chunk_idx: u64) -> Result<(), IoError> {
        if self.progressive.is_some() || self.chunks.contains_key(&chunk_idx) {
            return Ok(());
        }
        self.fetch_chunk_or_progressive(chunk_idx)
    }
}

impl Read for HttpRangeMediaSource {
    fn read(&mut self, buf: &mut [u8]) -> Result<usize, IoError> {
        if buf.is_empty() {
            return Ok(0);
        }
        if let Some(total) = self.total_len {
            if self.pos >= total {
                return Ok(0);
            }
        }

        if self.progressive.is_none() && self.chunks.is_empty() {
            self.fetch_chunk_or_progressive(0)?;
        }

        if let Some(mut prog) = self.progressive.take() {
            let target_end = (self.pos as usize).saturating_add(buf.len());
            let fill_res = Self::fill_progressive_to(&mut prog, target_end, &self.telemetry);
            if prog.eof && self.total_len.is_none() {
                self.total_len = Some(prog.buffer.len() as u64);
                self.telemetry.write().content_length = self.total_len;
            }
            let start = self.pos as usize;
            let copied = if start < prog.buffer.len() {
                let avail = prog.buffer.len() - start;
                let n = avail.min(buf.len());
                buf[..n].copy_from_slice(&prog.buffer[start..start + n]);
                self.pos += n as u64;
                n
            } else {
                0
            };
            self.progressive = Some(prog);
            fill_res?;
            return Ok(copied);
        }

        let chunk_idx = self.pos / self.chunk_size;
        let offset_in_chunk = (self.pos % self.chunk_size) as usize;
        self.ensure_chunk_or_progressive(chunk_idx)?;

        if self.progressive.is_some() {
            return self.read(buf);
        }

        self.touch_lru(chunk_idx);
        let Some(chunk) = self.chunks.get(&chunk_idx) else {
            return Ok(0);
        };
        if offset_in_chunk >= chunk.len() {
            return Ok(0);
        }
        let avail = chunk.len() - offset_in_chunk;
        let to_copy = avail.min(buf.len());
        buf[..to_copy].copy_from_slice(&chunk[offset_in_chunk..offset_in_chunk + to_copy]);
        self.pos += to_copy as u64;
        Ok(to_copy)
    }
}

impl Seek for HttpRangeMediaSource {
    fn seek(&mut self, style: SeekFrom) -> Result<u64, IoError> {
        let next = match style {
            SeekFrom::Start(p) => p as i64,
            SeekFrom::Current(d) => self.pos as i64 + d,
            SeekFrom::End(d) => {
                let known_len = self.total_len.or_else(|| {
                    self.progressive
                        .as_ref()
                        .filter(|p| p.eof)
                        .map(|p| p.buffer.len() as u64)
                });
                let len = known_len.ok_or_else(|| {
                    IoError::new(ErrorKind::Unsupported, "SeekFrom::End unknown length")
                })?;
                len as i64 + d
            }
        };
        if next < 0 {
            return Err(IoError::new(ErrorKind::InvalidInput, "Negative seek offset"));
        }
        let target = next as u64;
        if let Some(mut prog) = self.progressive.take() {
            if !prog.eof && (target as usize) > prog.buffer.len() {
                if (target as usize) - prog.buffer.len() <= PROGRESSIVE_SEEK_DRAIN_CAP {
                    let res =
                        Self::fill_progressive_to(&mut prog, target as usize, &self.telemetry);
                    if prog.eof && self.total_len.is_none() {
                        self.total_len = Some(prog.buffer.len() as u64);
                        self.telemetry.write().content_length = self.total_len;
                    }
                    self.progressive = Some(prog);
                    res?;
                } else {
                    self.progressive = Some(prog);
                    return Err(IoError::new(
                        ErrorKind::Unsupported,
                        "Forward seek exceeds non-range progressive buffer limit",
                    ));
                }
            } else {
                self.progressive = Some(prog);
            }
        }
        self.pos = target;
        self.telemetry.write().seek_count += 1;
        Ok(self.pos)
    }
}

impl MediaSource for HttpRangeMediaSource {
    fn is_seekable(&self) -> bool {
        self.total_len.is_some() || self.progressive.as_ref().is_some_and(|p| p.eof)
    }

    fn byte_len(&self) -> Option<u64> {
        self.total_len.or_else(|| {
            self.progressive
                .as_ref()
                .filter(|p| p.eof)
                .map(|p| p.buffer.len() as u64)
        })
    }
}

/// Helper to share stream handles safely cleanly if needed by engine state.
pub type SharedSabrTelemetry = Arc<RwLock<SabrTelemetry>>;
pub type SharedByteCache = Arc<Mutex<BTreeMap<u64, Vec<u8>>>>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ump_varint_and_part_round_trip() {
        for &val in &[0u32, 21, 127, 128, 300, 16_383, 16_384, 2_097_151, 50_000_000] {
            let mut encoded = Vec::new();
            write_ump_varint(val, &mut encoded);
            let (decoded, next) = read_ump_varint(&encoded, 0).expect("varint decode");
            assert_eq!(decoded, val);
            assert_eq!(next, encoded.len());
        }

        let mut frame = Vec::new();
        encode_ump_part(UMP_MEDIA_HEADER, &[1, 2, 3], &mut frame);
        encode_ump_part(UMP_MEDIA, b"audio-bytes", &mut frame);
        encode_ump_part(UMP_MEDIA_END, &[0], &mut frame);

        let parts = parse_ump_parts(&frame).expect("parse UMP parts");
        assert_eq!(parts.len(), 3);
        assert_eq!(parts[0].part_type, UMP_MEDIA_HEADER);
        assert_eq!(parts[1].part_type, UMP_MEDIA);
        assert_eq!(parts[1].data, b"audio-bytes");
        assert_eq!(parts[2].part_type, UMP_MEDIA_END);
    }

    #[test]
    fn best_audio_format_prefers_direct_opus_over_lower_aac() {
        let formats = vec![
            CandidateAudioFormat {
                itag: 140,
                mime_type: "audio/mp4; codecs=\"mp4a.40.2\"".into(),
                bitrate: 129_000,
                content_length: Some(3_000_000),
                url: Some("https://example.com/140".into()),
                audio_channels: 2,
                approx_duration_ms: 180_000,
            },
            CandidateAudioFormat {
                itag: 251,
                mime_type: "audio/webm; codecs=\"opus\"".into(),
                bitrate: 155_000,
                content_length: Some(3_500_000),
                url: Some("https://example.com/251".into()),
                audio_channels: 2,
                approx_duration_ms: 180_000,
            },
        ];
        let best = select_best_audio_format(&formats, None).expect("best format");
        assert_eq!(best.itag, 251);
    }
}
