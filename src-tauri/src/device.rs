//! Device verification (APK v3.5.2 system, proven live 2026-12-26).
//!
//! The server now gates every API call (content + Google sign-in)
//! behind a registered device session:
//!
//! 1. `GET /app/auth/challenge` → `{enabled, challenge, serverTime,
//!    expiresAt}` (challenge lives ~120s).
//! 2. `POST /app/auth/register` with a P-256 key's certificate chain
//!    and an ECDSA proof over
//!    `ANISTATION-REGISTER-3\n<challenge>\n<apkCertificate>\n<packageName>\n<versionCode>\n<tampered>`
//!    → `{token, expiresAt, serverTime}` (session lives ~1h).
//!    Proven live: a software key + self-signed cert registers fine
//!    (`hardwareVerified:false`); empty certificates → 400.
//! 3. Every request carries `X-AniStation-Session: <token>`,
//!    `X-AniStation-Time: <epoch seconds + clock offset>`,
//!    `X-AniStation-Request: <uuid>` and `X-AniStation-Proof` =
//!    base64url-no-pad DER ECDSA-SHA256 over
//!    `ANISTATION-REQUEST-1\n<sha256hex(token)>\n<timeSec>\n<requestId>\n<METHOD>\n<path+query>\n<sha256hex(body)>`.
//!    Canonical confirmed live 2026-12-26 (home 200, search with
//!    query 200 only when the query is inside the signed path,
//!    `/oauth/google/start` 200 with authorizationUrl; wrong field
//!    order → 401 "Please update to the official AniStation app or
//!    retry verification.").
//!
//! The session (token + expiry + clock offset) persists in
//! `device-session.json` in the app data dir, beside the device key
//! (`api-installation.json`, `auth.rs`). On expiry or a 401 the
//! client re-registers once and retries the request once.

use crate::auth::DeviceIdentity;
use base64::{
    engine::general_purpose::{STANDARD as B64_STD, URL_SAFE_NO_PAD as B64_URL_NOPAD},
    Engine as _,
};
use p256::ecdsa::{signature::Signer, Signature};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::Path;

/// SHA-256 hex of the v3.5.2 APK signing certificate (extracted from
/// the APK; sent as `apkCertificate` and inside the register proof).
pub const APK_CERTIFICATE: &str =
    "941f912a25b725df484c7798c59be06fb1046f8b322441b77c79a939d12a6548";
pub const PACKAGE_NAME: &str = "com.anistation.android";
pub const VERSION_CODE: i64 = 9;
pub const DEVICE_SESSION_FILE: &str = "device-session.json";

/// A registered device session, persisted across launches.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct DeviceSession {
    pub token: String,
    /// Server epoch seconds when the token expires.
    #[serde(rename = "expiresAt")]
    pub expires_at: i64,
    /// `serverTime - localTime` at registration; added to local
    /// epoch seconds for the `X-AniStation-Time` header.
    #[serde(rename = "clockOffset")]
    pub clock_offset: i64,
    #[serde(rename = "versionCode")]
    pub version_code: i64,
}

impl DeviceSession {
    /// Mirror of the APK's validity check (`nx.j`): same versionCode
    /// and expiry still >60s ahead of server-adjusted now.
    pub fn is_valid(&self, now_sec: i64) -> bool {
        self.version_code == VERSION_CODE
            && !self.token.is_empty()
            && self.expires_at > now_sec + self.clock_offset + 60
    }

    pub fn load(dir: &Path) -> Option<Self> {
        let text = std::fs::read_to_string(dir.join(DEVICE_SESSION_FILE)).ok()?;
        serde_json::from_str(&text).ok()
    }

    pub fn save(&self, dir: &Path) {
        if let Ok(text) = serde_json::to_string_pretty(self) {
            let _ = std::fs::create_dir_all(dir);
            let _ = std::fs::write(dir.join(DEVICE_SESSION_FILE), text);
        }
    }

