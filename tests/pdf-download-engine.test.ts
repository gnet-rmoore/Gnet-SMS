import assert from "node:assert/strict";
import { downloadPdf, normalizePdfFilename, normalizePdfPageElements } from "../src/lib/pdf-download";

const originalDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;
const originalFetch = globalThis.fetch;

const clickCalls: Array<{ href: string; download: string }> = [];
const revoked: string[] = [];
const timers: Array<() => void> = [];

Object.defineProperty(globalThis, "document", {
  configurable: true,
  value: {
    body: {
      appendChild() {},
    },
    createElement(tag: string) {
      assert.equal(tag, "a");
      const anchor = {
        href: "",
        download: "",
        style: {},
        click() {
          clickCalls.push({ href: this.href, download: this.download });
        },
        remove() {},
      };
      return anchor;
    },
  },
});
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: {
    setTimeout(callback: () => void) {
      timers.push(callback);
      return 1;
    },
  },
});
Object.defineProperty(URL, "createObjectURL", {
  configurable: true,
  value: () => "blob:pdf-download-test",
});
Object.defineProperty(URL, "revokeObjectURL", {
  configurable: true,
  value: (url: string) => revoked.push(url),
});

async function main() {
  assert.equal(normalizePdfFilename("Student Report.PDF"), "Student Report.pdf");
  assert.equal(normalizePdfFilename("../unsafe:name"), ".._unsafe_name.pdf");
  assert.throws(() => normalizePdfFilename("  "), /filename is required/);

  const inner: any = {
    isConnected: true,
    offsetWidth: 10,
    offsetHeight: 10,
    contains: () => false,
  };
  const outer: any = {
    isConnected: true,
    offsetWidth: 20,
    offsetHeight: 20,
    contains: (node: any) => node === inner,
  };
  const hidden: any = {
    isConnected: true,
    offsetWidth: 0,
    offsetHeight: 0,
    contains: () => false,
  };
  assert.deepEqual(normalizePdfPageElements([outer, inner, inner, hidden]), [inner]);

  const validPdf = new Blob(["%PDF-1.7\nvalid test file"], {
    type: "application/pdf",
  });
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "https://files.example.test/paper.pdf");
    assert.deepEqual(init, { credentials: "omit" });
    return new Response(validPdf, {
      status: 200,
      headers: { "content-type": "application/pdf" },
    });
  };
  await downloadPdf({
    filename: "uploaded paper",
    source: { kind: "url", url: "https://files.example.test/paper.pdf" },
  });
  assert.equal(clickCalls[clickCalls.length - 1]?.download, "uploaded paper.pdf");

  await downloadPdf({
    filename: "../Student: Report.PDF",
    source: { kind: "blob", blob: validPdf },
  });
  assert.equal(clickCalls[clickCalls.length - 1]?.download, ".._Student_ Report.pdf");
  assert.equal(clickCalls.length, 2);
  assert.deepEqual(revoked, []);
  timers[0]();
  assert.deepEqual(revoked, ["blob:pdf-download-test"]);

  const clicksBeforeInvalid = clickCalls.length;
  await assert.rejects(
    () =>
      downloadPdf({
        filename: "bad.pdf",
        source: {
          kind: "blob",
          blob: new Blob(["<html>not a PDF</html>"], { type: "application/pdf" }),
        },
      }),
    /not a valid PDF/
  );
  assert.equal(clickCalls.length, clicksBeforeInvalid);

  globalThis.fetch = async () => new Response("Not found", { status: 404 });
  await assert.rejects(
    () =>
      downloadPdf({
        filename: "missing.pdf",
        source: { kind: "url", url: "https://files.example.test/missing.pdf" },
      }),
    /status 404/
  );
  globalThis.fetch = async () => {
    throw new Error("Fetch should not run for an unsupported URL scheme");
  };
  await assert.rejects(
    () =>
      downloadPdf({
        filename: "invalid.pdf",
        source: { kind: "url", url: "file:///private/invalid.pdf" },
      }),
    /HTTP or HTTPS/
  );
  globalThis.fetch = async () =>
    new Response(validPdf, {
      status: 200,
      headers: { "content-length": String(100 * 1024 * 1024 + 1) },
    });
  await assert.rejects(
    () =>
      downloadPdf({
        filename: "oversized.pdf",
        source: { kind: "url", url: "https://files.example.test/large.pdf" },
      }),
    /maximum download size/
  );

  await assert.rejects(
    () =>
      downloadPdf({
        filename: "missing.pdf",
        source: {
          kind: "pages",
          elements: [{ isConnected: false } as HTMLElement],
        },
      }),
    /no longer available/
  );

  console.log("All PDF download engine tests passed.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    globalThis.fetch = originalFetch;
    if (originalDocumentDescriptor) {
      Object.defineProperty(globalThis, "document", originalDocumentDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "document");
    }
    if (originalWindowDescriptor) {
      Object.defineProperty(globalThis, "window", originalWindowDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, "window");
    }
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: originalCreateObjectUrl,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: originalRevokeObjectUrl,
    });
  });
