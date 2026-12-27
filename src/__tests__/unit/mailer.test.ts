import { afterEach, describe, expect, it, vi } from 'vitest';
import { ResendMailer } from '../../shared/mailer/providers/resend';
import { SesMailer } from '../../shared/mailer/providers/ses';

describe('mail provider adapters', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('posts the message to Resend using the API key header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const mailer = new ResendMailer('re_test_key', 'TaskFlow <noreply@example.com>');
    await mailer.send({
      to: 'user@example.com',
      subject: 'Reset',
      text: 'Use the link',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer re_test_key');
    expect(JSON.parse(init.body as string)).toMatchObject({
      from: 'TaskFlow <noreply@example.com>',
      to: ['user@example.com'],
      subject: 'Reset',
      text: 'Use the link',
    });
  });

  it('throws a status-only error when Resend rejects the message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('provider echoed re_test_key', { status: 401 })),
    );
    const mailer = new ResendMailer('re_test_key', 'noreply@example.com');

    await expect(
      mailer.send({ to: 'user@example.com', subject: 'Hi', text: 'Body' }),
    ).rejects.toThrow('Resend delivery failed with status 401');
  });

  it('signs SES v2 requests and never puts credentials in the endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const mailer = new SesMailer('AKIAEXAMPLE:secret-example-value:eu-west-1', 'noreply@example.com');
    await mailer.send({ to: 'user@example.com', subject: 'Hi', text: 'Body' });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://email.eu-west-1.amazonaws.com/v2/email/outbound-emails');
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toContain('AWS4-HMAC-SHA256');
    expect(headers.authorization).toContain('eu-west-1/ses/aws4_request');
    expect(headers.authorization).not.toContain('secret-example-value');
  });
});
