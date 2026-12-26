import type { PhysicalStorageUsage } from "../src/retention/storage-budget.js";

export function storageUsage(
  overrides: Partial<PhysicalStorageUsage> = {},
): PhysicalStorageUsage {
  return {
    databaseBytes: 100,
    walBytes: 20,
    shmBytes: 10,
    temporaryBytes: 5,
    dataDirectoryOtherBytes: 0,
    totalBytes: 135,
    freeBytes: 10 * 1024 ** 3,
    ...overrides,
  };
}
