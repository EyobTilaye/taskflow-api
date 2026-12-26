import { Job } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { processEmailJob } from '../../jobs/email.worker';
import { mailer } from '../../shared/mailer/mailer';

/**
 * Slice P3-5: the email worker must turn an `invite` job into exactly one
 * mailer call with the expected recipient and copy, and must ignore jobs it
 * does not own. No Redis is needed because the Worker itself is never started.
 */
describe('email worker', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends an invite email for an invite job', async () => {
    const send = vi.spyOn(mailer, 'send').mockResolvedValue();

    await processEmailJob({
      name: 'invite',
      data: {
        to: 'new.member@example.com',
        organizationName: 'Acme',
        role: 'MEMBER',
      },
    } as unknown as Job);

    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      to: 'new.member@example.com',
      subject: 'You were added to Acme',
      text: 'You now have the MEMBER role in Acme.',
    });
  });

  it('ignores jobs it does not handle', async () => {
    const send = vi.spyOn(mailer, 'send').mockResolvedValue();

    await processEmailJob({
      name: 'unknown-email-job',
      data: { to: 'new.member@example.com' },
    } as unknown as Job);

    expect(send).not.toHaveBeenCalled();
  });
});
