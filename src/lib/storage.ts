// What the administrator's health page reports about file storage.

export type StorageProblem = "missing_bucket" | "bad_key" | "unreachable";

export type BucketCheck = {
  bucket: string;
  problem: StorageProblem | "public_bucket" | "cannot_sign" | null;
};
