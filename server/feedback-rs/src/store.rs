use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex as SyncMutex;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tokio::fs;
use tokio::io::AsyncWriteExt;
use tokio::sync::Mutex;

use crate::limits::{now_ms, Limiter};
use crate::support::uuid_v4;
use crate::validate::{Feedback, BODY_BYTES};

/// Records live seven days; only this service's own UUID files are touched.
pub const TTL_MS: i64 = 7 * 24 * 60 * 60 * 1000;

/// Mirrors recordName in relay/feedback-server.mjs: only this service's own
/// UUID records are ever pruned, never arbitrary neighbours.
pub fn is_record_name(name: &str) -> bool {
    name.strip_suffix(".json").is_some_and(is_uuid_v4)
}

pub fn is_uuid_v4(value: &str) -> bool {
    let body = value.as_bytes();
    if body.len() != 36 {
        return false;
    }
    for (index, byte) in body.iter().enumerate() {
        if matches!(index, 8 | 13 | 18 | 23) {
            if *byte != b'-' {
                return false;
            }
            continue;
        }
        if !matches!(byte, b'0'..=b'9' | b'a'..=b'f') {
            return false;
        }
    }
    body[14] == b'4' && matches!(body[19], b'8' | b'9' | b'a' | b'b')
}

fn is_staging_name(name: &str) -> bool {
    name.strip_prefix('.')
        .and_then(|file| file.strip_suffix(".tmp"))
        .is_some_and(is_record_name)
}

