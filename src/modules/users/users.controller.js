// users controller: thin handlers for staff accounts (admin only).
import { sendActivationCode } from '../auth/onboarding.service.js';
import * as usersService from './users.service.js';

export async function listUsers(req, res) {
  res.json(await usersService.listUsers(req.validated.query));
}

export async function createUser(req, res) {
  const user = await usersService.createUser(req.validated.body);
  const activationEmailSent = await sendActivationCode(user);
  res.status(201).json({ data: usersService.toUserResponse(user), meta: { activationEmailSent } });
}

export async function getUser(req, res) {
  res.json({ data: await usersService.getUser(req.validated.params.userId) });
}

export async function updateUser(req, res) {
  const { userId } = req.validated.params;
  const { user, emailChanged } = await usersService.updateUser(
    userId,
    req.validated.body,
    req.user,
  );
  // A corrected email gets a fresh activation code (older codes stop working).
  const meta = emailChanged ? { activationEmailSent: await sendActivationCode(user) } : undefined;
  res.json({ data: usersService.toUserResponse(user), ...(meta && { meta }) });
}
