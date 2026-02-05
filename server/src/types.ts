import { z } from "zod";

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1)
});

export const CreateOrderSchema = z.object({
  lastName: z.string().min(1),
  firstName: z.string().min(1),
  phoneNumber: z.string().min(3),

  chassisNumber: z.string().min(1),
  vehicleModel: z.string().min(1),

  paymentAmount: z.number(),
  paymentDate: z.string(), // ISO

  deliveryStatus: z.enum(["not-delivered","delivered"]),
  appointmentDate: z.string(), // ISO
  serviceStatus: z.enum(["not-serviced","partially-serviced","serviced"]),

  observations: z.string().optional(),
  orderedAccessories: z.array(z.object({
    name: z.string(),
    quantity: z.number().int().positive()
  })).optional()
});

export const UpdateOrderSchema = z.object({
  deliveryStatus: z.enum(["not-delivered","delivered"]).optional(),
  serviceStatus: z.enum(["not-serviced","partially-serviced","serviced"]).optional(),
  observations: z.string().nullable().optional(),
  remarks: z.string().nullable().optional()
});
