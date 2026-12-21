import crypto from "crypto";
import { env } from "../config/env";

/// Encrypts secrets the server must read back later (the Telegram bot token,
/// two-factor secrets), so a copy of the database alone does not give them up.
///
/// AES-256-GCM, with a key derived from ENCRYPTION_KEY when it is set and
/// from JWT_REFRESH_SECRET otherwise. The derived key is always kept as a
/// fallback for reading, so setting ENCRYPTION_KEY later does not strand what
/// was already stored.
const PREFIX = "enc:v1:";
const IV_BYTES = 12;
const TAG_BYTES = 16;

function deriveKey(secret: string, purpose: string): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", secret, "", purpose, 32));
}

function keys(): Buffer[] {
  const list: Buffer[] = [];
  if (env.ENCRYPTION_KEY) list.push(deriveKey(env.ENCRYPTION_KEY, "sentinel-secret-box-v1"));
  list.push(deriveKey(env.JWT_REFRESH_SECRET, "sentinel-secret-box-v1-fallback"));
  return list;
}

export const secretBox = {
  isEncrypted(stored: string): boolean {
    return stored.startsWith(PREFIX);
  },

  encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv("aes-256-gcm", keys()[0], iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
  },

  /// Values stored before encryption existed have no prefix and come back as
  /// they are.
  decrypt(stored: string): string {
    if (!stored.startsWith(PREFIX)) return stored;

    const raw = Buffer.from(stored.slice(PREFIX.length), "base64url");
    const iv = raw.subarray(0, IV_BYTES);
    const tag = raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
    const data = raw.subarray(IV_BYTES + TAG_BYTES);

    for (const key of keys()) {
      try {
        const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
      } catch {
        // Wrong key; try the next one.
      }
    }
    throw new Error("A stored secret could not be decrypted: the encryption key has changed");
  },
};
