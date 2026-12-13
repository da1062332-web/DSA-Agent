// The Gmail relay (gmail-relay.gs) run with stand-ins for Gmail and Apps Script, checked against what the API accepts: the signature, the body
// shape and what it may claim about the sender. Synthetic values only.
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { InboundLenderEmailPayloadSchema } from '@dsa/contracts';
import { describe, expect, it } from 'vitest';
import {
  maskedExcerpt,
  parseLenderEmail,
  senderVerified,
} from '../../apps/api/src/modules/integrations/lender-email/parse';
import { verifyEmailSignature } from '../../apps/api/src/modules/integrations/lender-email/store';

const SOURCE = readFileSync(new URL('./gmail-relay.gs', import.meta.url), 'utf8');
const SECRET = 'lem_synthetic_secret_for_the_relay_test';
const URL_IN = 'https://api.example.test/public/v1/lender-email/inbound/le_synthetic';

interface Mail {
  id: string;
  from: string;
  subject: string;
  text: string;
  headers?: string[];
  at?: number;
}
interface Sent {
  url: string;
  body: string;
  headers: Record<string, string>;
}

const GMAIL_PASS = (domain: string) =>
  `Authentication-Results: mx.google.com;\r\n dkim=pass header.i=@${domain} header.s=s1 header.b=abc;\r\n spf=pass (google.com: domain of x@${domain} designates 1.2.3.4) smtp.mailfrom=x@${domain};\r\n dmarc=pass (p=NONE dis=NONE) header.from=${domain}`;

function relay(mails: Mail[], options: { answers?: number[]; properties?: Record<string, string> } = {}) {
  const props: Record<string, string> = {
    INBOUND_URL: URL_IN,
    SIGNING_SECRET: SECRET,
    START_AFTER: '1',
    ...options.properties,
  };
  const answers = options.answers ?? [];
  const posts: Sent[] = [];
  const logs: string[] = [];
  const messages = mails.map((m) => ({
    getId: () => m.id,
    getDate: () => new Date(m.at ?? Date.now()),
    getFrom: () => m.from,
    getSubject: () => m.subject,
    getPlainBody: () => m.text,
    getHeader: (name: string) => (name === 'Message-ID' ? `<${m.id}@mail.example.test>` : ''),
    getRawContent: () =>
      [...(m.headers ?? []), `From: ${m.from}`, `Subject: ${m.subject}`, '', m.text].join('\r\n'),
    isDraft: () => false,
    isInTrash: () => false,
  }));
  const sandbox = {
    console: { log: (line: string) => logs.push(line) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => props[k] ?? null,
        setProperty: (k: string, v: string) => void (props[k] = v),
      }),
    },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    GmailApp: { search: () => [{ getMessages: () => messages }] },
    Utilities: {
      // Apps Script returns signed bytes.
      computeHmacSha256Signature: (value: string, key: string) =>
        [...crypto.createHmac('sha256', key).update(value).digest()].map((b) => (b > 127 ? b - 256 : b)),
    },
    UrlFetchApp: {
      fetch: (url: string, o: { payload: string; headers: Record<string, string> }) => {
        posts.push({ url, body: o.payload, headers: o.headers });
        const code = answers.shift() ?? 200;
        return { getResponseCode: () => code };
      },
    },
  };
  const script = runInNewContext(`${SOURCE}\n;({ relayNewEmails })`, sandbox) as {
    relayNewEmails: () => void;
  };
  script.relayNewEmails();
  return { posts, logs, props, run: () => script.relayNewEmails() };
}

const parse = (s: Sent) => InboundLenderEmailPayloadSchema.parse(JSON.parse(s.body));

/** The rule and the emails of TESTING.md, so the guide cannot promise what the parser does not do. */
const DEMO_RULE = {
  id: 'ler_demo',
  lenderId: 'lnd_demo',
  senderDomain: 'gmail.com',
  subjectContains: null,
  referencePattern: '\\b(HDFC-\\d{3,8})\\b',
  statusWords: {
    'logged in': 'UNDER_PROCESSING' as const,
    query: 'QUERY_RAISED' as const,
    sanctioned: 'SANCTIONED' as const,
    declined: 'REJECTED' as const,
  },
  automatic: false,
};

