import {
  S3Client,
  S3Error,
  sha256Hex,
  signRequest,
  uriEncode,
} from './s3-client';
import { FakeS3 } from './testing/fake-s3';

describe('signRequest (SigV4)', () => {
  it('matches the AWS S3 documentation example (GET object with Range)', () => {
    // docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html
    const headers = signRequest({
      method: 'GET',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      headers: { range: 'bytes=0-9' },
      payloadSha256: sha256Hex(''),
      region: 'us-east-1',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      date: new Date('2013-05-24T00:00:00Z'),
    });
    expect(headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('encodes like RFC 3986', () => {
    expect(uriEncode("a b!'()*~")).toBe('a%20b%21%27%28%29%2A~');
  });
});

describe('S3Client', () => {
  const fake = new FakeS3('archive', 'AK', 'SECRET');
  let client: S3Client;

  beforeAll(async () => {
    const endpoint = await fake.start();
    client = new S3Client({
      endpoint,
      region: 'eu-central-1',
      bucket: 'archive',
      accessKeyId: 'AK',
      secretAccessKey: 'SECRET',
      forcePathStyle: true,
    });
  });
  afterAll(() => fake.stop());

  it('builds virtual-hosted and path-style URLs', () => {
    const opts = {
      endpoint: 'https://s3.eu-central-1.ionoscloud.com',
      region: 'eu-central-1',
      bucket: 'b',
      accessKeyId: 'a',
      secretAccessKey: 's',
    };
    expect(
      new S3Client({ ...opts, forcePathStyle: false }).location('x/y z.tar')
        .url,
    ).toBe('https://b.s3.eu-central-1.ionoscloud.com/x/y%20z.tar');
    expect(
      new S3Client({ ...opts, forcePathStyle: true }).location('x/y.tar').url,
    ).toBe('https://s3.eu-central-1.ionoscloud.com/b/x/y.tar');
  });

  it('puts with Object Lock and metadata, then heads and gets', async () => {
    const body = Buffer.from('ustar payload');
    const retain = new Date('2037-01-01T00:00:00Z');
    const put = await client.putObject({
      key: 'tse-exports/org/a.tar',
      body,
      contentType: 'application/x-tar',
      metadata: { sha256: sha256Hex(body) },
      lock: { mode: 'COMPLIANCE', retainUntil: retain },
    });
    expect(put.versionId).toBe('v1');

    const head = await client.headObject('tse-exports/org/a.tar');
    expect(head).toMatchObject({
      size: body.length,
      lockMode: 'COMPLIANCE',
      metadata: { sha256: sha256Hex(body) },
    });
    expect(head!.retainUntil!.toISOString()).toBe(retain.toISOString());
    expect(await client.getObject('tse-exports/org/a.tar')).toEqual(body);
  });

  it('returns null for a missing object and throws S3Error otherwise', async () => {
    expect(await client.headObject('nope')).toBeNull();
    await expect(
      client.putObject({
        key: 'tse-exports/org/a.tar',
        body: Buffer.from('other'),
        contentType: 'application/x-tar',
      }),
    ).rejects.toMatchObject({ status: 403, code: 'AccessDenied' });
    await expect(client.getObject('nope')).rejects.toBeInstanceOf(S3Error);
  });

  it('reads the Object Lock configuration of the bucket', async () => {
    expect(await client.getObjectLockConfiguration()).toMatchObject({
      enabled: true,
    });
    fake.objectLockEnabled = false;
    expect(await client.getObjectLockConfiguration()).toEqual({
      enabled: false,
      defaultMode: null,
    });
    fake.objectLockEnabled = true;
  });

  it('is rejected with a wrong secret', async () => {
    const wrong = new S3Client({
      endpoint: client.location('').url.replace(/\/archive\/$/, ''),
      region: 'eu-central-1',
      bucket: 'archive',
      accessKeyId: 'AK',
      secretAccessKey: 'WRONG',
      forcePathStyle: true,
    });
    await expect(
      wrong.getObject('tse-exports/org/a.tar'),
    ).rejects.toMatchObject({
      status: 403,
      code: 'SignatureDoesNotMatch',
    });
  });
});
