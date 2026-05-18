import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';

export function parseBody<O, D extends z.ZodTypeDef, I>(schema: z.ZodType<O, D, I>, body: unknown): O {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new BadRequestException({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request body',
        fields: result.error.flatten().fieldErrors,
      },
    });
  }
  return result.data;
}