    pub fn clear(dir: &Path) {
        let _ = std::fs::remove_file(dir.join(DEVICE_SESSION_FILE));
    }
}

pub fn now_sec() -> i64 {
    chrono::Utc::now().timestamp()
}

fn sha256_hex(data: &[u8]) -> String {
    let digest = Sha256::digest(data);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// Register-proof canonical string (APK `dp.smali`:
/// `"ANISTATION-REGISTER-3\n"` + challenge + …).
pub fn register_canonical(challenge: &str) -> String {
    format!(
        "ANISTATION-REGISTER-3\n{challenge}\n{APK_CERTIFICATE}\n{PACKAGE_NAME}\n{VERSION_CODE}\nfalse"
    )
}

/// Request-proof canonical string (APK `nx.c`): token hash, server
/// time, request id, method, path+query, body hash — newline joined.
pub fn request_canonical(
    token: &str,
    time_sec: i64,
    request_id: &str,
    method: &str,
    path_and_query: &str,
    body: &[u8],
) -> String {
    format!(
        "ANISTATION-REQUEST-1\n{}\n{time_sec}\n{request_id}\n{method}\n{path_and_query}\n{}",
        sha256_hex(token.as_bytes()),
        sha256_hex(body)
    )
}

/// Sign `msg` with the device key; base64url-no-pad DER signature
/// (Android `Base64.encodeToString(sig, 11)` = URL_SAFE | NO_WRAP |
/// NO_PADDING).
pub fn sign_b64url(identity: &DeviceIdentity, msg: &str) -> String {
    let signature: Signature = identity.signing_key().sign(msg.as_bytes());
    B64_URL_NOPAD.encode(signature.to_der().as_bytes())
}

// ---------------------------------------------------------------------------
// Self-signed X.509 certificate (hand-rolled DER, no extra crate)
// ---------------------------------------------------------------------------

fn der_len(out: &mut Vec<u8>, len: usize) {
    if len < 0x80 {
        out.push(len as u8);
    } else if len <= 0xff {
        out.push(0x81);
        out.push(len as u8);
    } else {
        out.push(0x82);
        out.push((len >> 8) as u8);
        out.push(len as u8);
    }
}

fn tlv(tag: u8, content: &[u8]) -> Vec<u8> {
    let mut out = vec![tag];
    der_len(&mut out, content.len());
    out.extend_from_slice(content);
    out
}

fn seq(parts: &[Vec<u8>]) -> Vec<u8> {
    tlv(0x30, &parts.concat())
}

fn oid(bytes: &[u8]) -> Vec<u8> {
    tlv(0x06, bytes)
}

/// ecdsa-with-SHA256 AlgorithmIdentifier (no parameters).
fn sig_alg_id() -> Vec<u8> {
    seq(&[oid(&[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02])])
}

/// Name with a single CN RDN.
fn cn_name(cn: &str) -> Vec<u8> {
    let atv = seq(&[oid(&[0x55, 0x04, 0x03]), tlv(0x0c, cn.as_bytes())]);
    seq(&[tlv(0x31, &atv)])
}

fn utc_time(epoch_sec: i64) -> Vec<u8> {
    let dt = chrono::DateTime::from_timestamp(epoch_sec, 0).unwrap_or_else(chrono::Utc::now);
    tlv(0x17, dt.format("%y%m%d%H%M%SZ").to_string().as_bytes())
}

/// Build a self-signed v3 certificate for the device key. The server
/// accepts software keys (`hardwareVerified:false`); it needs a
/// parseable chain whose leaf carries the proof-signing public key.
pub fn self_signed_cert_der(identity: &DeviceIdentity) -> Vec<u8> {
    let now = now_sec();
    // Serial: 8 bytes from the installation id hash, positive.
    let serial_hash = Sha256::digest(identity.installation_id.as_bytes());
    let mut serial = serial_hash[..8].to_vec();
    serial[0] &= 0x7f;
    if serial.iter().all(|b| *b == 0) {
        serial[7] = 1;
    }
    let spki = seq(&[
        seq(&[
            oid(&[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01]), // ecPublicKey
            oid(&[0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07]), // prime256v1
        ]),
        tlv(
            0x03,
            &[&[0u8][..], &identity.public_key_sec1()[..]].concat(),
        ),
    ]);
    // Extensions: basicConstraints CA:FALSE (critical), keyUsage
    // digitalSignature (critical).
    let basic_constraints = seq(&[
        oid(&[0x55, 0x1d, 0x13]),
        tlv(0x01, &[0xff]),
        tlv(0x04, &seq(&[])),
    ]);
    let key_usage = seq(&[
        oid(&[0x55, 0x1d, 0x0f]),
        tlv(0x01, &[0xff]),
        tlv(0x04, &tlv(0x03, &[0x07, 0x80])),
    ]);
    let extensions = tlv(0xa3, &seq(&[basic_constraints, key_usage]));
    let tbs = seq(&[
        tlv(0xa0, &tlv(0x02, &[2])), // version v3
        tlv(0x02, &serial),
        sig_alg_id(),
        cn_name("anistation-desktop"),
        seq(&[utc_time(now - 86_400), utc_time(now + 10 * 365 * 86_400)]),
        cn_name("anistation-desktop"),
        spki,
        extensions,
    ]);
    let signature: Signature = identity.signing_key().sign(&tbs);
    seq(&[
        tbs,
        sig_alg_id(),
        tlv(0x03, &[&[0u8][..], signature.to_der().as_bytes()].concat()),
    ])
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/// Fetch a challenge and register this device; returns the session.
/// `client` is the shared reqwest client; requests here are unsigned
/// (challenge/register are the bootstrap endpoints).
pub async fn register(
    client: &reqwest::Client,
    api_base: &str,
    user_agent: &str,
    identity: &DeviceIdentity,
) -> Result<DeviceSession, String> {
    let resp = client
        .get(format!("{api_base}/app/auth/challenge"))
        .header("User-Agent", user_agent)
        .send()
        .await
        .map_err(|e| format!("device verification challenge failed: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "device verification challenge refused (HTTP {status})"
        ));
    }
    let body: Value = serde_json::from_str(&text)
        .map_err(|_| "device verification challenge was not JSON".to_string())?;
    let data = body.get("data").cloned().unwrap_or(Value::Null);
    if data.get("enabled").and_then(|v| v.as_bool()) == Some(false) {
        return Err("device verification is disabled on the server".to_string());
    }
    let challenge = data
        .get("challenge")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "device verification challenge missing".to_string())?
        .to_string();

    let cert_b64 = B64_STD.encode(self_signed_cert_der(identity));
    let proof = sign_b64url(identity, &register_canonical(&challenge));
    let payload = json!({
        "challenge": challenge,
        "certificates": [cert_b64],
        "proof": proof,
        "apkCertificate": APK_CERTIFICATE,
        "packageName": PACKAGE_NAME,
        "versionCode": VERSION_CODE,
        "tampered": false,
    });
    let resp = client
        .post(format!("{api_base}/app/auth/register"))
        .header("User-Agent", user_agent)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("device registration failed: {e}"))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let msg = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| {
                v.get("message")
                    .and_then(|m| m.as_str())
                    .map(|m| m.to_string())
            })
            .unwrap_or_else(|| format!("HTTP {status}"));
        return Err(format!("device registration refused: {msg}"));
    }
    let body: Value = serde_json::from_str(&text)
        .map_err(|_| "device registration answer was not JSON".to_string())?;
    let data = body.get("data").cloned().unwrap_or(Value::Null);
    let token = data
        .get("token")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "device registration returned no token".to_string())?
        .to_string();
    let server_time = data
        .get("serverTime")
        .and_then(|v| v.as_i64())
        .unwrap_or_else(now_sec);
    let expires_at = data
        .get("expiresAt")
        .and_then(|v| v.as_i64())
        .unwrap_or(server_time + 3600);
    Ok(DeviceSession {
        token,
        expires_at,
        clock_offset: server_time - now_sec(),
        version_code: VERSION_CODE,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use p256::ecdsa::signature::Verifier;

    #[test]
    fn register_canonical_format() {
        let c = register_canonical("CHALLENGE43");
        let lines: Vec<&str> = c.split('\n').collect();
        assert_eq!(
            lines,
            vec![
                "ANISTATION-REGISTER-3",
                "CHALLENGE43",
                APK_CERTIFICATE,
                "com.anistation.android",
                "9",
                "false"
            ]
        );
    }

    #[test]
    fn request_canonical_format_and_proof_verifies() {
        let identity = DeviceIdentity::generate_for_test();
        let token = "session-token-value";
        let canon = request_canonical(
            token,
            1_798_279_418,
            "123e4567-e89b-12d3-a456-426614174000",
            "GET",
            "/v2/anime/search?query=naruto&page=1",
            b"",
        );
        let lines: Vec<&str> = canon.split('\n').collect();
        assert_eq!(lines.len(), 7);
        assert_eq!(lines[0], "ANISTATION-REQUEST-1");
        assert_eq!(lines[1], sha256_hex(token.as_bytes()));
        assert_eq!(lines[2], "1798279418");
        assert_eq!(lines[4], "GET");
        assert_eq!(lines[5], "/v2/anime/search?query=naruto&page=1");
        // sha256 of empty body, the well-known constant.
        assert_eq!(
            lines[6],
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        // Proof is base64url-no-pad DER and verifies under the key.
        let proof = sign_b64url(&identity, &canon);
        assert!(!proof.contains('=') && !proof.contains('+') && !proof.contains('/'));
        let der = B64_URL_NOPAD.decode(&proof).expect("proof decodes");
        let sig = Signature::from_der(&der).expect("proof is DER");
        assert!(identity
            .verifying_key()
            .verify(canon.as_bytes(), &sig)
            .is_ok());
    }

    #[test]
    fn self_signed_cert_is_well_formed_der() {
        let identity = DeviceIdentity::generate_for_test();
        let cert = self_signed_cert_der(&identity);
        // Outer SEQUENCE wrapping exactly the whole buffer.
        assert_eq!(cert[0], 0x30);
        let (len, header) = if cert[1] & 0x80 == 0 {
            (cert[1] as usize, 2)
        } else if cert[1] == 0x81 {
            (cert[2] as usize, 3)
        } else {
            assert_eq!(cert[1], 0x82);
            (((cert[2] as usize) << 8) | cert[3] as usize, 4)
        };
        assert_eq!(header + len, cert.len());
        // Contains the uncompressed public point and the CN.
        let point = identity.public_key_sec1();
        assert_eq!(point.len(), 65);
        assert!(cert.windows(65).any(|w| w == point.as_slice()));
        assert!(cert
            .windows(b"anistation-desktop".len())
            .any(|w| w == b"anistation-desktop"));
    }

    #[test]
    fn session_validity_window() {
        let s = DeviceSession {
            token: "t".into(),
            expires_at: 10_000,
            clock_offset: 5,
            version_code: VERSION_CODE,
        };
        assert!(s.is_valid(9_000));
        assert!(!s.is_valid(9_940)); // inside the 60s margin
        let old = DeviceSession {
            version_code: 8,
            ..s.clone()
        };
        assert!(!old.is_valid(9_000));
    }

    #[test]
    fn session_file_roundtrip() {
        let dir = std::env::temp_dir().join("anistation-device-session-test");
        let _ = std::fs::remove_dir_all(&dir);
        let s = DeviceSession {
            token: "tok".into(),
            expires_at: 123,
            clock_offset: -2,
            version_code: VERSION_CODE,
        };
        s.save(&dir);
        let loaded = DeviceSession::load(&dir).expect("loads");
        assert_eq!(loaded.token, "tok");
        assert_eq!(loaded.clock_offset, -2);
        DeviceSession::clear(&dir);
        assert!(DeviceSession::load(&dir).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
