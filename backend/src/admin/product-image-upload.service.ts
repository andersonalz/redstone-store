import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  PayloadTooLargeException,
} from '@nestjs/common';
import busboy = require('busboy');
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { finished } from 'node:stream/promises';
import type { Request } from 'express';
import { AuditService } from '../audit/audit.service';
import type { RequestTrace } from '../common/logging/request-context';

const MAX_FILES = 5;
const MAX_FILE_SIZE = 5 * 1024 * 1024;

const imageTypes = {
  'image/jpeg': { extension: 'jpg', valid: (bytes: Buffer) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
  'image/png': { extension: 'png', valid: (bytes: Buffer) => bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  'image/webp': { extension: 'webp', valid: (bytes: Buffer) => bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP' },
  'image/gif': { extension: 'gif', valid: (bytes: Buffer) => bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('ascii')) },
} as const;

type ImageMimeType = keyof typeof imageTypes;

export type ProductImageUpload = {
  url: string;
  filename: string;
  mimeType: ImageMimeType;
  size: number;
};

type UploadFailure = {
  code: 'UPLOAD_FILE_TYPE_INVALID' | 'UPLOAD_FILE_TOO_LARGE' | 'UPLOAD_MULTIPART_INVALID' | 'UPLOAD_STORAGE_FAILED';
  message: string;
};

@Injectable()
export class ProductImageUploadService {
  constructor(private readonly audit: AuditService) {}

  async upload(
    request: Request,
    actorUserId: string,
    trace: RequestTrace,
  ): Promise<{ uploads: ProductImageUpload[] }> {
    const contentType = request.header('content-type');
    if (!contentType?.toLowerCase().startsWith('multipart/form-data')) {
      throw new BadRequestException({
        code: 'UPLOAD_MULTIPART_REQUIRED',
        error: 'فایل‌ها باید با فرم multipart ارسال شوند.',
      });
    }

    const directory = resolve(process.cwd(), 'upload', 'products');
    await mkdir(directory, { recursive: true });

    try {
      const uploads = await parseProductImages(request, directory);
      await this.audit.record({
        actorUserId,
        action: 'product.images_uploaded',
        entityType: 'inventory',
        entityId: uploads.map((upload) => upload.filename).join(','),
        trace,
        details: { count: uploads.length, mimeTypes: uploads.map((upload) => upload.mimeType) },
      });
      return { uploads };
    } catch (error) {
      if (isUploadFailure(error)) {
        if (error.code === 'UPLOAD_FILE_TOO_LARGE') {
          throw new PayloadTooLargeException({ code: error.code, error: error.message });
        }
        if (error.code === 'UPLOAD_STORAGE_FAILED') {
          throw new InternalServerErrorException({ code: error.code, error: error.message });
        }
        throw new BadRequestException({ code: error.code, error: error.message });
      }
      throw error;
    }
  }
}

async function parseProductImages(request: Request, directory: string): Promise<ProductImageUpload[]> {
  return new Promise((resolveUploads, rejectUploads) => {
    let parser: ReturnType<typeof busboy>;
    try {
      parser = busboy({
        headers: request.headers,
        limits: { files: MAX_FILES, fileSize: MAX_FILE_SIZE, fields: 0, parts: MAX_FILES },
      });
    } catch {
      rejectUploads(failure('UPLOAD_MULTIPART_INVALID', 'فرم آپلود معتبر نیست.'));
      return;
    }

    const uploads: ProductImageUpload[] = [];
    const storedPaths: string[] = [];
    const pending: Promise<void>[] = [];
    let uploadError: UploadFailure | undefined;

    const fail = (error: UploadFailure) => {
      uploadError ??= error;
    };

    parser.on('file', (fieldName, stream, info) => {
      if (fieldName !== 'files') {
        fail(failure('UPLOAD_MULTIPART_INVALID', 'نام فیلد فایل معتبر نیست.'));
        stream.resume();
        return;
      }
      const mimeType = info.mimeType;
      if (!isImageMimeType(mimeType)) {
        fail(failure('UPLOAD_FILE_TYPE_INVALID', 'فقط تصاویر JPEG، PNG، WebP و GIF قابل آپلود هستند.'));
        stream.resume();
        return;
      }

      const filename = `${randomUUID()}.${imageTypes[mimeType].extension}`;
      const absolutePath = resolve(directory, filename);
      const output = createWriteStream(absolutePath, { flags: 'wx', mode: 0o640 });
      storedPaths.push(absolutePath);
      const signatureChunks: Buffer[] = [];
      let signatureLength = 0;
      let size = 0;
      let sizeLimited = false;

      stream.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (signatureLength < 12) {
          const sample = chunk.subarray(0, Math.min(chunk.length, 12 - signatureLength));
          signatureChunks.push(sample);
          signatureLength += sample.length;
        }
      });
      stream.on('limit', () => {
        sizeLimited = true;
      });
      stream.pipe(output);

      pending.push(
        finished(output)
          .then(async () => {
            const signature = Buffer.concat(signatureChunks);
            if (sizeLimited || stream.truncated) {
              fail(failure('UPLOAD_FILE_TOO_LARGE', `حجم هر تصویر نباید بیشتر از ${MAX_FILE_SIZE / 1024 / 1024} مگابایت باشد.`));
              return;
            }
            if (!imageTypes[mimeType].valid(signature)) {
              fail(failure('UPLOAD_FILE_TYPE_INVALID', 'محتوای فایل با فرمت تصویر انتخاب‌شده مطابقت ندارد.'));
              return;
            }
            uploads.push({ url: `/upload/products/${filename}`, filename, mimeType, size });
          })
          .catch(() => {
            fail(failure('UPLOAD_STORAGE_FAILED', 'ذخیره فایل روی سرور انجام نشد.'));
          }),
      );
    });

    parser.on('filesLimit', () => fail(failure('UPLOAD_MULTIPART_INVALID', `حداکثر ${MAX_FILES} تصویر را هم‌زمان انتخاب کنید.`)));
    parser.on('partsLimit', () => fail(failure('UPLOAD_MULTIPART_INVALID', 'تعداد بخش‌های فرم آپلود معتبر نیست.')));
    parser.on('error', () => fail(failure('UPLOAD_MULTIPART_INVALID', 'خواندن فایل‌های ارسالی ناموفق بود.')));
    parser.on('close', () => {
      void Promise.all(pending).then(async () => {
        if (uploads.length === 0 && !uploadError) {
          uploadError = failure('UPLOAD_MULTIPART_INVALID', 'حداقل یک تصویر انتخاب کنید.');
        }
        if (uploadError) {
          await Promise.all(storedPaths.map((path) => rm(path, { force: true })));
          rejectUploads(uploadError);
          return;
        }
        resolveUploads(uploads);
      });
    });

    request.pipe(parser);
  });
}

function isImageMimeType(value: string): value is ImageMimeType {
  return value in imageTypes;
}

function failure(code: UploadFailure['code'], message: string): UploadFailure {
  return { code, message };
}

function isUploadFailure(value: unknown): value is UploadFailure {
  return typeof value === 'object' && value !== null && 'code' in value && 'message' in value;
}
