import { Zip, ZipPassThrough } from "fflate";

/**
 * Store-only ZIP writer for already-compressed PDFs.
 *
 * Files are pushed one at a time. When `onChunk` is supplied the ZIP is
 * streamed to that sink (for example the File System Access API) instead of
 * accumulating every byte in memory; otherwise the final Uint8Array is
 * returned from `end()`.
 */
export function createZipWriter(opts?: {
  onChunk?: (chunk: Uint8Array) => void | Promise<void>;
}) {
  const chunks: Uint8Array[] = [];
  const names = new Set<string>();
  const onChunk = opts?.onChunk;
  let writeChain: Promise<void> = Promise.resolve();
  let settled = false;
  let resolveDone!: (bytes: Uint8Array) => void;
  let rejectDone!: (error: Error) => void;
  const done = new Promise<Uint8Array>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  const zip = new Zip((error, chunk, final) => {
    if (settled) return;
    if (error) {
      settled = true;
      rejectDone(error);
      return;
    }
    if (chunk?.length) {
      if (onChunk) {
        writeChain = writeChain.then(() => onChunk(chunk));
      } else {
        chunks.push(chunk);
      }
    }
    if (final) {
      settled = true;
      let total = 0;
      for (const part of chunks) total += part.length;
      const output = new Uint8Array(total);
      let offset = 0;
      for (const part of chunks) {
        output.set(part, offset);
        offset += part.length;
      }
      resolveDone(output);
    }
  });

  return {
    addFile(name: string, bytes: Uint8Array) {
      const safe = String(name || "")
        .replace(/\\/g, "/")
        .replace(/^\/+/, "")
        .replace(/\.\.(\/|$)/g, "_");
      if (!safe) throw new Error("A ZIP entry needs a file name");
      if (names.has(safe)) throw new Error(`Duplicate ZIP entry: ${safe}`);
      names.add(safe);
      const file = new ZipPassThrough(safe);
      zip.add(file);
      file.push(bytes, true);
    },
    async end(): Promise<Uint8Array | null> {
      zip.end();
      const bytes = await done;
      await writeChain;
      return onChunk ? null : bytes;
    },
  };
}