#[derive(Debug)]
pub enum StoreError {
    Full,
    Io(io::Error),
    InvalidKey,
    Conflict,
    RateLimited,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupStatus {
    pub last_cleanup_at: Option<String>,
    pub cleanup_errors: u64,
    pub oldest_expired_age_sec: i64,
}

#[derive(Default)]
struct Inventory {
    rows: Vec<(String, u64)>,
    bytes: u64,
    uncertain: bool,
}

pub struct Store {
    root: PathBuf,
    max_count: usize,
    max_bytes: u64,
    lock: Mutex<()>,
    cleanup: SyncMutex<CleanupStatus>,
}

impl Store {
    pub async fn create(directory: &Path, max_count: usize, max_bytes: u64) -> io::Result<Self> {
        if fs::metadata(directory).await.is_err() {
            fs::create_dir_all(directory).await?;
        }
        let meta = fs::symlink_metadata(directory).await?;
        if !meta.is_dir() || meta.file_type().is_symlink() {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Invalid feedback directory"));
        }
        let root = fs::canonicalize(directory).await?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700)).await?;
        }
        let store = Self {
            root, max_count, max_bytes, lock: Mutex::new(()),
            cleanup: SyncMutex::new(CleanupStatus::default()),
        };
        store.inventory(now_ms(), true, false).await?;
        Ok(store)
    }

    async fn scan(&self, now_ms: i64, startup: bool, errors: &mut u64, oldest: &mut i64) -> io::Result<Inventory> {
        let mut entries = fs::read_dir(&self.root).await?;
        let mut result = Inventory::default();
        while let Some(entry) = entries.next_entry().await? {
            let name = entry.file_name().to_string_lossy().to_string();
            let staged = is_staging_name(&name);
            if !staged && !is_record_name(&name) {
                continue;
            }
            let meta = match fs::symlink_metadata(entry.path()).await {
                Ok(meta) => meta,
                Err(error) => {
                    if error.kind() != io::ErrorKind::NotFound {
                        *errors += 1;
                        result.uncertain = true;
                    }
                    continue;
                }
            };
            if !meta.is_file() || meta.file_type().is_symlink() {
                if !staged {
                    *errors += 1;
                }
                continue;
            }
            let age = match modified_ms(&meta) {
                Ok(modified) => now_ms.saturating_sub(modified),
                Err(_) => {
                    *errors += 1;
                    result.uncertain = true;
                    continue;
                }
            };
            if age > TTL_MS || staged && startup {
                match fs::remove_file(entry.path()).await {
                    Ok(()) => continue,
                    Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
                    Err(_) => {
                        *errors += 1;
                        if age > TTL_MS { *oldest = (*oldest).max(age / 1000); }
                    }
                }
            }
            result.bytes = result.bytes.saturating_add(meta.len());
            if !staged {
                result.rows.push((name, meta.len()));
            }
        }
        Ok(result)
    }

    async fn inventory(&self, now_ms: i64, startup: bool, report: bool) -> io::Result<Inventory> {
        let (mut errors, mut oldest) = (0, 0);
        let result = self.scan(now_ms, startup, &mut errors, &mut oldest).await;
        let mut status = self.cleanup.lock().expect("cleanup lock");
        status.cleanup_errors = status.cleanup_errors.saturating_add(errors + if result.is_err() { 1 } else { 0 });
        if result.is_ok() { status.oldest_expired_age_sec = oldest; }
        if report { status.last_cleanup_at = Some(iso8601(now_ms)); }
        result
    }

    pub fn cleanup_status(&self) -> CleanupStatus {
        self.cleanup.lock().expect("cleanup lock").clone()
    }

    pub async fn prune(&self, now_ms: i64) -> io::Result<()> {
        let _guard = self.lock.lock().await;
        self.inventory(now_ms, false, true).await.map(|_| ())
    }

    pub async fn has_receipt(&self, key: &str, now_ms: i64) -> bool {
        if !is_uuid_v4(key) { return false; }
        let Ok(meta) = fs::symlink_metadata(self.root.join(format!("{key}.json"))).await else { return false; };
        meta.is_file() && modified_ms(&meta).is_ok_and(|mtime| now_ms.saturating_sub(mtime) <= TTL_MS)
    }

    #[cfg(test)]
    async fn save(&self, feedback: &Feedback, now_ms: i64) -> Result<String, StoreError> {
        self.save_with_key(feedback, None, None, now_ms).await
    }

    pub async fn save_with_key(&self, feedback: &Feedback, key: Option<&str>, admission: Option<(&Limiter, &str)>, now_ms: i64) -> Result<String, StoreError> {
        let _guard = self.lock.lock().await;
        if key.is_some_and(|key| !is_uuid_v4(key)) { return Err(StoreError::InvalidKey); }
        let live = self.inventory(now_ms, false, false).await.map_err(StoreError::Io)?;
        let id = key.map(str::to_owned).unwrap_or_else(uuid_v4);
        let final_name = format!("{id}.json");
        let final_path = self.root.join(&final_name);
        let exists = live.rows.iter().any(|(name, _)| name == &final_name);
        let content_hash = if key.is_some() {
            let payload = serde_json::to_vec(feedback).map_err(|error| StoreError::Io(io::Error::other(error)))?;
            Some(format!("{:x}", Sha256::digest(&payload)))
        } else { None };
        if key.is_some() && exists {
            let meta = fs::symlink_metadata(&final_path).await.map_err(StoreError::Io)?;
            let mtime = modified_ms(&meta).map_err(StoreError::Io)?;
            if !meta.is_file() || meta.len() > (BODY_BYTES + 1024) as u64 || now_ms.saturating_sub(mtime) > TTL_MS {
                return Err(StoreError::Io(io::ErrorKind::InvalidData.into()));
            }
            let raw = fs::read(&final_path).await.map_err(StoreError::Io)?;
            let prior: serde_json::Value = serde_json::from_slice(&raw).map_err(|error| StoreError::Io(io::Error::other(error)))?;
            if prior["id"].as_str() != Some(id.as_str()) || prior["contentHash"].as_str() != content_hash.as_deref() {
                if let Some((limiter, address)) = admission {
                    if !limiter.admit(address, now_ms).await { return Err(StoreError::RateLimited); }
                }
                return Err(StoreError::Conflict);
            }
            return Ok(id);
        }
        if let Some((limiter, address)) = admission {
            if !limiter.admit(address, now_ms).await { return Err(StoreError::RateLimited); }
        }

        let mut record = serde_json::json!({
            "id": id,
            "receivedAt": iso8601(now_ms),
            "version": feedback.version,
            "appVersion": feedback.app_version,
            "text": feedback.text,
            "images": feedback.images,
        });
        if let Some(hash) = content_hash { record["contentHash"] = serde_json::Value::String(hash); }
        let body = serde_json::to_vec(&record).map_err(|error| StoreError::Io(io::Error::other(error)))?;

        if live.uncertain || exists || live.rows.len() >= self.max_count || live.bytes.saturating_add(body.len() as u64) > self.max_bytes {
            return Err(StoreError::Full);
        }
        match fs::symlink_metadata(&final_path).await {
            Err(error) if error.kind() == io::ErrorKind::NotFound => {},
            Err(error) => return Err(StoreError::Io(error)),
            Ok(_) => return Err(StoreError::Io(io::ErrorKind::AlreadyExists.into())),
        }

        let temp_path = self.root.join(format!(".{final_name}.tmp"));
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        options.mode(0o600);
        let mut file = options.open(&temp_path).await.map_err(StoreError::Io)?;
        let commit: io::Result<()> = async {
            file.write_all(&body).await?;
            file.flush().await?;
            file.sync_all().await?;
            drop(file);
            fs::rename(&temp_path, &final_path).await
        }
        .await;
        if let Err(error) = commit {
            let _ = fs::remove_file(&temp_path).await;
            return Err(StoreError::Io(error));
        }
        #[cfg(unix)]
        if let Ok(directory) = fs::File::open(&self.root).await {
            let _ = directory.sync_all().await;
        }
        Ok(id)
    }
}

