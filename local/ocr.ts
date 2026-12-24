import sharp from "sharp";
import { Buffer } from "node:buffer";
let queue = Promise.resolve();
export function windowsOcr(base64: string) {
  if (Deno.build.os !== "windows" || Deno.env.get("APP_WINDOWS_OCR") !== "1") {
    return Promise.resolve(null);
  }
  const job = queue.then(() => recognize(base64));
  queue = job.then(() => undefined, () => undefined);
  return job;
}
async function recognize(base64: string) {
  try {
    const image = await sharp(Buffer.from(base64, "base64"), { limitInputPixels: 40000000 })
      .rotate().resize(2400, 2400, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
    const script = await Deno.readTextFile(new URL("./ocr.ps1", import.meta.url));
    const p = new Deno.Command("powershell.exe", {
      args: ["-NoProfile", "-NonInteractive", "-Command", script],
      stdin: "piped",
      stdout: "piped",
      stderr: "null",
      signal: AbortSignal.timeout(12000),
    }).spawn();
    const writer = p.stdin.getWriter();
    const output = p.output().catch(() => null);
    await writer.write(new TextEncoder().encode(image.toString("base64")));
    await writer.close();
    const r = await output;
    if (!r) return null;
    const text = new TextDecoder().decode(r.stdout).trim().slice(0, 4096);
    return r.success && text ? { text } : null;
  } catch {
    return null;
  }
}
