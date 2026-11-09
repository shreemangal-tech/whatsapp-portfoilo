import { WHATSAPP_LIST_MAX_ROWS } from '../whatsapp/outbound/outbound-message.types.js';

export interface PaginatedListPage<T> {
  hasNext: boolean;
  hasPrevious: boolean;
  items: T[];
  nextOffset: number | null;
  offset: number;
  previousOffset: number | null;
}

export function pageOffset(value: string | undefined): number {
  const offset = Number(value);
  return Number.isSafeInteger(offset) && offset >= 0 ? offset : 0;
}

export function paginateList<T>(
  items: readonly T[],
  requestedOffset = 0,
  maxRows = WHATSAPP_LIST_MAX_ROWS,
): PaginatedListPage<T> {
  if (!Number.isSafeInteger(maxRows) || maxRows < 2) {
    throw new Error('A paginated WhatsApp list needs at least two rows.');
  }
  const offset =
    Number.isSafeInteger(requestedOffset) &&
    requestedOffset >= 0 &&
    requestedOffset < items.length
      ? requestedOffset
      : 0;
  const hasPrevious = offset > 0;
  const maximumItems = maxRows - (hasPrevious ? 1 : 0);
  const hasNext = items.length - offset > maximumItems;
  const itemCapacity = maximumItems - (hasNext ? 1 : 0);
  const pageItems = items.slice(offset, offset + itemCapacity);
  return {
    hasNext,
    hasPrevious,
    items: pageItems,
    nextOffset: hasNext ? offset + pageItems.length : null,
    offset,
    previousOffset: hasPrevious ? previousPageOffset(offset, maxRows) : null,
  };
}

export function paginateWindow<T>(
  itemsFromOffset: readonly T[],
  offset: number,
  total: number,
  maxRows = WHATSAPP_LIST_MAX_ROWS,
): PaginatedListPage<T> {
  if (!Number.isSafeInteger(maxRows) || maxRows < 2) {
    throw new Error('A paginated WhatsApp list needs at least two rows.');
  }
  const hasPrevious = offset > 0;
  const maximumItems = maxRows - (hasPrevious ? 1 : 0);
  const hasNext = total - offset > maximumItems;
  const itemCapacity = maximumItems - (hasNext ? 1 : 0);
  const items = itemsFromOffset.slice(0, itemCapacity);
  return {
    hasNext,
    hasPrevious,
    items,
    nextOffset: hasNext ? offset + items.length : null,
    offset,
    previousOffset: hasPrevious ? previousPageOffset(offset, maxRows) : null,
  };
}

export function previousPageOffset(offset: number, maxRows = 10): number {
  return offset <= maxRows - 1
    ? 0
    : Math.max(maxRows - 1, offset - (maxRows - 2));
}

export function clipListText(value: string, maximumLength: number): string {
  if (value.length <= maximumLength) return value;
  if (maximumLength <= 1) return value.slice(0, maximumLength);
  return `${value.slice(0, maximumLength - 1)}…`;
}
