import type { INestApplication } from '@nestjs/common';
import { getCorsOptions } from './config/cors';
import { MongoExceptionFilter } from './common/mongo-exception.filter';

/** HTTP setup shared by the server (main.ts) and the end-to-end tests. */
export function configureApp(app: INestApplication): INestApplication {
  app.setGlobalPrefix('api');
  app.enableCors(getCorsOptions());
  app.useGlobalFilters(new MongoExceptionFilter());
  return app;
}
