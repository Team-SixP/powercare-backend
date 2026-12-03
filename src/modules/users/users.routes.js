// users routes: /api/v1/users (admin only).
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { requireRole } from '../../middleware/requireRole.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './users.controller.js';
import { createUserBody, listUsersQuery, updateUserBody, userIdParams } from './users.schemas.js';

export const usersRouter = Router();

usersRouter.use(authenticate, requireRole('ADMIN'));

usersRouter.get('/', validate({ query: listUsersQuery }), controller.listUsers);
usersRouter.post('/', validate({ body: createUserBody }), controller.createUser);
usersRouter.get('/:userId', validate({ params: userIdParams }), controller.getUser);
usersRouter.patch(
  '/:userId',
  validate({ params: userIdParams, body: updateUserBody }),
  controller.updateUser,
);
