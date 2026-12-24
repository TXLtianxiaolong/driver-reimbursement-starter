// 全局配置。D8：每笔费用凭证照片上限默认 5 张，可配置。
export const config = {
  port: Number(process.env.PORT || 3000),
  maxPhotos: Number(process.env.MAX_PHOTOS || 5),
  maxPhotoBytes: 10 * 1024 * 1024,
  allowedPhotoTypes: ['image/jpeg', 'image/png', 'image/webp'],
  notification: {
    pollIntervalMs: 2000,
    maxAttempts: 5,
    retryBaseDelayMs: 1000,
  },
};