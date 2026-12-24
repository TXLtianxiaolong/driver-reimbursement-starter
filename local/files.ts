import { Buffer } from "node:buffer";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { db, type Tx } from "./db.ts";
import { HttpError, json, readBody } from "./http.ts";
import { currentUser, type LocalUser } from "./session.ts";

const route = "/api/attachments";
const sizeLimit = 10 * 1024 * 1024;
const pixelLimit = 40_000_000;
const formats = new Map([["image/jpeg", "jpeg"], ["image/png", "png"], [
  "image/webp",
  "webp",
]]);
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const privateHeaders = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
};

export interface Attachment {
  id: string;
  filename: string;
  contentType: string;
  size: number;
}

let uploadDirectory: string;
let previewDirectories: string[];

export async function initializeLocalFiles(): Promise<void> {
  const defaultDirectory = resolve(".local-data/attachments");
  const directory = resolve(Deno.env.get("APP_UPLOAD_DIR")?.trim() || defaultDirectory);
  await Deno.mkdir(directory, { recursive: true, mode: 0o700 });
  uploadDirectory = directory;
  // Keep attachments readable after upgrading from the earlier default directory.
  previewDirectories = directory === defaultDirectory
    ? [directory, resolve(".local-data/receipts")]
    : [directory];
}

export function findOwnedAttachment(
  connection: Tx,
  subject: string,
  id: string,
) {
  if (!uuid.test(id)) return Promise.resolve(null);
  return connection.queryOne<Attachment>(
    `select id, filename, content_type as "contentType", size
       from local_attachments where id = $1 and owner_subject = $2`,
    [id, subject],
  );
}

