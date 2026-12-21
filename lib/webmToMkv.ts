const EBML_HEADER_ID = [0x1a, 0x45, 0xdf, 0xa3];
const DOC_TYPE_ID = [0x42, 0x82];
const HEADER_SCAN_LIMIT = 64 * 1024;

function vintLength(firstByte: number, maxLength: number): number {
  if (!firstByte) throw new Error("Invalid EBML size.");
  let marker = 0x80;
  for (let length = 1; length <= maxLength; length++) {
    if (firstByte & marker) return length;
    marker >>= 1;
  }
  throw new Error("Invalid EBML size.");
}

function readSize(bytes: Uint8Array, offset: number) {
  const length = vintLength(bytes[offset], 8);
  if (offset + length > bytes.length) throw new Error("Incomplete EBML header.");

  const marker = 1 << (8 - length);
  let value = bytes[offset] & (marker - 1);
  let unknownValue = value === marker - 1;
  for (let index = 1; index < length; index++) {
    const byte = bytes[offset + index];
    unknownValue &&= byte === 0xff;
    value = value * 256 + byte;
    if (!Number.isSafeInteger(value)) throw new Error("Invalid EBML header size.");
  }

  if (unknownValue) {
    throw new Error("Invalid EBML header size.");
  }
  return { length, value };
}

function encodeSize(value: number): Uint8Array<ArrayBuffer> {
  for (let length = 1; length <= 7; length++) {
    const maxValue = 2 ** (7 * length) - 1;
    if (value >= maxValue) continue;

    let encoded = 2 ** (7 * length) + value;
    const bytes: Uint8Array<ArrayBuffer> = new Uint8Array(length);
    for (let index = length - 1; index >= 0; index--) {
      bytes[index] = encoded % 256;
      encoded = Math.floor(encoded / 256);
    }
    return bytes;
  }
  throw new Error("EBML header is too large.");
}

export async function remuxWebmToMkv(webm: Blob): Promise<Blob> {
  const header: Uint8Array<ArrayBuffer> = new Uint8Array(
    await webm.slice(0, HEADER_SCAN_LIMIT).arrayBuffer(),
  );
  if (
    EBML_HEADER_ID.some((byte, index) => header[index] !== byte) ||
    header.length < EBML_HEADER_ID.length + 1
  ) {
    throw new Error("Input is not a valid WebM file.");
  }

  const headerSizeOffset = EBML_HEADER_ID.length;
  const headerSize = readSize(header, headerSizeOffset);
  const contentStart = headerSizeOffset + headerSize.length;
  const headerEnd = contentStart + headerSize.value;
  if (headerEnd > header.length) throw new Error("Incomplete EBML header.");

  const updatedChildren: Uint8Array<ArrayBuffer>[] = [];
  let offset = contentStart;
  let foundDocType = false;
  while (offset < headerEnd) {
    const idLength = vintLength(header[offset], 4);
    const sizeOffset = offset + idLength;
    const childSize = readSize(header, sizeOffset);
    const payloadStart = sizeOffset + childSize.length;
    const payloadEnd = payloadStart + childSize.value;
    if (payloadEnd > headerEnd) throw new Error("Invalid EBML element size.");

    const id = header.subarray(offset, sizeOffset);
    const payload = header.subarray(payloadStart, payloadEnd);
    const isDocType =
      id.length === DOC_TYPE_ID.length &&
      id[0] === DOC_TYPE_ID[0] &&
      id[1] === DOC_TYPE_ID[1];

    if (isDocType) {
      const docType = new TextDecoder().decode(payload);
      if (docType !== "webm" && docType !== "matroska") {
        throw new Error("Input is not a valid WebM file.");
      }
      foundDocType = true;
      const matroska: Uint8Array<ArrayBuffer> =
        new TextEncoder().encode("matroska");
      updatedChildren.push(id, encodeSize(matroska.length), matroska);
    } else {
      updatedChildren.push(header.subarray(offset, payloadEnd));
    }
    offset = payloadEnd;
  }

  if (!foundDocType) throw new Error("Input is not a valid WebM file.");
  const updatedContentSize = updatedChildren.reduce(
    (total, child) => total + child.length,
    0,
  );
  const outputHeader = new Blob(
    [
      header.subarray(0, EBML_HEADER_ID.length),
      encodeSize(updatedContentSize),
      ...updatedChildren,
    ],
    { type: "video/x-matroska" },
  );

  return new Blob([outputHeader, webm.slice(headerEnd)], {
    type: "video/x-matroska",
  });
}
