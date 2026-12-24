import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { billNumbers } from "../backend/duplicates.ts";
import { db } from "./db.ts";
import { type Attachment, openAttachment } from "./files.ts";
import { windowsOcr } from "./ocr.ts";

const size = 128;
type Features = { edges: string; tokens: string[] };

// Normalize the content area, not the surrounding screenshot margin.
export async function features(bytes: Uint8Array, text: string): Promise<Features> {
  const source = sharp(Buffer.from(bytes), { limitInputPixels: 40_000_000 }).rotate().flatten({
    background: "white",
  });
  const { width, height } = await source.metadata();
  if (width >= 3 && height >= 3) source.trim({ threshold: 22 });
  const pixels = await source.resize(size, size, { fit: "fill" })
    .greyscale().raw().toBuffer();
  const edges = Buffer.alloc(size * size);
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const i = y * size + x;
      edges[i] = Math.min(
        255,
        Math.abs(pixels[i + 1] - pixels[i - 1]) + Math.abs(pixels[i + size] - pixels[i - size]),
      );
    }
  }
  // Keep only hashed numeric fragments from OCR, not the full receipt transcript.
  const tokens = [
    ...new Set(
      (text.normalize("NFKC").replace(/(\d)\s*[·.]\s*(\d)/g, "$1.$2").match(/\d{4,}|\d+\.\d{2}/g) ??
        [])
        .filter((t) => !/^20\d\d$/.test(t)).map((t) =>
          createHash("sha256").update(t).digest("hex")
        ),
    ),
  ];
  return { edges: edges.toString("base64"), tokens };
}
export function similar(a: Features, b: Features): string | null {
  const shared = a.tokens.filter((t) => b.tokens.includes(t)).length;
  const support = shared >= 2 && shared >= Math.min(a.tokens.length, b.tokens.length) * .75;
  const left = Buffer.from(a.edges, "base64"), right = Buffer.from(b.edges, "base64");
  let aa = 0, bb = 0;
  const dots = [0, 0, 0, 0];
  for (let i = 0; i < left.length; i++) {
    const x = i % size, y = Math.floor(i / size), v = left[i];
    aa += v * v;
    bb += right[i] * right[i];
    if (!v) continue;
    dots[0] += v * right[i];
    dots[1] += v * right[x * size + size - 1 - y];
    dots[2] += v * right[left.length - 1 - i];
    dots[3] += v * right[(size - 1 - x) * size + y];
  }
  if (!aa || !bb) return null;
  const score = Math.max(...dots) / Math.sqrt(aa * bb);
  // Same layout alone is weak evidence when OCR finds disjoint transaction details.
  if (shared === 0 && Math.min(a.tokens.length, b.tokens.length) >= 2 && score < .998) return null;
  if (score >= .98) return "票据图像高度相似";
  if (support && (score >= .70 || shared >= 3)) return "票据识别内容相似";
  return null;
}

async function indexAttachment(attachment: Attachment) {
  const file = await openAttachment(attachment);
  const bytes = Buffer.from(await new Response(file.readable).arrayBuffer());
  const digest = createHash("sha256").update(bytes).digest("hex");
  const prior = await db().queryOne<{ invoice: string; payment: string; features: Features }>(
    "select invoice_no as invoice,payment_no as payment,features from receipt_checks where digest=$1 limit 1",
    [digest],
  );
  const text = prior ? "" : (await windowsOcr(bytes.toString("base64")))?.text ?? "";
  const nums = billNumbers(text);
  const current = prior?.features ?? await features(bytes, text);
  await db().tx(async (tx) => {
    // Compute image and OCR outside the lock. Serialize pair creation across concurrent uploads.
    await tx.query("select pg_advisory_xact_lock(1279417681, 3)");
    const added = await tx.queryOne(
      "insert into receipt_checks(receipt,digest,invoice_no,payment_no,features) values($1,$2,$3,$4,$5::jsonb) on conflict do nothing returning receipt",
      [
        attachment.id,
        digest,
        prior?.invoice ?? nums.invoiceNo,
        prior?.payment ?? nums.paymentNo,
        JSON.stringify(current),
      ],
    );
    if (!added) return;
    const others = await tx.query<{ receipt: string; features: Features }>(
      "select receipt,features from receipt_checks where digest<>$1",
      [digest],
    );
    for (const other of others) {
      const reason = similar(current, other.features);
      if (reason) {
        await tx.query(
          "insert into receipt_similarities values(least($1::uuid,$2::uuid), greatest($1::uuid,$2::uuid),$3)",
          [attachment.id, other.receipt, reason],
        );
      }
    }
  });
}

export async function ensureIndexed(attachment: Attachment) {
  if (!await db().queryOne("select 1 from receipt_checks where receipt=$1", [attachment.id])) {
    await indexAttachment(attachment);
  }
}

export async function backfillChecks() {
  const rows = await db().query<Attachment>(
    `select a.id,a.filename,a.content_type as "contentType",a.size from local_attachments a
 where exists(select 1 from claims c where c.receipt=a.id or a.id=any(c.extra_receipts))
 and not exists(select 1 from receipt_checks r where r.receipt=a.id)`,
  );
  for (const row of rows) {
    try {
      await ensureIndexed(row);
    } catch {
      console.warn("历史票据查重索引未完成，下次启动重试。");
    }
  }
}

export const evidenceColumns =
  `rc.digest,rc.invoice_no as "scannedInvoice",rc.payment_no as "scannedPayment",
 (select json_agg(json_build_object('receipt',case when first_id=rc.receipt then second_id else first_id end,'reason',reason))
 from receipt_similarities where first_id=rc.receipt or second_id=rc.receipt) as similar`;
