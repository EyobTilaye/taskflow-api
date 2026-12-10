import { logger } from '../utils/logger/logger';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/**
 * Development transport. Replace with a real provider (Resend/SES/SMTP)
 * behind this interface without touching the queue or services.
 */
class ConsoleMailer implements Mailer {
  async send(message: MailMessage): Promise<void> {
    logger.info('mail.sent (console transport)', {
      to: message.to,
      subject: message.subject,
    });
  }
}

export const mailer: Mailer = new ConsoleMailer();
