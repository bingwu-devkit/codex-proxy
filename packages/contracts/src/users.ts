import * as z from 'zod';

export const userFiltersSchema = z.object({
  page: z.number().int().positive().optional(),
  limit: z.number().int().positive().max(100).optional(),
  roles: z.string().optional(),
  search: z.string().optional(),
  sort: z.string().optional()
});

export const userSchema = z.object({
  first_name: z.string().min(2, 'First name must be at least 2 characters'),
  last_name: z.string().min(2, 'Last name must be at least 2 characters'),
  email: z.email('Please enter a valid email'),
  phone: z.string().min(1, 'Phone number is required'),
  role: z.string().min(1, 'Please select a role'),
  status: z.string().min(1, 'Please select a status')
});

export const userIdSchema = z.number().int();
export const userUpdateSchema = z.object({ id: userIdSchema, values: userSchema });

export type User = {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  status: string;
  role: string;
  created_at: string;
  updated_at: string;
};

export type UserFilters = z.infer<typeof userFiltersSchema>;

export type UsersResponse = {
  success: boolean;
  time: string;
  message: string;
  total_users: number;
  offset: number;
  limit: number;
  users: User[];
};

export type UserMutationPayload = z.infer<typeof userSchema>;
export type UserFormValues = UserMutationPayload;
