import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DEFAULT_SHOW_FIRST, parseShowFirst, practiceSide } from "@/lib/show-first";

describe("parseShowFirst", () => {
  it("keeps every known setting", () => {
    assert.equal(parseShowFirst("mix"), "mix");
    assert.equal(parseShowFirst("front"), "front");
    assert.equal(parseShowFirst("back"), "back");
  });

  it("falls back to Mix for anything else", () => {
    assert.equal(DEFAULT_SHOW_FIRST, "mix");
    assert.equal(parseShowFirst(undefined), "mix");
    assert.equal(parseShowFirst(null), "mix");
    assert.equal(parseShowFirst(""), "mix");
    assert.equal(parseShowFirst("BACK"), "mix");
    assert.equal(parseShowFirst(1), "mix");
  });
});

describe("practiceSide", () => {
  it("shows the word for Mix, since practice does not rotate", () => {
    assert.equal(practiceSide("mix"), "front");
    assert.equal(practiceSide("front"), "front");
    assert.equal(practiceSide("back"), "back");
  });
});
