import { jest, describe, it, expect } from '@jest/globals';

jest.unstable_mockModule('../../../src/config/prisma.js', () => ({ prisma: {} }));
jest.unstable_mockModule('../../../src/lib/mailer.js', () => ({ sendMail: jest.fn() }));
const { buildCodeEmail } = await import('../../../src/modules/auth/onboarding.service.js');

const user = { email: 'chidi+test@gmail.com', fullName: 'Chidi <Eze>' };

describe('code emails', () => {
  it('links to the activation page with the email filled in, but never the code', () => {
    const mail = buildCodeEmail('VERIFY_EMAIL', user, '482913', 'https://app.example.com');

    const link = 'https://app.example.com/activate?email=chidi%2Btest%40gmail.com';
    expect(mail.subject).toBe('Your PowerCare activation code: 482913');
    expect(mail.text).toContain(link);
    expect(mail.html).toContain(`href="${link}"`);
    expect(mail.text).toContain('482913');
    expect(link).not.toContain('482913');
  });

  it('links password resets to the reset page', () => {
    const mail = buildCodeEmail('RESET_PASSWORD', user, '739104', 'https://app.example.com');

    expect(mail.subject).toBe('Your PowerCare password reset code: 739104');
    expect(mail.text).toContain(
      'https://app.example.com/reset-password?email=chidi%2Btest%40gmail.com',
    );
  });

  it('still works without an app URL, just without a button', () => {
    const mail = buildCodeEmail('VERIFY_EMAIL', user, '482913', null);

    expect(mail.text).toContain('Activate account');
    expect(mail.text).not.toContain('http');
    expect(mail.html).not.toContain('<a ');
  });

  it('escapes names in the HTML version', () => {
    const mail = buildCodeEmail('VERIFY_EMAIL', user, '482913', 'https://app.example.com');

    expect(mail.html).toContain('Chidi &lt;Eze&gt;');
    expect(mail.html).not.toContain('<Eze>');
  });
});
