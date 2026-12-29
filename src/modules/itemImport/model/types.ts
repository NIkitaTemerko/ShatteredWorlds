/** Все доступные типы предметов для импорта */
export const IMPORT_ITEM_TYPES = [
  'consumable',
  'ability',
  'spell',
  'equipment',
  'resource',
] as const;
export type ShwItemType = (typeof IMPORT_ITEM_TYPES)[number];

export interface ItemCore {
  baseId: string;
  type: ShwItemType;
  name: string;
  img?: string;
  system: Record<string, unknown>;
  effects?: unknown[];
  flags?: Record<string, unknown>;
  pendingLinks?: unknown;
}

export interface ValidationError {
  index: number;
  baseId?: string;
  message: string;
}

export interface ValidationReport {
  valid: boolean;
  errors: ValidationError[];
  duplicates: string[];
}

export interface ImportResult {
  itemId: string;
  baseId: string;
  status: 'created' | 'updated' | 'skipped';
  error?: string;
}

export interface ImportReport {
  dryRun: boolean;
  total: number;
  created: number;
  updated: number;
  skipped: number;
  errors: number;
  results: ImportResult[];
}
