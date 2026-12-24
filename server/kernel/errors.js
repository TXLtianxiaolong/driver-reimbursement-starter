// 统一业务错误。extra 会合并进响应 JSON（如 missing、duplicates）。
export class ApiError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}