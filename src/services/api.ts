import { Employee, ServiceCatalogItem, ProductCatalogItem, TransactionEntry } from '../types';

export interface SalonSyncPayload {
  employees: Employee[];
  services: ServiceCatalogItem[];
  products: ProductCatalogItem[];
  transactions: TransactionEntry[];
  updatedAt: string;
  forceClear?: boolean;
}

export interface SaveServerResponse {
  ok: boolean;
  skippedEmptyOverwrite?: boolean;
  existing?: SalonSyncPayload;
}

/**
 * Fetches the shared salon database from the server if available
 */
export async function fetchServerData(): Promise<SalonSyncPayload | null> {
  try {
    const res = await fetch('/api/data', {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (
      data &&
      Array.isArray(data.employees) &&
      Array.isArray(data.services) &&
      Array.isArray(data.products) &&
      Array.isArray(data.transactions)
    ) {
      return data as SalonSyncPayload;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Saves the shared salon database to the server so all devices share the same data
 */
export async function saveServerData(payload: SalonSyncPayload): Promise<SaveServerResponse> {
  try {
    const res = await fetch('/api/data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return { ok: false };
    const json = await res.json();
    return {
      ok: Boolean(json.success),
      skippedEmptyOverwrite: Boolean(json.skippedEmptyOverwrite),
      existing: json.existing,
    };
  } catch {
    return { ok: false };
  }
}
