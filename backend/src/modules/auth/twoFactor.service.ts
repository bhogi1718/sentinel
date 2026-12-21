import bcrypt from "bcrypt";
import crypto from "crypto";
import jwt, { SignOptions } from "jsonwebtoken";
import { ApiError } from "../../common/ApiError";
import { hashToken } from "../../common/hashToken";
import { secretBox } from "../../common/secretBox";
import { generateTotpSecret, otpauthUrl, verifyTotp } from "../../common/totp";
import { env } from "../../config/env";
import { authRepository } from "./auth.repository";

/// Two-factor sign-in with an authenticator app (see docs/architecture/accounts.md).
/// A correct password alone gets a short-lived challenge; the six-digit code
/// (or a one-time recovery code) turns it into a session.

const CHALLENGE_TTL = "5m";
const RECOVERY_CODE_COUNT = 10;
const RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

interface UserRow {
  id: string;
  email: string;
  passwordHash: string;
  totpSecret: string | null;
  totpEnabledAt: Date | null;
  lastTotpStep: number | null;
}

function newRecoveryCode(): string {
  let code = "";
  for (let i = 0; i < 10; i++) code += RECOVERY_ALPHABET[crypto.randomInt(RECOVERY_ALPHABET.length)];
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

function normalizeRecoveryCode(input: string): string {
  return input.replace(/[\s-]/g, "").toUpperCase();
}

async function loadUser(userId: string): Promise<UserRow> {
  const user = await authRepository.findUserById(userId);
  if (!user) throw ApiError.unauthorized();
  return user;
}

export const twoFactorService = {
  async status(userId: string): Promise<{ enabled: boolean; recoveryCodesLeft: number }> {
    const user = await loadUser(userId);
    const enabled = user.totpEnabledAt !== null;
    return { enabled, recoveryCodesLeft: enabled ? await authRepository.countUnusedRecoveryCodes(userId) : 0 };
  },

  /// Starts (or restarts) setup with a fresh secret. Nothing changes for
  /// sign-in until `enable` confirms a code from it.
  async beginSetup(userId: string): Promise<{ secret: string; otpauthUrl: string }> {
    const user = await loadUser(userId);
    if (user.totpEnabledAt) throw ApiError.conflict("Two-factor sign-in is already on. Turn it off first to set it up again.");

    const secret = generateTotpSecret();
    await authRepository.setPendingTotp(userId, secretBox.encrypt(secret));
    return { secret, otpauthUrl: otpauthUrl(user.email, secret) };
  },

  /// Confirms the first code and turns two-factor on. Returns the recovery
  /// codes, which are shown once and never again.
  async enable(userId: string, code: string): Promise<string[]> {
    const user = await loadUser(userId);
    if (user.totpEnabledAt) throw ApiError.conflict("Two-factor sign-in is already on");
    if (!user.totpSecret) throw ApiError.badRequest("Start setup first");

    const step = verifyTotp(secretBox.decrypt(user.totpSecret), code, Date.now());
    if (step === null) throw ApiError.badRequest("That code is not right. Check the time on your phone and try again.");

    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
    await authRepository.enableTotp(userId, step, codes.map((c) => hashToken(normalizeRecoveryCode(c))));
    return codes;
  },

  /// Turning it off needs the password and a current code, so a stolen
  /// session alone cannot remove the second factor.
  async disable(userId: string, password: string, code: string): Promise<void> {
    const user = await loadUser(userId);
    if (!user.totpEnabledAt) return;

    if (!(await bcrypt.compare(password, user.passwordHash))) throw ApiError.unauthorized("Invalid password");
    if (!(await twoFactorService.acceptCode(user, code))) throw ApiError.unauthorized("Invalid code");

    await authRepository.disableTotp(userId);
  },

  createChallenge(userId: string): string {
    const options: SignOptions = { expiresIn: CHALLENGE_TTL, algorithm: "HS256" };
    return jwt.sign({ sub: userId, type: "two_factor_challenge" }, env.JWT_ACCESS_SECRET, options);
  },

  /// The user a challenge was issued for. Anything else, including an
  /// access token, is refused.
  readChallenge(token: string): string {
    try {
      const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ["HS256"] });
      if (typeof payload === "object" && payload.type === "two_factor_challenge" && typeof payload.sub === "string") {
        return payload.sub;
      }
    } catch {
      // Falls through to the error below.
    }
    throw ApiError.unauthorized("Your sign-in expired. Start again.");
  },

  /// True if `code` is the current authenticator code, or an unused recovery
  /// code. Either is spent by this call.
  async acceptCode(user: UserRow, code: string): Promise<boolean> {
    if (!user.totpSecret || !user.totpEnabledAt) return false;

    const trimmed = code.trim();
    if (/^\d{6}$/.test(trimmed)) {
      const step = verifyTotp(secretBox.decrypt(user.totpSecret), trimmed, Date.now(), user.lastTotpStep ?? -1);
      return step !== null && (await authRepository.claimTotpStep(user.id, step));
    }
    return authRepository.consumeRecoveryCode(user.id, hashToken(normalizeRecoveryCode(trimmed)));
  },
};
