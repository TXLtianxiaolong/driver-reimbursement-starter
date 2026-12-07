import { HttpError, json, readJson } from "../local/http.ts";
import { currentUser } from "../local/session.ts";
import {
  createRecognitionModel,
  MAX_RECEIPT_BASE64_LENGTH,
  validateReceiptImage,
} from "./model.ts";

let model: ReturnType<typeof createRecognitionModel> | undefined;

export async function handleRecognition(request: Request, path: string): Promise<Response | null> {
  if (path !== "/api/recognition/text" && path !== "/api/recognition/receipt") return null;
  if (request.method !== "POST") throw new HttpError(405, "请使用 POST 提交。");
  if (!currentUser(request)) throw new HttpError(401, "请先登录。");

  if (path === "/api/recognition/text") {
    const { message, draft } = await readJson(request, 8192);
    if (typeof message !== "string" || !message.trim() || message.length > 1000) {
      throw new HttpError(400, "请输入费用描述，最多 1000 个字符。");
    }
    model ??= createRecognitionModel();
    return json({ result: await model.recognizeText(message.trim(), draft) });
  }

  const { contentType, imageBase64 } = await readJson(request, MAX_RECEIPT_BASE64_LENGTH + 2048);
  if (
    typeof contentType !== "string" || typeof imageBase64 !== "string" ||
    !validateReceiptImage(contentType, imageBase64)
  ) {
    throw new HttpError(400, "请选择不超过 700 KiB 的 JPEG、PNG 或 WebP 识别图片。");
  }
  model ??= createRecognitionModel();
  return json({ result: await model.recognizeReceipt(contentType, imageBase64) });
}
