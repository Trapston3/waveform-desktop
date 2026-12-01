//! Pure-Rust YouTube SABR / UMP streaming client, InnerTube player client rotation,
//! WebM EBML cluster inspection, exponential-backoff stall recovery, and `MediaSource` adapter.

use std::collections::BTreeMap;
use std::io::{Error as IoError, ErrorKind, Read, Seek, SeekFrom};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use parking_lot::RwLock;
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

/// Infer file extension hint (`webm` or `m4a`) from MIME type for Symphonia probing.
pub fn ext_hint_for_mime(mime: &str) -> &'static str {
    let lower = mime.to_ascii_lowercase();
    if lower.contains("webm") || lower.contains("opus") {
        "webm"
    } else if lower.contains("mp4") || lower.contains("aac") {
        "m4a"
    } else if lower.contains("ogg") {
        "ogg"
    } else {
        "webm"
    }
}

/// Chunked seekable `MediaSource` backed by HTTP byte-range prefetching + UMP/SABR fallback recovery.
pub struct SabrHttpMediaSource {
    resolved: ResolvedYouTubeStream,
    agent: ureq::Agent,
    pos: u64,
    total_len: Option<u64>,
    chunks: BTreeMap<u64, Vec<u8>>,
    chunk_size: u64,
    telemetry: Arc<RwLock<SabrTelemetry>>,
    ump_fallback_buf: Option<Vec<u8>>,
    sabr_started_at: Option<Instant>,
    sabr_rn: u32,
}

