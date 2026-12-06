import { z } from 'zod';

// Intent IDs and labels adapted from local prototype src/schema.ts at c4d79c1.
export const handoverIntentLabels = Object.freeze({
  internal_use: 'Giao để quản lý/sử dụng; không thể hiện chuyển quyền sở hữu',
  temporary_loan: 'Giao tạm thời; có thỏa thuận về thời hạn hoặc việc hoàn trả',
  ownership_transfer: 'Giao kèm thỏa thuận về chuyển quyền sở hữu',
});

export const handoverIntentSchema = z.enum(['internal_use', 'temporary_loan', 'ownership_transfer']);
