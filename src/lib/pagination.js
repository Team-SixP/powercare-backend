// Page / pageSize query parameters and the meta block for paginated lists.
import { z } from 'zod';

export const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

/** @param {{ page: number, pageSize: number }} q */
export const toSkipTake = ({ page, pageSize }) => ({ skip: (page - 1) * pageSize, take: pageSize });

/**
 * @param {{ page: number, pageSize: number }} q
 * @param {number} total
 */
export const toPageMeta = ({ page, pageSize }, total) => ({
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
});