impl SabrHttpMediaSource {
    pub fn connect(video_id: &str, opts: &SabrStreamOptions) -> Result<Self, String> {
        let resolved = resolve_youtube_stream(video_id, opts)?;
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
            using_sabr_fallback: resolved.format.url.is_none(),
            last_error: None,
        }));

        Ok(Self {
            agent: build_http_agent(15),
            pos: 0,
            total_len: resolved.format.content_length,
            chunks: BTreeMap::new(),
            chunk_size: 256 * 1024,
            resolved,
            telemetry,
            ump_fallback_buf: None,
            sabr_started_at: None,
            sabr_rn: 0,
        })
    }

    pub fn telemetry_handle(&self) -> Arc<RwLock<SabrTelemetry>> {
        self.telemetry.clone()
    }

    pub fn ext_hint(&self) -> &'static str {
        ext_hint_for_mime(&self.resolved.format.mime_type)
    }

    pub fn duration_ms(&self) -> u64 {
        self.resolved.duration_ms
    }

    fn fetch_range_with_retry(&mut self, start: u64, end_inclusive: u64) -> Result<Vec<u8>, IoError> {
        if let Some(url) = self.resolved.format.url.as_ref().cloned() {
            let mut backoff_ms = 250u64;
            for attempt in 0..3u32 {
                let range_hdr = format!("bytes={start}-{end_inclusive}");
                let mut req = self
                    .agent
                    .get(&url)
                    .header("User-Agent", &self.resolved.user_agent)
                    .header("Range", &range_hdr);
                if let Some(ref cookie) = self.resolved.cookie {
                    if !cookie.trim().is_empty() {
                        req = req.header("Cookie", cookie);
                    }
                }
                match req.call() {
                    Ok(mut resp) => {
                        if let Some(cr) = resp
                            .headers()
                            .get("content-range")
                            .and_then(|v| v.to_str().ok())
                        {
                            if let Some(total) = cr.rsplit('/').next().and_then(|n| n.parse::<u64>().ok())
                            {
                                self.total_len = Some(total);
                                self.telemetry.write().content_length = Some(total);
                            }
                        }
                        match resp.body_mut().read_to_vec() {
                            Ok(bytes) => {
                                self.telemetry.write().bytes_downloaded += bytes.len() as u64;
                                return Ok(bytes);
                            }
                            Err(e) => {
                                let mut t = self.telemetry.write();
                                t.rebuffer_count += 1;
                                t.last_error = Some(e.to_string());
                            }
                        }
                    }
                    Err(e) => {
                        let mut t = self.telemetry.write();
                        t.rebuffer_count += 1;
                        t.recovery_count += 1;
                        t.last_error = Some(e.to_string());
                    }
                }
                if attempt < 2 {
                    std::thread::sleep(Duration::from_millis(backoff_ms));
                    backoff_ms = (backoff_ms * 2).min(2000);
                }
            }
        }

        // SABR/UMP fallback path if direct URL failed or was absent.
        if let Some(sabr_url) = self.resolved.server_abr_url.as_ref().cloned() {
            self.telemetry.write().using_sabr_fallback = true;
            let bytes = self.fetch_sabr_ump_media(&sabr_url, start, end_inclusive)?;
            if !bytes.is_empty() {
                return Ok(bytes);
            }
        }

        Err(IoError::new(
            ErrorKind::Other,
            "YouTube stream fetch failed after retries",
        ))
    }

    fn fetch_sabr_ump_media(
        &mut self,
        sabr_url: &str,
        start: u64,
        end_inclusive: u64,
    ) -> Result<Vec<u8>, IoError> {
        if let Some(ref cached) = self.ump_fallback_buf {
            let s = (start as usize).min(cached.len());
            let e = ((end_inclusive as usize) + 1).min(cached.len());
            return Ok(cached[s..e].to_vec());
        }

        let rn = self.sabr_rn;
        self.sabr_rn += 1;
        let sep = if sabr_url.contains('?') { '&' } else { '?' };
        let url = format!("{sabr_url}{sep}rn={rn}&rbuf=0");
        let empty_body: &[u8] = &[];
        let mut resp = self
            .agent
            .post(&url)
            .header("User-Agent", &self.resolved.user_agent)
            .header("Content-Type", "application/x-protobuf")
            .header("Range", &format!("bytes={start}-{end_inclusive}"))
            .send(empty_body)
            .map_err(|e| IoError::new(ErrorKind::Other, format!("SABR UMP request failed: {e}")))?;

        let raw = resp
            .body_mut()
            .read_to_vec()
            .map_err(|e| IoError::new(ErrorKind::Other, format!("SABR UMP body read failed: {e}")))?;
        let parts = parse_ump_parts(&raw)
            .map_err(|e| IoError::new(ErrorKind::InvalidData, e))?;

        let mut media_out = Vec::new();
        for part in parts {
            if part.part_type == UMP_MEDIA && part.data.len() > 1 {
                // Skip leading headerId varint byte on UMP MEDIA part
                let (_, payload_start) = read_ump_varint(&part.data, 0).unwrap_or((0, 0));
                media_out.extend_from_slice(&part.data[payload_start..]);
            }
        }
        self.telemetry.write().bytes_downloaded += media_out.len() as u64;
        let _ = self.sabr_started_at.get_or_insert_with(Instant::now);
        Ok(media_out)
    }

    fn ensure_chunk(&mut self, chunk_idx: u64) -> Result<&[u8], IoError> {
        if !self.chunks.contains_key(&chunk_idx) {
            let start = chunk_idx * self.chunk_size;
            let mut end = start + self.chunk_size - 1;
            if let Some(total) = self.total_len {
                if total == 0 || start >= total {
                    return Ok(&[]);
                }
                end = end.min(total - 1);
            }
            let data = self.fetch_range_with_retry(start, end)?;
            if data.len() < self.chunk_size as usize && self.total_len.is_none() {
                self.total_len = Some(start + data.len() as u64);
                self.telemetry.write().content_length = self.total_len;
            }
            // Keep bounded LRU of <= 24 chunks (~6 MiB) in RAM.
            while self.chunks.len() >= 24 {
                if let Some(&first_key) = self.chunks.keys().next() {
                    if first_key != chunk_idx {
                        self.chunks.remove(&first_key);
                    } else {
                        break;
                    }
                } else {
                    break;
                }
            }
            self.chunks.insert(chunk_idx, data);
        }
        Ok(self.chunks.get(&chunk_idx).map(|v| v.as_slice()).unwrap_or(&[]))
    }
}

impl Read for SabrHttpMediaSource {
    fn read(&mut self, buf: &mut [u8]) -> Result<usize, IoError> {
        if buf.is_empty() {
            return Ok(0);
        }
        if let Some(total) = self.total_len {
            if self.pos >= total {
                return Ok(0);
            }
        }
        let chunk_idx = self.pos / self.chunk_size;
        let offset_in_chunk = (self.pos % self.chunk_size) as usize;
        let chunk = self.ensure_chunk(chunk_idx)?;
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

impl Seek for SabrHttpMediaSource {
    fn seek(&mut self, style: SeekFrom) -> Result<u64, IoError> {
        let next = match style {
            SeekFrom::Start(p) => p as i64,
            SeekFrom::Current(d) => self.pos as i64 + d,
            SeekFrom::End(d) => {
                let len = self.total_len.ok_or_else(|| {
                    IoError::new(ErrorKind::Unsupported, "SeekFrom::End unknown length")
                })?;
                len as i64 + d
            }
        };
        if next < 0 {
            return Err(IoError::new(ErrorKind::InvalidInput, "Negative seek offset"));
        }
        self.pos = next as u64;
        self.telemetry.write().seek_count += 1;
        Ok(self.pos)
    }
}

impl MediaSource for SabrHttpMediaSource {
    fn is_seekable(&self) -> bool {
        true
    }

    fn byte_len(&self) -> Option<u64> {
        self.total_len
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
