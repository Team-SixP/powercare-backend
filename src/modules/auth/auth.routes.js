// auth routes: /api/v1/auth
import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authLimiter, codeSendLimiter } from '../../middleware/rateLimiters.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './auth.controller.js';
import { emailBody, loginBody, setPasswordBody, verifyEmailBody } from './auth.schemas.js';

export const authRouter = Router();

authRouter.post('/login', authLimiter, validate({ body: loginBody }), controller.login);
authRouter.post('/refresh', controller.refresh);
authRouter.post('/logout', controller.logout);
authRouter.get('/me', authenticate, controller.me);

// Account activation (staff onboarding)
authRouter.post(
  '/verify-email',
  authLimiter,
  validate({ body: verifyEmailBody }),
  controller.verifyEmail,
);
authRouter.post(
  '/set-password',
  authLimiter,
  validate({ body: setPasswordBody }),
  controller.setPassword,
);
authRouter.post(
  '/resend-code',
  codeSendLimiter,
  validate({ body: emailBody }),
  controller.resendCode,
);
