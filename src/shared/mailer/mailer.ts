import { config } from '../../config/env';
import { ConsoleMailer } from './providers/console';
import { ResendMailer } from './providers/resend';
import { SesMailer } from './providers/ses';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

const createMailer = (): Mailer => {
  if (config.mail.provider === 'console') {
    if (config.env === 'production') {
      throw new Error('Console mail transport is not allowed in production');
    }
    return new ConsoleMailer();
  }

  if (!config.mail.apiKey || !config.mail.from) {
    throw new Error('MAIL_API_KEY and MAIL_FROM are required for the configured mail provider');
  }

  return config.mail.provider === 'resend'
    ? new ResendMailer(config.mail.apiKey, config.mail.from)
    : new SesMailer(config.mail.apiKey, config.mail.from);
};

export const mailer: Mailer = createMailer();
