import { prisma } from "../../prisma/client";

export const authRepository = {
  /// Emails match regardless of case. New accounts are stored in lowercase,
  /// but older ones may not be, so an exact match is tried first.
  async findUserByEmail(email: string) {
    return (
      (await prisma.user.findUnique({ where: { email } })) ??
      prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } })
    );
  },

  /// Counts one more wrong password and returns the new total.
  async recordFailedLogin(userId: string): Promise<number> {
    const user = await prisma.user.update({
      where: { id: userId },
      data: { failedLoginCount: { increment: 1 } },
      select: { failedLoginCount: true },
    });
    return user.failedLoginCount;
  },

  /// Locks the account until `until` and starts the count over.
  async lockAccount(userId: string, until: Date): Promise<void> {
    await prisma.user.update({ where: { id: userId }, data: { lockedUntil: until, failedLoginCount: 0 } });
  },

  async clearFailedLogins(userId: string): Promise<void> {
    await prisma.user.update({ where: { id: userId }, data: { lockedUntil: null, failedLoginCount: 0 } });
  },

  /// Stores a secret that is not yet in force: two-factor stays off until
  /// the first code from it is confirmed.
  async setPendingTotp(userId: string, encryptedSecret: string): Promise<void> {
    await prisma.user.update({
      where: { id: userId },
      data: { totpSecret: encryptedSecret, totpEnabledAt: null, lastTotpStep: null },
    });
  },

  /// Turns two-factor on and replaces every recovery code, in one write.
  async enableTotp(userId: string, step: number, recoveryCodeHashes: string[]): Promise<void> {
    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { totpEnabledAt: new Date(), lastTotpStep: step } }),
      prisma.recoveryCode.deleteMany({ where: { userId } }),
      prisma.recoveryCode.createMany({ data: recoveryCodeHashes.map((codeHash) => ({ userId, codeHash })) }),
    ]);
  },

  async disableTotp(userId: string): Promise<void> {
    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: { totpSecret: null, totpEnabledAt: null, lastTotpStep: null },
      }),
      prisma.recoveryCode.deleteMany({ where: { userId } }),
    ]);
  },

  /// Records the step of an accepted code. Only moves forward, so two
  /// requests presenting the same code cannot both succeed: the second finds
  /// the step already taken and updates nothing.
  async claimTotpStep(userId: string, step: number): Promise<boolean> {
    const { count } = await prisma.user.updateMany({
      where: { id: userId, OR: [{ lastTotpStep: null }, { lastTotpStep: { lt: step } }] },
      data: { lastTotpStep: step },
    });
    return count === 1;
  },

  /// Spends a recovery code; false if there is no such unused code.
  async consumeRecoveryCode(userId: string, codeHash: string): Promise<boolean> {
    const { count } = await prisma.recoveryCode.updateMany({
      where: { userId, codeHash, usedAt: null },
      data: { usedAt: new Date() },
    });
    return count === 1;
  },

  countUnusedRecoveryCodes(userId: string): Promise<number> {
    return prisma.recoveryCode.count({ where: { userId, usedAt: null } });
  },

  /// A new account and its first organization, with the account as Owner -
  /// one nested write, so it all exists or none of it does.
  createUserWithOrganization(params: {
    email: string;
    name: string;
    passwordHash: string;
    organization: { name: string; slug: string };
  }) {
    return prisma.user.create({
      data: {
        email: params.email,
        name: params.name,
        passwordHash: params.passwordHash,
        memberships: { create: { role: "OWNER", org: { create: params.organization } } },
      },
      select: { id: true, email: true },
    });
  },

  findUserById(id: string) {
    return prisma.user.findUnique({ where: { id } });
  },

  // ----- password reset links -----
  async latestResetRequestAt(userId: string): Promise<Date | null> {
    const latest = await prisma.passwordResetToken.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    return latest?.createdAt ?? null;
  },

  /// The user's one live link: any earlier ones are removed with the new one stored.
  async replaceResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await prisma.$transaction([
      prisma.passwordResetToken.deleteMany({ where: { userId } }),
      prisma.passwordResetToken.create({ data: { userId, tokenHash, expiresAt } }),
    ]);
  },

  findResetToken(tokenHash: string) {
    return prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  },

  /// True for exactly one caller per link.
  async spendResetToken(id: string, at: Date): Promise<boolean> {
    const { count } = await prisma.passwordResetToken.updateMany({ where: { id, usedAt: null }, data: { usedAt: at } });
    return count === 1;
  },

  async deleteResetTokensForUser(userId: string): Promise<void> {
    await prisma.passwordResetToken.deleteMany({ where: { userId } });
  },

  async deleteExpiredResetTokens(cutoff: Date): Promise<number> {
    const { count } = await prisma.passwordResetToken.deleteMany({ where: { expiresAt: { lt: cutoff } } });
    return count;
  },

  async latestVerificationRequestAt(userId: string): Promise<Date | null> {
    const latest = await prisma.emailVerificationToken.findFirst({ where: { userId }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    return latest?.createdAt ?? null;
  },

  /// The user's one live link: any earlier ones are removed with the new one stored.
  async replaceVerificationToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await prisma.$transaction([
      prisma.emailVerificationToken.deleteMany({ where: { userId } }),
      prisma.emailVerificationToken.create({ data: { userId, tokenHash, expiresAt } }),
    ]);
  },

  findVerificationToken(tokenHash: string) {
    return prisma.emailVerificationToken.findUnique({ where: { tokenHash } });
  },

  /// True for exactly one caller per link.
  async spendVerificationToken(id: string, at: Date): Promise<boolean> {
    const { count } = await prisma.emailVerificationToken.updateMany({ where: { id, usedAt: null }, data: { usedAt: at } });
    return count === 1;
  },

  async deleteVerificationTokensForUser(userId: string): Promise<void> {
    await prisma.emailVerificationToken.deleteMany({ where: { userId } });
  },

  async deleteExpiredVerificationTokens(cutoff: Date): Promise<number> {
    const { count } = await prisma.emailVerificationToken.deleteMany({ where: { expiresAt: { lt: cutoff } } });
    return count;
  },

  /// Keeps an earlier confirmation's time if there is one.
  async markEmailVerified(userId: string, at: Date): Promise<void> {
    await prisma.user.updateMany({ where: { id: userId, emailVerifiedAt: null }, data: { emailVerifiedAt: at } });
  },

  updatePasswordHash(id: string, passwordHash: string) {
    return prisma.user.update({
      where: { id },
      data: { passwordHash },
    });
  },

  createRefreshToken(params: { userId: string; tokenHash: string; familyId: string; expiresAt: Date }) {
    return prisma.refreshToken.create({
      data: {
        userId: params.userId,
        tokenHash: params.tokenHash,
        familyId: params.familyId,
        expiresAt: params.expiresAt,
      },
    });
  },

  findRefreshTokenByHash(tokenHash: string) {
    return prisma.refreshToken.findUnique({ where: { tokenHash } });
  },

  revokeRefreshToken(id: string) {
    return prisma.refreshToken.update({
      where: { id },
      data: { revokedAt: new Date() },
    });
  },

  /// Marks a token as used to make a new pair. Presenting it again later is
  /// reuse, which is what rotatedAt distinguishes from a plain logout.
  markRefreshTokenRotated(id: string) {
    const now = new Date();
    return prisma.refreshToken.update({ where: { id }, data: { rotatedAt: now, revokedAt: now } });
  },

  /// Revokes every live token from one sign-in.
  revokeRefreshTokenFamily(familyId: string) {
    return prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },

  revokeAllRefreshTokensForUser(userId: string) {
    return prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  },
};
