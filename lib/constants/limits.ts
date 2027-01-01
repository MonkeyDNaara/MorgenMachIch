/**
 * Body limit of the backup import (`PUT /api/v1/backup`, #460 / #544), shared by the server
 * and the import screen (#553), which refuses a bigger file before sending it.
 */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

/** Rows a training file may have to be imported (#636); its size limit is `MAX_IMPORT_BYTES`. */
export const TRAINING_IMPORT_MAX = { trainings: 500, exercises: 500, workouts: 5_000 } as const;
