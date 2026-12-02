// users service: business logic and Prisma queries for staff accounts.

/** Prisma include that loads what toUserResponse needs. */
export const userWithEstates = {
  estateRoles: { include: { estate: { select: { id: true, name: true } } } },
};

/**
 * Turns a User row (loaded with userWithEstates) into the API shape. Never exposes the password hash.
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
    estates: (user.estateRoles ?? []).map(({ estate }) => ({ id: estate.id, name: estate.name })),
    createdAt: user.createdAt,
  };
}
