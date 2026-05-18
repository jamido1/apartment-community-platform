import { z } from 'zod';

export const CreatePropertySchema = z.object({
  name: z.string().min(1).max(200),
  address: z.string().min(1),
  city: z.string().min(1),
  state: z.string().min(1),
  postalCode: z.string().min(1),
  country: z.string().default('US'),
  timezone: z.string().default('America/New_York'),
});

export const UpdatePropertySchema = CreatePropertySchema.partial();

export const CreateUnitSchema = z.object({
  unitNumber: z.string().min(1),
  beds: z.number().int().min(0),
  baths: z.number().min(0).max(99.9),
  squareFeet: z.number().int().min(1).optional(),
  buildingId: z.string().uuid().optional(),
});

export const CsvUnitRowSchema = z.object({
  unit_number: z.string().min(1, 'unit_number is required'),
  beds: z.coerce.number({ invalid_type_error: 'beds must be a number' }).int().min(0),
  baths: z.coerce.number({ invalid_type_error: 'baths must be a number' }).min(0).max(99.9),
  square_feet: z
    .union([z.coerce.number().int().min(1), z.literal('')])
    .optional()
    .transform((v) => (v === '' || v === undefined ? undefined : Number(v))),
  building_id: z
    .union([z.string().uuid(), z.literal('')])
    .optional()
    .transform((v) => (v === '' || v === undefined ? undefined : v)),
});

export type CreatePropertyDto = z.infer<typeof CreatePropertySchema>;
export type UpdatePropertyDto = z.infer<typeof UpdatePropertySchema>;
export type CreateUnitDto = z.infer<typeof CreateUnitSchema>;
