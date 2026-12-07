import { deepStrictEqual, doesNotMatch, ok, strictEqual } from "node:assert/strict";
import { createRecognitionModel, MAX_RECEIPT_OCR_BYTES, validateReceiptImage } from "./model.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB9sAAAAASUVORK5CYII=";

const environment: Record<string, string> = {
  LLM_API_KEY: "model-test-key",
  LLM_BASE_URL: "http://127.0.0.1:12345/v1/",
  LLM_TEXT_MODEL: "test-text",
  LLM_VISION_MODEL: "test-vision",
};

function completion(content: string): Response {
  return Response.json({ choices: [{ message: { content } }] });
}

Deno.test("票据识别限制图片格式、Base64 和字节数", () => {
  strictEqual(validateReceiptImage("image/png", png), true);
  strictEqual(validateReceiptImage("image/jpeg", png), false);
  strictEqual(validateReceiptImage("image/svg+xml", png), false);
  strictEqual(validateReceiptImage("image/png", png.slice(1)), false);
  const paddedJpeg = "\xff\xd8\xff" + "a".repeat(MAX_RECEIPT_OCR_BYTES - 3);
  strictEqual(validateReceiptImage("image/jpeg", btoa(paddedJpeg)), true);
  strictEqual(validateReceiptImage("image/jpeg", btoa(paddedJpeg + "a")), false);
});

Deno.test("文本和图片请求分别使用指定模型，返回逐项校验后的识别结果", async () => {
  const model = createRecognitionModel({
    readEnvironment: (name) => environment[name],
    fetch: (url, options) => {
      strictEqual(url, "http://127.0.0.1:12345/v1/chat/completions");
      strictEqual(options?.method, "POST");
      strictEqual(options?.redirect, "error");
      ok(options?.signal instanceof AbortSignal);
      strictEqual(new Headers(options?.headers).get("authorization"), "Bearer model-test-key");
      const body = JSON.parse(String(options?.body));
      if (body.model === "test-vision") {
        deepStrictEqual(body.messages[1].content[1], {
          type: "image_url",
          image_url: { url: `data:image/png;base64,${png}` },
        });
        return Promise.resolve(completion(
          '```json\n{"expenseType":"parking","expenseDate":"2026-02-29","amountCents":1280,"plate":"沪b12345","waybill":"https://invalid.test","claimant":"不能采用"}\n```',
        ));
      }
      strictEqual(body.model, "test-text");
      const context = JSON.parse(body.messages[1].content);
      strictEqual(context.message, "昨天付了 180 元高速费，报销人是本人");
      strictEqual(context.businessDate, "2026-12-07");
      doesNotMatch(body.messages[1].content, /司机甲|京A12345|YD-00125/);
      return Promise.resolve(completion(JSON.stringify({
        intent: "reimbursement",
        patch: {
          expenseType: "toll",
          amountCents: 18000,
          expenseDate: "2026-12-06",
          claimant: "本人",
        },
      })));
    },
  });

  deepStrictEqual(
    await model.recognizeText(
      "昨天付了 180 元高速费，报销人是本人",
      { claimant: "司机甲", plate: "京A12345", waybill: "YD-00125" },
      new Date("2026-12-06T16:00:00Z"),
    ),
    {
      intent: "reimbursement",
      patch: {
        expenseType: "toll",
        amountCents: 18000,
        expenseDate: "2026-12-06",
        claimant: "本人",
      },
      reply: null,
      replySource: null,
    },
  );
  deepStrictEqual(await model.recognizeReceipt("image/png", png), {
    expenseType: "parking",
    amountCents: 1280,
    plate: "沪B12345",
  });
});

Deno.test("无配置、错误响应和超时返回 null，无识别字段时保留空对象", async () => {
  const unconfigured = createRecognitionModel({
    readEnvironment: () => undefined,
    fetch: () => {
      throw new Error("Must never call an unconfigured provider");
    },
  });
  strictEqual(await unconfigured.recognizeText("停车费 10 元"), null);

  let respond = (): Promise<Response> => Promise.resolve(completion("{}"));
  const model = createRecognitionModel({
    readEnvironment: (name) => environment[name],
    timeoutMs: 10,
    fetch: (_url, options) => {
      const signal = options?.signal;
      return new Promise((resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        respond().then(resolve, reject);
      });
    },
  });
  deepStrictEqual(await model.recognizeReceipt("image/png", png), {});
  respond = () => Promise.resolve(new Response(null, { status: 401 }));
  strictEqual(await model.recognizeReceipt("image/png", png), null);
  respond = () => Promise.resolve(completion("invalid model JSON"));
  strictEqual(await model.recognizeReceipt("image/png", png), null);
  respond = () => Promise.resolve(new Response(" ".repeat(300_000)));
  strictEqual(await model.recognizeReceipt("image/png", png), null);
  respond = () => new Promise(() => {});
  const keepAlive = setTimeout(() => {}, 100);
  try {
    strictEqual(await model.recognizeReceipt("image/png", png), null);
  } finally {
    clearTimeout(keepAlive);
  }
});

Deno.test("模型回复不会携带报销操作结果或无关意图的字段", async () => {
  let intent = "help";
  const model = createRecognitionModel({
    readEnvironment: (name) => environment[name],
    fetch: () =>
      Promise.resolve(completion(JSON.stringify({
        intent,
        patch: { amountCents: 1500 },
        reply: "已帮你提交报销。",
      }))),
  });
  deepStrictEqual(await model.recognizeText("怎么操作"), {
    intent,
    patch: {},
    reply: null,
    replySource: null,
  });
  intent = "history";
  deepStrictEqual(await model.recognizeText("报销到了哪一步"), {
    intent,
    patch: {},
    reply: null,
    replySource: null,
  });
});
