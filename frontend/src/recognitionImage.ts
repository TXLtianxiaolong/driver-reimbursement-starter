export const recognitionImageTypes = ["image/jpeg", "image/png", "image/webp"];
export const sourceImageLimit = 10 * 1024 * 1024;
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
