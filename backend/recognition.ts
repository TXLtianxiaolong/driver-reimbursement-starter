import { windowsOcr } from "../local/ocr.ts";
import { HttpError, json, readJson } from "../local/http.ts";
import { currentUser } from "../local/session.ts";
import { createRecognitionModel, MAX_IMAGE_BASE64_LENGTH, validateImage } from "./model.ts";

const maxMessageLength = 1000;
const maxInstructionsLength = 2000;
const maxJsonEscapeBytes = 6;
const requestOverhead = 2048 + maxInstructionsLength * maxJsonEscapeBytes;

let model: ReturnType<typeof createRecognitionModel> | undefined;

export async function handleRecognition(request: Request, path: string): Promise<Response | null> {
  const isText = path === "/api/recognition/text";
  if (!isText && path !== "/api/recognition/image") return null;
  if (request.method !== "POST") throw new HttpError(405, "请使用 POST 提交。");
  if (!currentUser(request)) throw new HttpError(401, "请先登录。");

  const inputLimit = isText ? maxMessageLength * maxJsonEscapeBytes : MAX_IMAGE_BASE64_LENGTH;
  const data = await readJson(request, inputLimit + requestOverhead);
  const { instructions } = data;
  if (
    instructions !== undefined &&
    (typeof instructions !== "string" || instructions.length > maxInstructionsLength)
  ) throw new HttpError(400, `提取要求最多 ${maxInstructionsLength} 个字符。`);

  const task = instructions?.trim() || undefined;
  if (isText) {
    const { message } = data;
    if (typeof message !== "string" || !message.trim() || message.length > maxMessageLength) {
      throw new HttpError(400, `请输入待识别文本，最多 ${maxMessageLength} 个字符。`);
    }
    model ??= createRecognitionModel();
    return json({ result: await model.recognizeText(message.trim(), task) });
  }

  const { contentType, imageBase64 } = data;
  if (
    typeof contentType !== "string" || typeof imageBase64 !== "string" ||
    !validateImage(contentType, imageBase64)
  ) {
    throw new HttpError(400, "请选择不超过 700 KiB 的 JPEG、PNG 或 WebP 识别图片。");
  }
  model ??= createRecognitionModel();
  return json({
    result: await model.recognizeImage(contentType, imageBase64, task) ??
      await windowsOcr(imageBase64),
  });
}
