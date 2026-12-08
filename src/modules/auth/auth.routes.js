import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authLimiter, codeSendLimiter } from '../../middleware/rateLimiters.js';
import { validate } from '../../middleware/validate.js';
import * as controller from './auth.controller.js';
import {
  emailBody,
  forgotPasswordBody,
  loginBody,
  resetPasswordBody,
  setPasswordBody,
  verifyEmailBody,
  verifyResetCodeBody,
} from './auth.schemas.js';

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

// Forgot password (same 6-digit code flow as activation)
authRouter.post(
  '/forgot-password',
  codeSendLimiter,
  validate({ body: forgotPasswordBody }),
  controller.forgotPassword,
);
authRouter.post(
  '/verify-reset-code',
  authLimiter,
  validate({ body: verifyResetCodeBody }),
  controller.verifyResetCode,
);
authRouter.post(
  '/reset-password',
  authLimiter,
  validate({ body: resetPasswordBody }),
  controller.resetPassword,
);
