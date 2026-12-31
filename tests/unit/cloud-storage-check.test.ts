import { describe, expect, it } from "vitest";

import { checkBucket, type BucketProbe } from "@/lib/firebase/object-store";

const probe = (over: Partial<BucketProbe> = {}): BucketProbe => ({
  name: "bucket-1",
  exists: async () => [true],
  publicMembers: async () => ["serviceAccount:x@y.iam.gserviceaccount.com"],
  canSign: async () => undefined,
  ...over,
});

describe("Cloud Storage health check", () => {
  it("passes a private bucket that can sign", async () => {
    expect(await checkBucket(probe())).toEqual({ bucket: "bucket-1", problem: null });
  });
  it("reports a missing bucket", async () => {
    expect((await checkBucket(probe({ exists: async () => [false] }))).problem).toBe("missing_bucket");
  });
  it("reports a refused server and an unreachable service differently", async () => {
    expect((await checkBucket(probe({ exists: async () => { throw new Error("403 Forbidden"); } }))).problem).toBe("bad_key");
    expect((await checkBucket(probe({ exists: async () => { throw new Error("socket hang up"); } }))).problem).toBe("unreachable");
  });
  it("reports a public bucket", async () => {
    expect((await checkBucket(probe({ publicMembers: async () => ["allUsers"] }))).problem).toBe("public_bucket");
    expect((await checkBucket(probe({ publicMembers: async () => ["allAuthenticatedUsers"] }))).problem).toBe("public_bucket");
  });
  it("reports links that cannot be signed (the Token Creator role is missing)", async () => {
    expect((await checkBucket(probe({ canSign: async () => { throw new Error("iam.serviceAccounts.signBlob denied"); } }))).problem).toBe("cannot_sign");
  });
  it("does not call a bucket public just because its policy could not be read", async () => {
    expect((await checkBucket(probe({ publicMembers: async () => { throw new Error("no access"); } }))).problem).toBeNull();
  });
});
