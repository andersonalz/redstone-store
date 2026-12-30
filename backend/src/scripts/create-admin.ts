import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import * as bcrypt from 'bcrypt';
import type { DataSource } from 'typeorm';
import dataSource from '../data-source';
import { User, UserRole } from '../entities/entities';

export type CreateAdminInput = {
  email: string;
  fullName: string;
  password: string;
};

export function validateAdminPassword(password: string): string[] {
  const errors: string[] = [];
  if (password.length < 12) errors.push('رمز مدیر باید حداقل ۱۲ کاراکتر باشد.');
  if (!/[a-z]/.test(password)) errors.push('رمز مدیر باید حرف کوچک انگلیسی داشته باشد.');
  if (!/[A-Z]/.test(password)) errors.push('رمز مدیر باید حرف بزرگ انگلیسی داشته باشد.');
  if (!/\d/.test(password)) errors.push('رمز مدیر باید عدد داشته باشد.');
  return errors;
}

export async function createAdmin(
  connection: DataSource,
  input: CreateAdminInput,
): Promise<{ id: string; email: string; fullName: string; role: UserRole }> {
  const email = input.email.trim().toLowerCase();
  const fullName = input.fullName.trim();
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    throw new Error('ایمیل مدیر معتبر نیست.');
  }
  if (fullName.length < 2) {
    throw new Error('نام مدیر باید حداقل دو کاراکتر باشد.');
  }
  const passwordErrors = validateAdminPassword(input.password);
  if (passwordErrors.length > 0) {
    throw new Error(passwordErrors.join(' '));
  }

  return connection.transaction(async (manager) => {
    const existing = await manager.findOne(User, { where: { email } });
    if (existing) {
      throw new Error('کاربری با این ایمیل از قبل وجود دارد.');
    }

    const user = manager.create(User, {
      email,
      fullName,
      phone: null,
      passwordHash: await bcrypt.hash(input.password, 12),
      role: UserRole.ADMIN,
      status: 'active',
    });
    const saved = await manager.save(User, user);
    return {
      id: saved.id,
      email: saved.email,
      fullName: saved.fullName,
      role: saved.role,
    };
  });
}

function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = process.argv.find((value) => value.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

async function hiddenPassword(prompt: string): Promise<string> {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Error(
      'در اجرای غیرتعاملی، رمز را فقط از طریق متغیر ADMIN_PASSWORD ارسال کنید.',
    );
  }

  return new Promise<string>((resolve, reject) => {
    let value = '';
    const wasRaw = stdin.isRaw;
    const finish = () => {
      stdin.off('data', onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
      stdout.write('\n');
    };
    const onData = (chunk: Buffer | string) => {
      for (const character of String(chunk)) {
        if (character === '\u0003') {
          finish();
          reject(new Error('عملیات لغو شد.'));
          return;
        }
        if (character === '\r' || character === '\n') {
          finish();
          resolve(value);
          return;
        }
        if (character === '\u007f' || character === '\b') {
          if (value.length > 0) {
            value = value.slice(0, -1);
            stdout.write('\b \b');
          }
          continue;
        }
        if (character >= ' ') {
          value += character;
          stdout.write('*');
        }
      }
    };

    stdout.write(prompt);
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

async function main(): Promise<void> {
  const prompt = createInterface({ input: stdin, output: stdout });
  try {
    const email =
      argument('email') ??
      process.env.ADMIN_EMAIL ??
      (await prompt.question('ایمیل مدیر: '));
    const fullName =
      argument('name') ??
      process.env.ADMIN_NAME ??
      (await prompt.question('نام مدیر [مدیر رداستون]: ')) ??
      'مدیر رداستون';
    const passwordFromEnvironment = process.env.ADMIN_PASSWORD;
    delete process.env.ADMIN_PASSWORD;
    prompt.close();
    const password =
      passwordFromEnvironment ?? (await hiddenPassword('رمز مدیر: '));

    await dataSource.initialize();
    const result = await createAdmin(dataSource, {
      email,
      fullName: fullName.trim() || 'مدیر رداستون',
      password,
    });
    stdout.write(
      `مدیر ساخته شد: ${result.email} (${result.id})\n`,
    );
  } finally {
    prompt.close();
    if (dataSource.isInitialized) await dataSource.destroy();
  }
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'ساخت مدیر ناموفق بود.';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
