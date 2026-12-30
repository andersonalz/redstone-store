import { randomUUID } from 'node:crypto';
import { SepClient } from '../../src/payments/providers/sep/sep.client';
import { createSepConfig } from '../../src/payments/providers/sep/sep.config';

const describeOfficial =
  process.env.NATIVE_POSTGRES_17 === 'true' &&
  process.env.SEP_OFFICIAL_SANDBOX === 'true'
    ? describe
    : describe.skip;

describeOfficial('Task 25 official SEP sandbox contract', () => {
  const config = createSepConfig(process.env);
  const client = new SepClient(config);

  test('official SEP accepts the token contract', async () => {
    expect(config.enabled).toBe(true);
    const token = await client.requestToken({
      Action: 'Token',
      TerminalId: config.terminalId,
      Amount: Number(process.env.SEP_SANDBOX_AMOUNT_RIAL ?? '10000'),
      ResNum: `T25-${randomUUID()}`.slice(0, 36),
      RedirectUrl: config.callbackUrl,
      TokenExpiryInMin: 5,
    });
    expect(token.token).toBeTruthy();
    expect(new URL(token.paymentUrl).protocol).toBe('https:');
  });

  test('official SEP receipt binds Token and merchant order server-to-server', async () => {
    const token = requiredEnvironment('SEP_SANDBOX_RECEIPT_TOKEN');
    const expectedOrderNumber = requiredEnvironment('SEP_SANDBOX_RECEIPT_RES_NUM');
    const response = await client.getTransactionReceipt({
      Token: token,
      TerminalNumber: config.terminalNumber!,
    });
    expect(response.HasError).toBe(false);
    expect(response.Data?.Token).toBe(token);
    expect(response.Data?.ResNum).toBe(expectedOrderNumber);
    expect(response.Data?.TerminalId).toBe(config.terminalNumber);
  });

  test('official SEP Verify validates the supplied sandbox reference', async () => {
    const reference = requiredEnvironment('SEP_SANDBOX_REF_NUM');
    const response = await client.verifyTransaction({
      RefNum: reference,
      TerminalNumber: config.terminalNumber!,
    });
    expect(typeof response.Success).toBe('boolean');
    expect(Number.isInteger(response.ResultCode)).toBe(true);
  });

  test('official SEP Reverse validates business-level fields', async () => {
    expect(process.env.SEP_SANDBOX_ALLOW_REVERSE).toBe('true');
    const reference = requiredEnvironment('SEP_SANDBOX_REVERSE_REF_NUM');
    const response = await client.reverseTransaction({
      RefNum: reference,
      TerminalNumber: config.terminalNumber!,
    });
    expect(typeof response.Success).toBe('boolean');
    expect(Number.isInteger(response.ResultCode)).toBe(true);
    expect(typeof response.ResultDescription).toBe('string');
  });
});

function requiredEnvironment(key: string): string {
  const value = process.env[key]?.trim();
  if (!value) throw new Error(`${key} is required for the official SEP sandbox gate.`);
  return value;
}
