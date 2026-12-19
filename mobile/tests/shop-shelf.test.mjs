import test from "node:test";
import assert from "node:assert/strict";
import { readCachePolicy, invalidationTargets } from "../src/lib/request-policy.ts";

test("a brief return can reuse the shop directory, but never a price, search, cart or order response", () => {
  const page = "/v1/student/store?page=1&view=shops";
  assert.deepEqual(readCachePolicy(page), { freshMs: 5000, retainMs: 5000 });
  for (const path of [
    page + "&q=Book",
    page + "&includeIds=sample",
    "/v1/student/store?page=1&vendor=sample",
    "/v1/student/store/order-quotes",
    "/v1/student/orders",
  ]) {
    assert.deepEqual(readCachePolicy(path), { freshMs: 0, retainMs: 0 });
  }
  for (const changed of ["/v1/people/person/block", "/v1/agents/products"]) {
    assert.ok(invalidationTargets(changed).includes("/v1/student/store"));
  }
});
