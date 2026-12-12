/**
 * Minimal ZIP reader: enough to extract one named entry from a ZIP archive
 * held in memory (stored or deflated). Avoids a dependency for the single
 * use case of pulling stops.txt out of the GTFS archive.
 */
import { inflateRawSync } from 'node:zlib'

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50

interface Entry {
  name: string
  method: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

function readCentralDirectory(buf: Buffer): Entry[] {
  // The End Of Central Directory record is at the tail, possibly followed by
  // a comment of up to 65535 bytes.
  const minEocd = 22
  let eocd = -1
  for (let i = buf.length - minEocd; i >= Math.max(0, buf.length - minEocd - 65535); i--) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP archive: end-of-central-directory record not found')

  const entryCount = buf.readUInt16LE(eocd + 10)
  let offset = buf.readUInt32LE(eocd + 16)
  const entries: Entry[] = []
  for (let n = 0; n < entryCount; n++) {
    if (buf.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      throw new Error(`Corrupt ZIP: bad central directory signature at ${offset}`)
    }
    const method = buf.readUInt16LE(offset + 10)
    const compressedSize = buf.readUInt32LE(offset + 20)
    const uncompressedSize = buf.readUInt32LE(offset + 24)
    const nameLength = buf.readUInt16LE(offset + 28)
    const extraLength = buf.readUInt16LE(offset + 30)
    const commentLength = buf.readUInt16LE(offset + 32)
    const localHeaderOffset = buf.readUInt32LE(offset + 42)
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLength)
    entries.push({ name, method, compressedSize, uncompressedSize, localHeaderOffset })
    offset += 46 + nameLength + extraLength + commentLength
  }
  return entries
}

export function listZipEntries(buf: Buffer): string[] {
  return readCentralDirectory(buf).map((e) => e.name)
}

export function extractZipEntry(buf: Buffer, name: string): Buffer {
  const entry = readCentralDirectory(buf).find((e) => e.name === name)
  if (!entry) throw new Error(`ZIP entry not found: ${name}`)

  const lh = entry.localHeaderOffset
  if (buf.readUInt32LE(lh) !== LOCAL_SIGNATURE) {
    throw new Error(`Corrupt ZIP: bad local header signature for ${name}`)
  }
  const nameLength = buf.readUInt16LE(lh + 26)
  const extraLength = buf.readUInt16LE(lh + 28)
  const dataStart = lh + 30 + nameLength + extraLength
  const data = buf.subarray(dataStart, dataStart + entry.compressedSize)

  let out: Buffer
  if (entry.method === 0) out = Buffer.from(data)
  else if (entry.method === 8) out = inflateRawSync(data)
  else throw new Error(`Unsupported ZIP compression method ${entry.method} for ${name}`)

  if (out.length !== entry.uncompressedSize) {
    throw new Error(
      `ZIP entry ${name}: expected ${entry.uncompressedSize} bytes, got ${out.length}`,
    )
  }
  return out
}
