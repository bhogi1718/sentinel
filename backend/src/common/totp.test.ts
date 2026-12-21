import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, generateTotpSecret, otpauthUrl, totpCode, totpStep, verifyTotp } from "./totp";

// RFC 6238 appendix B: the SHA-1 secret is the ASCII string "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("totp", () => {
  it("matches the RFC 6238 test vectors (last six digits)", () => {
    // The RFC lists 8-digit codes; the six-digit code is their last six digits.
    expect(totpCode(RFC_SECRET, totpStep(59_000))).toBe("287082");
    expect(totpCode(RFC_SECRET, totpStep(1_111_111_109_000))).toBe("081804");
    expect(totpCode(RFC_SECRET, totpStep(1_234_567_890_000))).toBe("005924");
    expect(totpCode(RFC_SECRET, totpStep(2_000_000_000_000))).toBe("279037");
  });

  it("round-trips base32", () => {
    const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    expect(base32Decode(generateTotpSecret())).toHaveLength(20);
  });

  it("accepts the current code and one step of drift either way", () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);

    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), now)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 1), now)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 2), now)).toBeNull();
  });

  it("refuses a code from a step that was already used", () => {
    const now = 1_700_000_000_000;
    const step = totpStep(now);
    const code = totpCode(RFC_SECRET, step);

    expect(verifyTotp(RFC_SECRET, code, now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, now, step - 1)).toBe(step);
  });

  it("refuses anything that is not six digits", () => {
    expect(verifyTotp(RFC_SECRET, "12345", 0)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "abcdef", 0)).toBeNull();
    expect(verifyTotp(RFC_SECRET, "1234567", 0)).toBeNull();
  });

  it("builds a link authenticator apps understand", () => {
    const url = otpauthUrl("lena@example.com", "JBSWY3DPEHPK3PXP");
    expect(url).toBe(
      "otpauth://totp/Sentinel%3Alena%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Sentinel&algorithm=SHA1&digits=6&period=30",
    );
  });
});