describe('F-05 Gmail relay', () => {
  it('TEST-LEM-205 the emails of the testing guide are read as the guide says', () => {
    const read = (subject: string, text: string) => {
      const { posts } = relay([
        { id: 'g1', from: 'demo.bankdesk.test@gmail.com', subject, text, headers: [GMAIL_PASS('gmail.com')] },
      ]);
      const email = parse(posts[0]!);
      const parsed = parseLenderEmail([DEMO_RULE], email);
      return {
        verified: senderVerified(parsed.senderDomain, 'gmail.com', email.authentication),
        reference: parsed.reference,
        status: parsed.status,
        problem: parsed.problem,
        excerpt: maskedExcerpt(email.subject, email.text),
      };
    };
    expect(read('HDFC-1006 logged in', 'Your file has been received.')).toMatchObject({
      verified: true,
      reference: 'HDFC-1006',
      status: 'UNDER_PROCESSING',
      problem: null,
    });
    expect(read('HDFC-1006 sanctioned', 'Approval attached.')).toMatchObject({ status: 'SANCTIONED' });
    expect(read('HDFC-1006 query', 'Please send the latest salary slip.')).toMatchObject({
      status: 'QUERY_RAISED',
    });
    expect(read('HDFC-9999 logged in', 'Wrong file number.')).toMatchObject({ reference: 'HDFC-9999' });
    expect(read('Monthly newsletter', 'New offers this month.')).toMatchObject({ problem: 'NO_REFERENCE' });
    const masked = read('HDFC-1006 update', 'PAN ABCDE1234F, mobile 98765 43210, please check.');
    expect(masked.problem).toBe('NO_STATUS');
    expect(masked.excerpt).not.toContain('ABCDE1234F');
    expect(masked.excerpt).not.toContain('98765 43210');
  });

  it('TEST-LEM-201 what the script sends passes the API signature check and body schema, with the DKIM result Gmail found', () => {
    const { posts } = relay([
      {
        id: 'a1',
        from: 'Loans Desk <desk@lenderx.example.com>',
        subject: 'HDFC-1006 query',
        text: 'Amount ₹ 5,00,000 — please send the salary slip.',
        headers: [GMAIL_PASS('lenderx.example.com')],
      },
    ]);
    expect(posts).toHaveLength(1);
    const sent = posts[0]!;
    expect(sent.url).toBe(URL_IN);
    expect(
      verifyEmailSignature(
        SECRET,
        sent.headers['X-Email-Timestamp']!,
        Buffer.from(sent.body),
        sent.headers['X-Email-Signature']!,
      ),
    ).toBe(true);
    // Non-ASCII text travels escaped and reads back unchanged.
    expect(/^[\x20-\x7e]*$/.test(sent.body)).toBe(true);
    const email = parse(sent);
    expect(email.text).toBe('Amount ₹ 5,00,000 — please send the salary slip.');
    expect(email.messageId).toBe('<a1@mail.example.test>');
    expect(senderVerified('lenderx.example.com', 'lenderx.example.com', email.authentication)).toBe(true);
  });

  it('TEST-LEM-202 a sender cannot fake verification: own headers, another server, or words inside a quoted address prove nothing', () => {
    const fake = 'Authentication-Results: mx.google.com; dkim=pass header.d=lenderx.example.com';
    const cases: string[][] = [
      // Gmail's header is first; the sender's own one below it is ignored.
      ['Authentication-Results: mx.google.com; dkim=fail header.d=lenderx.example.com', fake],
      // The first header is not Gmail's.
      ['Authentication-Results: evil.example.org; dkim=pass header.d=lenderx.example.com'],
      // Words for a pass inside a quoted envelope address.
      [
        'Authentication-Results: mx.google.com; spf=pass smtp.mailfrom="x;dkim=pass header.d=lenderx.example.com"@evil.example.org',
      ],
      // No header at all.
      [],
    ];
    for (const headers of cases) {
      const { posts } = relay([
        { id: 'b1', from: 'desk@lenderx.example.com', subject: 'HDFC-1006 query', text: 'x', headers },
      ]);
      const email = parse(posts[0]!);
      expect(senderVerified('lenderx.example.com', 'lenderx.example.com', email.authentication)).toBe(false);
    }
  });

  it('TEST-LEM-203 each message is sent once; one the CRM did not take is tried again, one it refused is not', () => {
    const mails = [
      { id: 'c1', from: 'a@lenderx.example.com', subject: 's', text: 't', at: 1_000 },
      { id: 'c2', from: 'a@lenderx.example.com', subject: 's', text: 't', at: 2_000 },
      { id: 'c3', from: 'a@lenderx.example.com', subject: 's', text: 't', at: 3_000 },
    ];
    const r = relay(mails, { answers: [200, 500, 422] });
    expect(r.posts).toHaveLength(3);
    expect(r.logs.at(-1)).toBe('relay: sent 1, refused 1, failed 1');
    r.run();
    expect(r.posts).toHaveLength(4);
    expect(parse(r.posts[3]!).messageId).toBe('<c2@mail.example.test>');
    r.run();
    expect(r.posts).toHaveLength(4);
  });

  it('TEST-LEM-204 a 401 stops the run; only mail from SENDER_DOMAINS and after set-up is sent; no email content is logged', () => {
    const stopped = relay(
      [
        { id: 'd1', from: 'a@lenderx.example.com', subject: 'Private words', text: 't' },
        { id: 'd2', from: 'a@lenderx.example.com', subject: 'Private words', text: 't' },
      ],
      { answers: [401] },
    );
    expect(stopped.posts).toHaveLength(1);
    expect(stopped.logs.join(' ')).not.toContain('Private');

    const filtered = relay(
      [
        { id: 'e1', from: 'news@other.example.org', subject: 's', text: 't' },
        { id: 'e2', from: 'a@mail.lenderx.example.com', subject: 's', text: 't' },
        { id: 'e3', from: 'a@notlenderx.example.com', subject: 's', text: 't' },
        { id: 'e4', from: 'a@lenderx.example.com', subject: 's', text: 't', at: 5 },
      ],
      { properties: { SENDER_DOMAINS: 'lenderx.example.com', START_AFTER: '10' } },
    );
    expect(filtered.posts.map((p) => parse(p).messageId)).toEqual(['<e2@mail.example.test>']);
  });
});
