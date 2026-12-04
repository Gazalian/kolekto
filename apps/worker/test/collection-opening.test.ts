import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  COLLECTION_OPENING_BATCH,
  collectionOpeningAllowed,
  collectionOpeningLogLine,
  openDueCollectionPeriods,
  openDueScheduledCollections,
  periodOpeningAllowed,
  periodOpeningLogLine,
} from "../src/collection-opening.ts";

type Recorded = { text: string; values: unknown[] };

function fakeSql(answer: (text: string) => unknown[]) {
  const log: Recorded[] = [];
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join("?").replace(/\s+/g, " ").trim();
    log.push({ text, values });
    return answer(text);
  }) as unknown as Parameters<typeof collectionOpeningAllowed>[0];
  return { sql, log };
}

describe("collectionOpeningAllowed", () => {
  it("runs only where the function exists and this role may execute it", async () => {
    assert.deepEqual(await collectionOpeningAllowed(fakeSql(() => [{ ok: true }]).sql), { enabled: true });
    assert.deepEqual(await collectionOpeningAllowed(fakeSql(() => [{ ok: false }]).sql), {
      enabled: false,
      reason: "open_due_scheduled_collections_missing_or_not_executable",
    });
    assert.deepEqual(await collectionOpeningAllowed(fakeSql(() => []).sql), {
      enabled: false,
      reason: "open_due_scheduled_collections_missing_or_not_executable",
    });
  });

  it("probes by exact signature, so a missing function is not an error", async () => {
    const { sql, log } = fakeSql(() => [{ ok: true }]);
    await collectionOpeningAllowed(sql);
    assert.match(log[0]!.text, /has_function_privilege\(to_regprocedure\('app\.open_due_scheduled_collections\(integer\)'\)/);
  });
});

describe("openDueScheduledCollections", () => {
  it("calls the database function with the batch size and returns the count", async () => {
    const { sql, log } = fakeSql(() => [{ opened: 3 }]);
    assert.equal(await openDueScheduledCollections(sql), 3);
    assert.match(log[0]!.text, /app\.open_due_scheduled_collections\(\?::integer\)/);
    assert.deepEqual(log[0]!.values, [COLLECTION_OPENING_BATCH]);
  });

  it("treats no row as nothing opened", async () => {
    assert.equal(await openDueScheduledCollections(fakeSql(() => []).sql), 0);
  });
});

describe("collectionOpeningLogLine", () => {
  it("logs only when something opened, and only a count", () => {
    assert.equal(collectionOpeningLogLine(0), null);
    assert.deepEqual(collectionOpeningLogLine(2), { msg: "collection_opening", opened: 2 });
  });
});

describe("recurring period opening", () => {
  it("is detected by its own exact signature", async () => {
    const { sql, log } = fakeSql(() => [{ ok: true }]);
    assert.deepEqual(await periodOpeningAllowed(sql), { enabled: true });
    assert.match(log[0]!.text, /has_function_privilege\(to_regprocedure\('app\.open_due_collection_cycles\(integer\)'\)/);
    assert.deepEqual(await periodOpeningAllowed(fakeSql(() => [{ ok: false }]).sql), {
      enabled: false,
      reason: "open_due_collection_cycles_missing_or_not_executable",
    });
  });

  it("calls the database function with the batch size and returns the count", async () => {
    const { sql, log } = fakeSql(() => [{ opened: 4 }]);
    assert.equal(await openDueCollectionPeriods(sql), 4);
    assert.match(log[0]!.text, /app\.open_due_collection_cycles\(\?::integer\)/);
    assert.deepEqual(log[0]!.values, [COLLECTION_OPENING_BATCH]);
    assert.equal(await openDueCollectionPeriods(fakeSql(() => []).sql), 0);
  });

  it("logs only a count, only when something opened", () => {
    assert.equal(periodOpeningLogLine(0), null);
    assert.deepEqual(periodOpeningLogLine(3), { msg: "collection_period_opening", opened: 3 });
  });
});
