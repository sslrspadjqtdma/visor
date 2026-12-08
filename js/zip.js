// 파일 여러 개를 ZIP 하나로 묶는다. 글은 작으므로 압축하지 않고 담기만 한다.

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

function crc32(bytes) {
  let crc = ~0;
  for (const b of bytes) crc = CRC_TABLE[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return ~crc >>> 0;
}

// [바이트 수, 값] 목록을 리틀 엔디언으로 쓴다.
function pack(fields) {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(view.buffer);
}

const UTF8 = 0x0800; // 파일 이름이 UTF-8이라는 표시

// files: [{ name, text, date }]
export function makeZip(files) {
  const encoder = new TextEncoder();
  const parts = [];
  const directory = [];
  let offset = 0;

  for (const { name, text, date } of files) {
    const path = encoder.encode(name);
    const data = encoder.encode(text);
    const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
    const day = (Math.max(date.getFullYear() - 1980, 0) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
    // 버전, 표시, 압축 안 함, 시각, 날짜, CRC, 크기 둘, 이름 길이, 추가 정보 길이
    const info = [[2, 20], [2, UTF8], [2, 0], [2, time], [2, day], [4, crc32(data)], [4, data.length], [4, data.length], [2, path.length], [2, 0]];
    const header = pack([[4, 0x04034b50], ...info]);
    parts.push(header, path, data);
    directory.push(pack([[4, 0x02014b50], [2, 20], ...info, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), path);
    offset += header.length + path.length + data.length;
  }

  const size = directory.reduce((sum, d) => sum + d.length, 0);
  const end = pack([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, size], [4, offset], [2, 0]]);
  return new Blob([...parts, ...directory, end], { type: 'application/zip' });
}
