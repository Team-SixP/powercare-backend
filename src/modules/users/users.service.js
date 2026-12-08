// Staff accounts (admin only). People activate their own account with an emailed code;
// the admin never sets a password.
import { prisma } from '../../config/prisma.js';
import { AppError } from '../../lib/AppError.js';
import { toPageMeta, toSkipTake } from '../../lib/pagination.js';

/** Prisma include for toUserResponse. */
export const userWithEstates = {
  estateRoles: { include: { estate: { select: { id: true, name: true } } } },
};

/**
 * Expects a row loaded with userWithEstates. Leaves out the password hash.
 * @param {object} user
 */
export function toUserResponse(user) {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    role: user.role,
    isActive: user.isActive,
    isActivated: user.passwordHash !== null,
    estates: (user.estateRoles ?? []).map(({ estate }) => ({ id: estate.id, name: estate.name })),
    createdAt: user.createdAt,
  };
}

const notFound = () => new AppError(404, 'NOT_FOUND', 'User not found');
const emailTaken = () =>
  new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
// Phone numbers are unique because staff can log in with them.
const phoneTaken = () =>
  new AppError(409, 'PHONE_TAKEN', 'An account with this phone number already exists');

/** Turns a unique-constraint clash (two admins saving at once) into the right 409. */
function uniqueClash(err) {
  if (err?.code !== 'P2002') return err;
  return String(err.meta?.target ?? '').includes('phone') ? phoneTaken() : emailTaken();
}

/**
 * @param {string | null | undefined} phone already normalised
 * @param {string} [exceptUserId] the account being edited
 */
async function assertPhoneFree(phone, exceptUserId) {
  if (!phone) return;
  const owner = await prisma.user.findUnique({ where: { phone }, select: { id: true } });
  if (owner && owner.id !== exceptUserId) throw phoneTaken();
}

/**
 * @param {{ role?: string, estateId?: string, search?: string, page: number, pageSize: number }} query
 */
export async function listUsers(query) {
  const where = { role: query.role ?? { in: ['ADMIN', 'MANAGER', 'TECHNICIAN'] } };
  if (query.estateId) where.estateRoles = { some: { estateId: query.estateId } };
  if (query.search) {
    where.OR = [
      { fullName: { contains: query.search, mode: 'insensitive' } },
      { email: { contains: query.search, mode: 'insensitive' } },
    ];
  }
  const [users, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      include: userWithEstates,
      orderBy: { fullName: 'asc' },
      ...toSkipTake(query),
    }),
    prisma.user.count({ where }),
  ]);
  return { data: users.map(toUserResponse), meta: toPageMeta(query, total) };
}

/** @param {string} userId */
export async function getUser(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, include: userWithEstates });
  if (!user || user.role === 'RESIDENT') throw notFound();
  return toUserResponse(user);
}

/**
 * No password is set; the caller sends the activation code.
 * @param {{ fullName: string, email: string, phone?: string, role: string, estateIds: string[] }} input
 * @throws {AppError} 409 EMAIL_TAKEN, 409 PHONE_TAKEN, 400 UNKNOWN_ESTATE
 */
export async function createUser(input) {
  const estateIds = input.role === 'ADMIN' ? [] : [...new Set(input.estateIds)];
  if (estateIds.length > 0) {
    const knownEstates = await prisma.estate.count({ where: { id: { in: estateIds } } });
    if (knownEstates !== estateIds.length) {
      throw new AppError(400, 'UNKNOWN_ESTATE', 'One or more estates do not exist');
    }
  }
  const taken = await prisma.user.findUnique({ where: { email: input.email } });
  if (taken) throw emailTaken();
  await assertPhoneFree(input.phone);

  try {
    return await prisma.user.create({
      data: {
        fullName: input.fullName,
        email: input.email,
        phone: input.phone ?? null,
        role: input.role,
        passwordHash: null,
        estateRoles: { create: estateIds.map((estateId) => ({ estateId })) },
      },
      include: userWithEstates,
    });
  } catch (err) {
    throw uniqueClash(err);
  }
}

/**
 * Deactivating ends all of the person's sessions. The email can only be corrected before
 * activation; the caller then sends a new code to the new address.
 * @param {string} userId
 * @param {{ fullName?: string, phone?: string|null, email?: string, isActive?: boolean }} changes
 * @param {{ id: string }} actor the admin making the change
 * @returns {Promise<{ user: object, emailChanged: boolean }>} user is the raw row
 * @throws {AppError} 404 NOT_FOUND, 409 CANNOT_DEACTIVATE_SELF, EMAIL_LOCKED, EMAIL_TAKEN,
 *   PHONE_TAKEN
 */
export async function updateUser(userId, changes, actor) {
  if (changes.isActive === false && userId === actor.id) {
    throw new AppError(409, 'CANNOT_DEACTIVATE_SELF', 'You cannot deactivate your own account');
  }
  const existing = await prisma.user.findUnique({ where: { id: userId } });
  if (!existing || existing.role === 'RESIDENT') throw notFound();

  const updates = { ...changes };
  const emailChanged = changes.email !== undefined && changes.email !== existing.email;
  if (changes.email !== undefined && !emailChanged) delete updates.email;
  if (emailChanged) {
    if (existing.passwordHash !== null) {
      throw new AppError(
        409,
        'EMAIL_LOCKED',
        'The email of an activated account cannot be changed',
      );
    }
    const taken = await prisma.user.findUnique({ where: { email: changes.email } });
    if (taken) throw emailTaken();
    updates.emailVerifiedAt = null;
  }
  if (changes.phone !== undefined && changes.phone !== existing.phone) {
    await assertPhoneFree(changes.phone, userId);
  }

  try {
    const user = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: updates,
        include: userWithEstates,
      });
      if (changes.isActive === false) {
        await tx.refreshToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return updated;
    });
    return { user, emailChanged };
  } catch (err) {
    throw uniqueClash(err);
  }
}
