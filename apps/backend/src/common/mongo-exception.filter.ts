import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import { Error as MongooseError } from 'mongoose';

/**
 * Invalid ids or values that reach Mongoose (a CastError or a schema
 * ValidationError) are the client's mistake: answer 400 with the reason
 * instead of a 500.
 */
@Catch(MongooseError.CastError, MongooseError.ValidationError)
export class MongoExceptionFilter implements ExceptionFilter {
  catch(
    error: MongooseError.CastError | MongooseError.ValidationError,
    host: ArgumentsHost,
  ) {
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;
    const message =
      error instanceof MongooseError.ValidationError
        ? Object.values(error.errors).map((e) => e.message)
        : `Invalid ${error.path}`;
    res.status(HttpStatus.BAD_REQUEST).json({
      statusCode: HttpStatus.BAD_REQUEST,
      message,
      error: 'Bad Request',
    });
  }
}
