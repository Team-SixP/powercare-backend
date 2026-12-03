// Mailer: nodemailer over SMTP (Brevo). Message bodies are never logged: they can hold codes.
import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

const transport = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_PORT === 465, // 587 upgrades with STARTTLS
  auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 15_000,
});

/**
 * Sends one email.
 * @param {{ to: string, subject: string, text: string, html?: string }} message
 */
export async function sendMail(message) {
  await transport.sendMail({ from: env.MAIL_FROM, ...message });
}
