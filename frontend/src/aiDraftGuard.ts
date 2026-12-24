import type { AiDraftField, ParsedAiDraft } from "./reimbursementMeta.ts";

export type { AiDraftField };

export interface AiRequestToken {
  readonly seq: number;
  readonly formInstanceId: string;
}

export type InvalidateReason = "close" | "switch" | "submit";

let instanceCounter = 0;

function nextFormInstanceId(): string {
  instanceCounter += 1;
  return `form-${instanceCounter}`;
}

export class AiDraftGuard {
  private formInstanceId: string;
  private activeSeq = 0;
  private closed = false;
  private submitting = false;
  private readonly editedFields = new Set<AiDraftField>();

  constructor(formInstanceId: string = nextFormInstanceId()) {
    this.formInstanceId = formInstanceId;
  }

  getFormInstanceId(): string {
    return this.formInstanceId;
  }

  getActiveSeq(): number {
    return this.activeSeq;
  }

  isClosed(): boolean {
    return this.closed;
  }

  isSubmitting(): boolean {
    return this.submitting;
  }

  hasEdited(field: AiDraftField): boolean {
    return this.editedFields.has(field);
  }

  getEditedFields(): ReadonlySet<AiDraftField> {
    return new Set(this.editedFields);
  }

  /** 记录人工修改（包括主动清空、点快捷预设、切分类）。 */
  markEdited(field: AiDraftField): void {
    this.editedFields.add(field);
  }

  /** 发起新的 AI 识别请求，自动使此前在途的旧请求失效。 */
  beginRequest(): AiRequestToken {
    this.activeSeq += 1;
    return {
      seq: this.activeSeq,
      formInstanceId: this.formInstanceId,
    };
  }

  /** 检查请求令牌是否仍归属当前表单且为最新有效请求。 */
  isCurrentRequest(token: AiRequestToken): boolean {
    return !this.closed &&
      !this.submitting &&
      token.formInstanceId === this.formInstanceId &&
      token.seq === this.activeSeq;
  }

  /** 在关闭弹窗、切换单据或开始保存/提交时，使所有在途识别请求失效。 */
  invalidate(reason: InvalidateReason = "close"): void {
    this.activeSeq += 1;
    if (reason === "close") {
      this.closed = true;
    } else if (reason === "submit") {
      this.submitting = true;
    } else if (reason === "switch") {
      this.formInstanceId = nextFormInstanceId();
      this.closed = false;
      this.submitting = false;
      this.editedFields.clear();
    }
  }

  /** 保存/提交失败时恢复表单状态（此前已失效的请求仍保持永久失效）。 */
  endSubmitting(): void {
    this.submitting = false;
  }

  /** 过滤 AI 回填字段：过期/失效请求返回空对象，有效请求过滤所有人工已编辑字段。 */
  filterApplicableDraft(token: AiRequestToken, draft: ParsedAiDraft): ParsedAiDraft {
    if (!this.isCurrentRequest(token)) {
      return {};
    }
    const applicable: ParsedAiDraft = {};
    if (draft.category !== undefined && !this.editedFields.has("category")) {
      applicable.category = draft.category;
    }
    if (draft.amount !== undefined && !this.editedFields.has("amount")) {
      applicable.amount = draft.amount;
    }
    if (draft.expenseDate !== undefined && !this.editedFields.has("expenseDate")) {
      applicable.expenseDate = draft.expenseDate;
    }
    if (draft.vehiclePlate !== undefined && !this.editedFields.has("vehiclePlate")) {
      applicable.vehiclePlate = draft.vehiclePlate;
    }
    if (draft.routeDesc !== undefined && !this.editedFields.has("routeDesc")) {
      applicable.routeDesc = draft.routeDesc;
    }
    if (draft.merchant !== undefined && !this.editedFields.has("merchant")) {
      applicable.merchant = draft.merchant;
    }
    if (draft.invoiceNo !== undefined && !this.editedFields.has("invoiceNo")) {
      applicable.invoiceNo = draft.invoiceNo;
    }
    if (draft.notes !== undefined && !this.editedFields.has("notes")) {
      applicable.notes = draft.notes;
    }
    return applicable;
  }
}
