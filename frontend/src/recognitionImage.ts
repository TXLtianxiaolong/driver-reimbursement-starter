export const recognitionImageTypes = ["image/jpeg", "image/png", "image/webp"];
const sourceImageLimit = 10 * 1024 * 1024;
const modelImageLimit = 700 * 1024;
const initialImageEdge = 2400;

async function detectImageType(source: Blob): Promise<string | null> {
  const bytes = new Uint8Array(await source.slice(0, 12).arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) {
    return "image/png";
  }
  if (
    String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

async function resizeForRecognition(source: Blob): Promise<Blob> {
  const url = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("无法准备图片。");
    let scale = Math.min(1, initialImageEdge / Math.max(image.naturalWidth, image.naturalHeight));
    for (let pass = 0; pass < 4; pass++) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = "#fff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.72]) {
        const resized = await new Promise<Blob | null>((resolve) => {
          canvas.toBlob(resolve, "image/jpeg", quality);
        });
        if (resized && resized.size <= modelImageLimit) return resized;
      }
      scale *= 0.78;
    }
    throw new Error("无法将图片缩小到识别上限。");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function encodeImage(source: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取图片。"));
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") {
        reject(new Error("无法读取图片。"));
        return;
      }
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.readAsDataURL(source);
  });
}

export async function prepareRecognitionImage(source: Blob) {
  const sourceType = await detectImageType(source);
  if (!sourceType || source.size > sourceImageLimit) {
    throw new Error("请选择最大 10 MiB 的 JPEG、PNG 或 WebP 图片。");
  }
  const image = source.size <= modelImageLimit ? source : await resizeForRecognition(source);
  return {
    contentType: image === source ? sourceType : image.type,
    imageBase64: await encodeImage(image),
  };
}

// Keep supported originals intact unless they exceed the attachment limits.
export async function prepareTicket(file: File) {
  if (!file.size) throw Error("图片为空，请重新拍摄或选择。");
  if (file.size > 40 * 1024 * 1024) throw Error("原图超过 40 MB，请先裁剪或截图。");
  const type = await detectImageType(file);
  if (
    !type && !/^(image\/(avif|bmp|heic|heif|gif))$/i.test(file.type) &&
    !(/\.(avif|bmp|heic|heif|gif)$/i.test(file.name))
  ) throw Error("无法读取这张图片，请换用 JPG、PNG、WebP 或票据截图。");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => {
      throw Error("浏览器无法打开这张图片，请改用 JPG 或票据截图。");
    });
    if (type && file.size <= sourceImageLimit && img.naturalWidth * img.naturalHeight <= 40000000) {
      const name = file.name.replace(/[\/\\]/g, "_");
      return new File([file], name && name.length < 100 ? name : "receipt." + type.slice(6), {
        type,
      });
    }
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error("请先将图片截图后再上传。");
    for (const edge of [3600, 2700, 2000]) {
      const scale = Math.min(1, edge / Math.max(img.naturalHeight, img.naturalWidth));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const jpg = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/jpeg", .91)
      );
      if (jpg && jpg.size <= sourceImageLimit) {
        return new File([jpg], "receipt.jpg", { type: "image/jpeg" });
      }
    }
    throw Error("无法压缩图片，请裁剪票据区域后重试。");
  } finally {
    URL.revokeObjectURL(url);
  }
}