fn modified_ms(meta: &std::fs::Metadata) -> io::Result<i64> {
    use std::time::UNIX_EPOCH;
    Ok(match meta.modified()?.duration_since(UNIX_EPOCH) {
        Ok(duration) => duration.as_millis() as i64,
        Err(error) => -(error.duration().as_millis() as i64),
    })
}

/// RFC 3339 with milliseconds, matching new Date(ms).toISOString().
pub fn iso8601(now_ms: i64) -> String {
    let total_seconds = now_ms.div_euclid(1000);
    let millis = now_ms.rem_euclid(1000);
    let days = total_seconds.div_euclid(86_400);
    let seconds_of_day = total_seconds.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    let hour = seconds_of_day / 3600;
    let minute = (seconds_of_day % 3600) / 60;
    let second = seconds_of_day % 60;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m as u32, d as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::validate::FeedbackImage;

    fn feedback() -> Feedback {
        Feedback {
            version: 1,
            app_version: "0.59.26".to_string(),
            text: "画面遮住技能栏".to_string(),
            images: vec![FeedbackImage { kind: "image/png", data: String::new() }],
        }
    }

    fn tempdir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rift-feedback-{}", uuid_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[tokio::test]
    async fn serializes_quota_checks_and_rejects_beyond_the_cap() {
        let dir = tempdir();
        let store = Store::create(&dir, 1, 1 << 20).await.unwrap();
        assert!(store.save(&feedback(), 1_700_000_000_000).await.is_ok());
        assert!(matches!(store.save(&feedback(), 1_700_000_000_001).await, Err(StoreError::Full)));
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn saves_complete_json_and_counts_staging_bytes_until_pruned() {
        let dir = tempdir();
        let mut store = Store::create(&dir, 2, 1 << 20).await.unwrap();
        let now = 1_700_000_000_000;
        let id = store.save(&feedback(), now).await.unwrap();
        let name = format!("{id}.json");
        let names: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        assert_eq!(names, [std::ffi::OsString::from(name.as_str())]);
        let body = fs::read(dir.join(&name)).await.unwrap();
        let record: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(record["id"], id.as_str());
        assert_eq!(record["text"], feedback().text);

        let staged = dir.join(format!(".{name}.tmp"));
        fs::write(&staged, b"incomplete").await.unwrap();
        store.max_bytes = 2 * body.len() as u64;
        let live = store.inventory(now, false, false).await.unwrap();
        assert_eq!(live.bytes, (body.len() + b"incomplete".len()) as u64);
        assert_eq!(live.rows, [(name, body.len() as u64)]);
        assert!(matches!(store.save(&feedback(), now).await, Err(StoreError::Full)));
        let file = std::fs::File::options().write(true).open(&staged).unwrap();
        file.set_modified(std::time::UNIX_EPOCH).unwrap();
        drop(file);
        store.prune(now).await.unwrap();
        assert!(!staged.exists());
        store.save(&feedback(), now).await.unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn startup_reclaims_only_orphan_staging_files() {
        let dir = tempdir();
        let name = format!("{}.json", uuid_v4());
        let staged = dir.join(format!(".{name}.tmp"));
        let committed = dir.join(name);
        let unrelated = dir.join(".user.json.tmp");
        let directory = dir.join(format!(".{}.json.tmp", uuid_v4()));
        fs::write(&staged, b"partial").await.unwrap();
        fs::write(&committed, b"complete").await.unwrap();
        fs::write(&unrelated, b"keep").await.unwrap();
        fs::create_dir(&directory).await.unwrap();

        Store::create(&dir, 1, 1024).await.unwrap();
        assert!(!staged.exists());
        assert_eq!(fs::read(committed).await.unwrap(), b"complete");
        assert_eq!(fs::read(unrelated).await.unwrap(), b"keep");
        assert!(directory.is_dir());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn expires_only_its_own_records() {
        let dir = tempdir();
        std::fs::write(dir.join("player-owned.txt"), b"keep").unwrap();
        let store = Store::create(&dir, 10, 1 << 20).await.unwrap();
        let id = store.save(&feedback(), 1_700_000_000_000).await.unwrap();
        let ancient = std::time::UNIX_EPOCH + std::time::Duration::from_millis((1_700_000_000_000i64 - 8 * 86_400_000) as u64);
        let file = std::fs::File::options().write(true).open(dir.join(format!("{id}.json"))).unwrap();
        file.set_modified(ancient).unwrap();
        drop(file);
        store.prune(1_700_000_000_000).await.unwrap();
        let names: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(names, ["player-owned.txt"]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn same_key_and_payload_keep_one_receipt_across_restart_and_at_capacity() {
        let dir = tempdir();
        let now = now_ms();
        let key = uuid_v4();
        let store = Store::create(&dir, 1, 1 << 20).await.unwrap();
        let limiter = Limiter::new(crate::limits::random_salt());
        let address = "192.0.2.8";
        let valid = feedback();
        let admission = Some((&limiter, address));
        let (first, second) = tokio::join!(
            store.save_with_key(&valid, Some(&key), admission, now),
            store.save_with_key(&valid, Some(&key), admission, now),
        );
        assert_eq!(first.unwrap(), key);
        assert_eq!(second.unwrap(), key);
        for _ in 0..4 {
            assert_eq!(store.save_with_key(&valid, Some(&key), admission, now).await.unwrap(), key);
        }
        assert!(limiter.admit(address, now).await);
        assert!(limiter.admit(address, now).await);
        assert!(!limiter.admit(address, now).await);
        assert!(store.has_receipt(&key, now).await);
        assert_eq!(store.save_with_key(&valid, Some(&key), admission, now).await.unwrap(), key);
        drop(store);

        let store = Store::create(&dir, 1, 1 << 20).await.unwrap();
        assert_eq!(store.save_with_key(&valid, Some(&key), None, now).await.unwrap(), key);
        let mut changed = feedback();
        changed.text.push('!');
        assert!(matches!(store.save_with_key(&changed, Some(&key), None, now).await, Err(StoreError::Conflict)));
        assert!(matches!(store.save_with_key(&valid, Some("../invalid"), None, now).await, Err(StoreError::InvalidKey)));
        assert!(matches!(store.save(&valid, now).await, Err(StoreError::Full)));
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[tokio::test]
    async fn cleanup_keeps_going_when_a_uuid_entry_is_not_a_regular_file() {
        let dir = tempdir();
        let now = now_ms();
        let store = Store::create(&dir, 10, 1 << 20).await.unwrap();
        let id = store.save(&feedback(), now).await.unwrap();
        let path = dir.join(format!("{id}.json"));
        let file = std::fs::File::options().write(true).open(&path).unwrap();
        file.set_modified(std::time::UNIX_EPOCH).unwrap();
        drop(file);
        let bad = dir.join(format!("{}.json", uuid_v4()));
        fs::create_dir(&bad).await.unwrap();
        store.prune(now).await.unwrap();
        assert!(!path.exists());
        assert!(bad.is_dir());
        let status = store.cleanup_status();
        assert_eq!(status.last_cleanup_at, Some(iso8601(now)));
        assert_eq!(status.cleanup_errors, 1);
        assert_eq!(status.oldest_expired_age_sec, 0);
        assert!(store.save(&feedback(), now).await.is_ok());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn record_names_match_only_uuid_json() {
        assert!(is_record_name("d99c020c-949a-49c1-a66e-b8cf1331a251.json"));
        assert!(!is_record_name("d99c020c-949a-19c1-a66e-b8cf1331a251.json"));
        assert!(!is_record_name("d99c020c-949a-49c1-c66e-b8cf1331a251.json"));
        assert!(!is_record_name("player-owned.json"));
    }

    #[test]
    fn timestamps_match_javascript_iso_strings() {
        assert_eq!(iso8601(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso8601(1_700_000_000_000), "2023-11-14T22:13:20.000Z");
    }
}
