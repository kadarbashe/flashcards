import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DEFAULT_SHOW_FIRST, parseShowFirst } from "@/lib/show-first";

describe("parseShowFirst", () => {
  it("keeps either known side", () => {
    assert.equal(parseShowFirst("front"), "front");
    assert.equal(parseShowFirst("back"), "back");
  });

  it("falls back to the word first for anything else", () => {
    assert.equal(DEFAULT_SHOW_FIRST, "front");
    assert.equal(parseShowFirst(undefined), "front");
    assert.equal(parseShowFirst(null), "front");
    assert.equal(parseShowFirst(""), "front");
    assert.equal(parseShowFirst("BACK"), "front");
    assert.equal(parseShowFirst(1), "front");
  });
});
