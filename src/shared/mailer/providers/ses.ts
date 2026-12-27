import { createHash, createHmac } from 'node:crypto';
import type { Mailer, MailMessage } from '../mailer';

const SEND_TIMEOUT_MS = 10_000;

interface SesCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

/**
 * MAIL_API_KEY for SES is `accessKeyId:secretAccessKey:region`. Region
 * defaults to us-east-1 when omitted.
 */
const parseCredentials = (apiKey: string): SesCredentials => {
  const [accessKeyId, secretAccessKey, region = 'us-east-1'] = apiKey.split(':');
  if (!accessKeyId || !secretAccessKey || !region) {
    throw new Error('SES MAIL_API_KEY must be accessKeyId:secretAccessKey:region');
  }
  return { accessKeyId, secretAccessKey, region };
};

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const hmac = (key: string | Buffer, value: string): Buffer =>
  createHmac('sha256', key).update(value).digest();

/** Minimal SigV4 signer for the SES v2 SendEmail API. */
const signSesRequest = (
  credentials: SesCredentials,
  host: string,
  path: string,
  body: string,
  headers: Record<string, string>,
): Record<string, string> => {
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const contentType = 'application/json';
  const payloadHash = sha256(body);

  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-date';
  const canonicalRequest = [
    'POST',
    path,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const algorithm = 'AWS4-HMAC-SHA256';
  const scope = `${date}/${credentials.region}/ses/aws4_request`;
  const stringToSign = [algorithm, amzDate, scope, sha256(canonicalRequest)].join('\n');

  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${credentials.secretAccessKey}`, date), credentials.region), 'ses'),
    'aws4_request',
  );
  const signature = createHmac('sha256', signingKey).update(stringToSign).digest('hex');

  return {
    ...headers,
    'content-type': contentType,
    'x-amz-date': amzDate,
    authorization: `${algorithm} Credential=${credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
};

export class SesMailer implements Mailer {
  private readonly credentials: SesCredentials;

  constructor(apiKey: string, private readonly from: string) {
    this.credentials = parseCredentials(apiKey);
  }

  async send(message: MailMessage): Promise<void> {
    const host = `email.${this.credentials.region}.amazonaws.com`;
    const path = '/v2/email/outbound-emails';
    const body = JSON.stringify({
      FromEmailAddress: this.from,
      Destination: { ToAddresses: [message.to] },
      Content: {
        Simple: {
          Subject: { Data: message.subject, Charset: 'UTF-8' },
          Body: {
            Text: { Data: message.text, Charset: 'UTF-8' },
            ...(message.html === undefined
              ? {}
              : { Html: { Data: message.html, Charset: 'UTF-8' } }),
          },
        },
      },
    });

    const headers = signSesRequest(this.credentials, host, path, body, {});
    const response = await fetch(`https://${host}${path}`, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`SES delivery failed with status ${response.status}`);
    }
  }
}
