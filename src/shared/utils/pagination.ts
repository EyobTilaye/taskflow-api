import { PaginatedResponse } from '../types';

/**
 * Single pagination envelope for every list endpoint:
 *
 * { items: T[], pagination: { page, limit, total, totalPages, hasNext, hasPrev } }
 */
export const buildPaginatedResponse = <T>(
  items: T[],
  total: number,
  page: number,
  limit: number,
): PaginatedResponse<T> => {
  const totalPages = Math.ceil(total / limit);

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    },
  };
};
