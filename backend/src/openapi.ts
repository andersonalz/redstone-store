import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import type { INestApplication } from '@nestjs/common';

export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Redstone API')
    .setDescription('Canonical HTTP contract for the Redstone storefront and admin clients.')
    .setVersion('1.0.0')
    .addCookieAuth('redstone_session', {
      type: 'apiKey',
      in: 'cookie',
      name: 'redstone_session',
    })
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: 'X-CSRF-Token',
        description: 'Required for POST, PUT, PATCH and DELETE requests.',
      },
      'csrf',
    )
    .build();

  return SwaggerModule.createDocument(app, config);
}
