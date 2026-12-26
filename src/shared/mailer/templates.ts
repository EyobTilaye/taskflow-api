import { config } from '../../config/env';
import type { MailMessage } from './mailer';

const linkFor = (path: string, token: string): string =>
  `${config.app.baseUrl.replace(/\/$/, '')}${path}?token=${encodeURIComponent(token)}`;

export const verifyEmailMessage = (to: string, token: string): MailMessage => {
  const link = linkFor('/verify-email', token);
  return {
    to,
    subject: 'Verify your TaskFlow email',
    text: `Confirm your email address by opening this link (valid for 24 hours):\n\n${link}\n\nIf you did not create this account, ignore this email.`,
  };
};

export const passwordResetMessage = (to: string, token: string): MailMessage => {
  const link = linkFor('/reset-password', token);
  return {
    to,
    subject: 'Reset your TaskFlow password',
    text: `Reset your password by opening this link (valid for 1 hour):\n\n${link}\n\nIf you did not request a password reset, ignore this email.`,
  };
};

export const inviteMessage = (
  to: string,
  organizationName: string,
  role: string,
): MailMessage => ({
  to,
  subject: `You were added to ${organizationName}`,
  text: `You now have the ${role} role in ${organizationName}.`,
});
