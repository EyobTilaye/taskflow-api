import { logger } from '../../utils/logger/logger';
import type { Mailer, MailMessage } from '../mailer';

/**
 * Development/test transport. It logs only recipient and subject: message
 * bodies carry verification/reset links and must never reach log storage.
 */
export class ConsoleMailer implements Mailer {
  async send(message: MailMessage): Promise<void> {
    logger.info('mail.sent (console transport)', {
      to: message.to,
      subject: message.subject,
    });
  }
}