function filenameFrom(request: Request): string {
  let filename: string;
  try {
    filename = decodeURIComponent(request.headers.get("x-filename") ?? "")
      .trim();
  } catch {
    throw new HttpError(400, "附件文件名编码不正确。");
  }
  if (!filename || filename.length > 160 || /[\p{Cc}/\\]/u.test(filename)) {
    throw new HttpError(400, "请输入 1 到 160 个字符的有效文件名。");
  }
  return filename;
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index++) {
    let value = index;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function pngCrc(bytes: Uint8Array, start: number, end: number): number {
  let value = 0xffffffff;
  for (let index = start; index < end; index++) {
    value = crcTable[(value ^ bytes[index]) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function validatePng(bytes: Uint8Array): void {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.byteLength < 8 || signature.some((byte, index) => bytes[index] !== byte)) {
    throw new Error("Invalid PNG signature");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let first = true;
  let ended = false;
  while (offset < bytes.byteLength) {
    if (offset + 12 > bytes.byteLength) throw new Error("Incomplete PNG chunk");
    const length = view.getUint32(offset);
    if (length > 0x7fffffff || offset + 12 + length > bytes.byteLength) {
      throw new Error("Oversized PNG chunk");
    }
    const dataEnd = offset + 8 + length;
    const type = String.fromCharCode(
      bytes[offset + 4],
      bytes[offset + 5],
      bytes[offset + 6],
      bytes[offset + 7],
    );
    if (!/^[A-Za-z]{4}$/.test(type)) throw new Error("Invalid PNG chunk type");
    if (pngCrc(bytes, offset + 4, dataEnd) !== view.getUint32(dataEnd)) {
      throw new Error("Invalid PNG chunk CRC");
    }
    if (first && type !== "IHDR") throw new Error("Missing PNG IHDR");
    first = false;
    offset = dataEnd + 4;
    if (type === "IEND") {
      if (length !== 0 || offset !== bytes.byteLength) throw new Error("Invalid PNG IEND");
      ended = true;
      break;
    }
  }
  if (!ended) throw new Error("Missing PNG IEND");
}

async function verifyImage(
  bytes: Uint8Array,
  expectedFormat: string,
): Promise<void> {
  try {
    if (expectedFormat === "png") validatePng(bytes);
    const image = sharp(Buffer.from(bytes), {
      failOn: "warning",
      limitInputPixels: pixelLimit,
    });
    const { format, width, height, pages } = await image.metadata();
    if (
      format !== expectedFormat || !width || !height ||
      width * height > pixelLimit ||
      (pages ?? 1) !== 1
    ) {
      throw new Error("Invalid image metadata");
    }
    // Decode the pixels to check for truncated files with intact headers.
    await image.resize(1, 1).png().toBuffer();
  } catch {
    throw new HttpError(415, "图片格式无效或内容不完整，请重新选择图片。");
  }
}

async function removeFile(path: string): Promise<void> {
  try {
    await Deno.remove(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) {
      console.warn("附件清理失败。");
    }
  }
}

async function upload(request: Request, subject: string): Promise<Response> {
  const contentType = request.headers.get("content-type")?.trim().toLowerCase() ?? "";
  const expectedFormat = formats.get(contentType);
  if (!expectedFormat) {
    throw new HttpError(415, "请上传 JPEG、PNG 或 WebP 图片。");
  }
  const filename = filenameFrom(request);
  const bytes = await readBody(request, sizeLimit);
  if (bytes.byteLength === 0) throw new HttpError(400, "图片不能为空。");
  await verifyImage(bytes, expectedFormat);

  const id = crypto.randomUUID();
  const path = join(uploadDirectory, id);
  const temporary = await Deno.makeTempFile({
    dir: uploadDirectory,
    prefix: ".upload-",
  });
  try {
    await Deno.writeFile(temporary, bytes);
    await Deno.rename(temporary, path);
    try {
      await db().query(
        `insert into local_attachments (id, owner_subject, filename, content_type, size)
         values ($1, $2, $3, $4, $5)`,
        [id, subject, filename, contentType, bytes.byteLength],
      );
    } catch (error) {
      await removeFile(path);
      throw error;
    }
  } finally {
    await removeFile(temporary);
  }

  return json(
    { id, filename, contentType, size: bytes.byteLength } satisfies Attachment,
    201,
  );
}

async function openAttachment(attachment: Attachment): Promise<Deno.FsFile> {
  for (const directory of previewDirectories) {
    const path = join(directory, attachment.id);
    try {
      const info = await Deno.lstat(path);
      if (info.isFile && info.size === attachment.size) return await Deno.open(path);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
  }
  throw new HttpError(404, "附件原件不可用。");
}

async function findViewableAttachment(
  user: LocalUser,
  id: string,
): Promise<Attachment | null> {
  if (!uuid.test(id)) return Promise.resolve(null);
  if (user.role === "admin") {
    return await db().queryOne<Attachment>(
      `select a.id, a.filename, a.content_type as "contentType", a.size
         from local_attachments a
        where a.id = $1
          and (a.owner_subject = $2
               or exists (
                 select 1 from reimbursements r where r.receipt_attachment_id = a.id
               ))`,
      [id, user.subject],
    );
  }
  return await findOwnedAttachment(db(), user.subject, id);
}

async function preview(id: string, user: LocalUser): Promise<Response> {
  const attachment = await findViewableAttachment(user, id);
  if (!attachment) throw new HttpError(404, "附件不存在或无权查看。");
  const encodedName = encodeURIComponent(attachment.filename).replace(
    /['()*]/g,
    (match) => `%${match.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  const file = await openAttachment(attachment);
  return new Response(file.readable, {
    headers: {
      ...privateHeaders,
      "content-type": attachment.contentType,
      "content-length": String(attachment.size),
      "content-disposition": `inline; filename*=UTF-8''${encodedName}`,
    },
  });
}

export async function handleLocalFiles(
  request: Request,
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path !== route && !path.startsWith(`${route}/`)) return null;
  const user = currentUser(request);
  if (!user) throw new HttpError(401, "请先登录。");

  const method = path === route ? "POST" : "GET";
  if (request.method !== method) {
    return json({ error: `请使用 ${method} 请求。` }, 405, { allow: method });
  }
  return path === route
    ? await upload(request, user.subject)
    : await preview(path.slice(route.length + 1), user);
}
