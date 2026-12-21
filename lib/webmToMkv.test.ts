import assert from "node:assert/strict";
import test from "node:test";
import { remuxWebmToMkv } from "./webmToMkv.ts";

const webmFile = new Uint8Array([
  0x1a, 0x45, 0xdf, 0xa3, 0x9f,
  0x42, 0x86, 0x81, 0x01,
  0x42, 0xf7, 0x81, 0x01,
  0x42, 0xf2, 0x81, 0x04,
  0x42, 0xf3, 0x81, 0x08,
  0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d,
  0x42, 0x87, 0x81, 0x02,
  0x42, 0x85, 0x81, 0x02,
  0x18, 0x53, 0x80, 0x67, 0xff, 0x11, 0x22, 0x33,
]);

function findBytes(source: Uint8Array, target: number[]) {
  return source.findIndex((_, index) =>
    target.every((byte, offset) => source[index + offset] === byte),
  );
}

test("remuxes WebM to MKV without changing the media segment", async () => {
  const result = await remuxWebmToMkv(new Blob([webmFile], { type: "video/webm" }));
  const resultBytes = new Uint8Array(await result.arrayBuffer());
  const segmentOffset = findBytes(resultBytes, [0x18, 0x53, 0x80, 0x67]);

  assert.equal(result.type, "video/x-matroska");
  assert.notEqual(segmentOffset, -1);
  assert.ok(new TextDecoder().decode(resultBytes.slice(0, segmentOffset)).includes("matroska"));
  assert.deepEqual(
    resultBytes.slice(segmentOffset),
    webmFile.slice(findBytes(webmFile, [0x18, 0x53, 0x80, 0x67])),
  );
});

test("rejects data that is not a WebM file", async () => {
  await assert.rejects(
    remuxWebmToMkv(new Blob([new Uint8Array([0x00, 0x01, 0x02])])),
    /valid WebM/,
  );
});
