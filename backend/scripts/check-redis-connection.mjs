import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import process from 'node:process';

class RedisConnection {
  static connect(options) {
    return new Promise((resolve, reject) => {
      const socket = options.secure
        ? tls.connect({ host: options.host, port: options.port })
        : net.createConnection({ host: options.host, port: options.port });
      const connection = new RedisConnection(socket, options.timeoutMs);
      const connectTimer = setTimeout(() => {
        socket.destroy();
        reject(
          new Error(
            `Could not connect to Redis at ${options.host}:${options.port} within ${options.timeoutMs} ms.`,
          ),
        );
      }, options.timeoutMs);
      const onError = (error) => {
        clearTimeout(connectTimer);
        socket.removeListener('connect', onConnect);
        socket.removeListener('secureConnect', onConnect);
        reject(
          new Error(
            `Could not connect to Redis at ${options.host}:${options.port}: ${error.message}`,
          ),
        );
      };
      const onConnect = () => {
        clearTimeout(connectTimer);
        socket.removeListener('error', onError);
        socket.on('error', (error) => connection.failAll(error));
        resolve(connection);
      };
      socket.once('error', onError);
      socket.once(options.secure ? 'secureConnect' : 'connect', onConnect);
    });
  }

  constructor(socket, timeoutMs) {
    this.socket = socket;
    this.timeoutMs = timeoutMs;
    this.buffer = Buffer.alloc(0);
    this.pending = [];
    socket.on('data', (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drain();
    });
    socket.setTimeout(timeoutMs, () => {
      this.failAll(new Error(`Redis operation timed out after ${timeoutMs} ms.`));
      socket.destroy();
    });
  }

  command(parts) {
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.socket.write(encodeCommand(parts));
    });
  }

  drain() {
    while (this.pending.length > 0) {
      const parsed = parseResponse(this.buffer, 0);
      if (!parsed) return;
      this.buffer = this.buffer.subarray(parsed.offset);
      const pending = this.pending.shift();
      if (parsed.error) pending.reject(parsed.error);
      else pending.resolve(parsed.value);
    }
  }

  failAll(error) {
    while (this.pending.length > 0) {
      this.pending.shift().reject(error);
    }
  }

  close() {
    this.socket.end();
    this.socket.destroy();
  }
}

function encodeCommand(parts) {
  const encoded = [`*${parts.length}\r\n`];
  for (const part of parts) {
    const value = Buffer.from(String(part));
    encoded.push(`$${value.length}\r\n`, value, '\r\n');
  }
  return Buffer.concat(
    encoded.map((part) => (Buffer.isBuffer(part) ? part : Buffer.from(part))),
  );
}

function parseResponse(buffer, start) {
  if (buffer.length <= start) return null;
  const marker = String.fromCharCode(buffer[start]);
  const line = readLine(buffer, start + 1);

  if (marker === '+' || marker === '-' || marker === ':') {
    if (!line) return null;
    if (marker === '-') {
      return {
        error: new Error(`Redis error: ${line.text}`),
        offset: line.offset,
      };
    }
    return {
      value: marker === ':' ? Number(line.text) : line.text,
      offset: line.offset,
    };
  }

  if (marker === '$') {
    if (!line) return null;
    const length = Number(line.text);
    if (length === -1) return { value: null, offset: line.offset };
    const end = line.offset + length;
    if (buffer.length < end + 2) return null;
    return {
      value: buffer.subarray(line.offset, end).toString('utf8'),
      offset: end + 2,
    };
  }

  if (marker === '*') {
    if (!line) return null;
    const count = Number(line.text);
    if (count === -1) return { value: null, offset: line.offset };
    const values = [];
    let offset = line.offset;
    for (let index = 0; index < count; index += 1) {
      const item = parseResponse(buffer, offset);
      if (!item) return null;
      if (item.error) return item;
      values.push(item.value);
      offset = item.offset;
    }
    return { value: values, offset };
  }

  throw new Error(`Unsupported Redis RESP marker: ${marker}`);
}

function readLine(buffer, start) {
  for (let index = start; index < buffer.length - 1; index += 1) {
    if (buffer[index] === 13 && buffer[index + 1] === 10) {
      return {
        text: buffer.subarray(start, index).toString('utf8'),
        offset: index + 2,
      };
    }
  }
  return null;
}

function assertOk(value, operation) {
  if (value !== 'OK') {
    throw new Error(`${operation} returned ${JSON.stringify(value)} instead of OK.`);
  }
}

async function main() {
  const rawUrl =
    process.env.TEST_REDIS_URL?.trim() || process.env.REDIS_URL?.trim();
  if (!rawUrl) {
    throw new Error('TEST_REDIS_URL or REDIS_URL is required.');
  }

  const redisUrl = new URL(rawUrl);
  if (redisUrl.protocol !== 'redis:' && redisUrl.protocol !== 'rediss:') {
    throw new Error('Redis URL must use redis:// or rediss://.');
  }

  const host = redisUrl.hostname || '127.0.0.1';
  const port = Number(
    redisUrl.port || (redisUrl.protocol === 'rediss:' ? 6380 : 6379),
  );
  const databaseText = redisUrl.pathname.replace(/^\//, '') || '0';
  const database = Number(databaseText);
  if (!Number.isInteger(database) || database < 0) {
    throw new Error(`Redis database index is invalid: ${databaseText}`);
  }

  const username = decodeURIComponent(redisUrl.username || '');
  const password = decodeURIComponent(redisUrl.password || '');
  const timeoutMs = Number(process.env.REDIS_CONNECT_TIMEOUT_MS || 5000);
  const key = `redstone:task25:local-check:${randomUUID()}`;
  const expectedValue = randomUUID();
  let client;

  try {
    client = await RedisConnection.connect({
      host,
      port,
      secure: redisUrl.protocol === 'rediss:',
      timeoutMs,
    });

    if (password) {
      const authResponse = username
        ? await client.command(['AUTH', username, password])
        : await client.command(['AUTH', password]);
      assertOk(authResponse, 'AUTH');
    }

    if (database !== 0) {
      assertOk(await client.command(['SELECT', String(database)]), 'SELECT');
    }

    const pong = await client.command(['PING']);
    if (pong !== 'PONG') {
      throw new Error(`PING returned ${JSON.stringify(pong)} instead of PONG.`);
    }

    assertOk(
      await client.command(['SET', key, expectedValue, 'EX', '30']),
      'SET',
    );
    const stored = await client.command(['GET', key]);
    if (stored !== expectedValue) {
      throw new Error('Redis SET/GET round-trip returned an unexpected value.');
    }
    await client.command(['DEL', key]);

    console.log(
      `Local Redis connectivity test passed (${host}:${port}, database ${database}).`,
    );
  } finally {
    client?.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : 'Redis connectivity test failed.',
  );
  process.exitCode = 1;
}
