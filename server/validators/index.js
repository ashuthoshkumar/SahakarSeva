import { z } from 'zod';

export const registerSchema = z.object({
  name: z.string().trim().min(3).max(120),
  phone: z.string().trim().min(10).max(20),
  email: z.string().trim().email().max(160).optional().or(z.literal('')),
  password: z.string().min(8).max(128),
  role: z.enum(['customer', 'worker']).default('customer'),
  aadhaarNo: z.string().trim().optional(),
  societyId: z.string().trim().optional(),
  category: z.string().trim().max(50).optional(),
  hourlyRate: z.coerce.number().finite().optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  sosPin: z.string().regex(/^\d{4,6}$/).optional()
}).strict();

export const loginSchema = z.object({
  loginInput: z.string().trim().min(3).max(160),
  password: z.string().min(1).max(128)
}).strict();

export const refreshSchema = z.object({
  refreshToken: z.string().min(16).max(256)
}).strict();

export const otpRequestSchema = z.object({
  phone: z.string().trim().min(10).max(20)
}).strict();

export const otpVerifySchema = z.object({
  phone: z.string().trim().min(10).max(20),
  otp: z.string().regex(/^\d{6}$/)
}).strict();

export const sosPinSchema = z.object({
  pin: z.string().regex(/^\d{4,6}$/)
}).strict();

export const createBookingSchema = z.object({
  workerId: z.string().trim().min(1).optional(),
  category: z.string().trim().min(1).max(60).optional(),
  address: z.string().trim().min(3).max(300),
  scheduledTime: z.string().trim().max(80).optional(),
  isEmergency: z.boolean().optional(),
  hours: z.coerce.number().finite().positive().max(24).default(2),
  customerLat: z.coerce.number().min(-90).max(90).optional(),
  customerLng: z.coerce.number().min(-180).max(180).optional()
}).strict();

export const photoSchema = z.object({
  photo: z.string().min(16).max(8_000_000)
}).strict();

export const cancelBookingSchema = z.object({
  reason: z.string().trim().min(2).max(400).default('Cancelled by user')
}).strict();

export const ratingSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  comment: z.string().trim().max(500).optional().default('')
}).strict();

export const complaintCreateSchema = z.object({
  bookingId: z.string().trim().optional(),
  workerId: z.string().trim().optional(),
  category: z.string().trim().min(2).max(80),
  priority: z.enum(['Low', 'Medium', 'High', 'Critical']).default('Medium'),
  summary: z.string().trim().min(5).max(1000)
}).strict();

export const complaintResolveSchema = z.object({
  status: z.enum(['Open', 'In Review', 'Escalated', 'Resolved']),
  response: z.string().trim().max(1000).optional().default('')
}).strict();

export const sosCreateSchema = z.object({
  incidentType: z.string().trim().min(2).max(120).optional(),
  reason: z.string().trim().min(2).max(240).optional(),
  location: z.string().trim().max(300).optional(),
  customerAddress: z.string().trim().max(300).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional()
}).strict();

export const sosResolveSchema = z.object({
  pin: z.string().regex(/^\d{4,6}$/).optional()
}).strict();

export const validateBody = (schema) => (req, res, next) => {
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: 'Validation failed',
      details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    });
  }
  req.validatedBody = parsed.data;
  next();
};
