/**
 * Body limit of the backup import (`PUT /api/v1/backup`, #460 / #544), shared by the server
 * and the import screen (#553), which refuses a bigger file before sending it.
 */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
