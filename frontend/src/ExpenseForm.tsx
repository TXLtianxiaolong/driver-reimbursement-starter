import { useRef, useState } from "react";
import {
  attachmentUrl,
  type Attachment,
  describeError,
  type ExpenseItemPayload,
  expenseTypeOptions,
  paymentMethodOptions,
  type PaymentDefault,
  type ReimbursementDetail,
  uploadAttachment,
} from "./api.ts";
import { ImageLightbox } from "./ReimbursementShared.tsx";

export interface ExpenseFormValue {
  expenseType: string;
  amount: string;
  expenseDate: string;
  plateNumber: string;
  shipmentNumber: string;
  noShipment: boolean;
  receiptNumber: string;
  paymentMethod: string;
  payeeName: string;
  payeeAccount: string;
  attachments: Attachment[];
}

export function todayLocalDate(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function emptyExpenseForm(defaults?: PaymentDefault | null): ExpenseFormValue {
  return {
    expenseType: "",
    amount: "",
    expenseDate: todayLocalDate(),
    plateNumber: "",
    shipmentNumber: "",
    noShipment: false,
    receiptNumber: "",
    paymentMethod: defaults?.paymentMethod ?? "",
    payeeName: defaults?.payeeName ?? "",
    payeeAccount: defaults?.payeeAccount ?? "",
    attachments: [],
  };
}

export function expenseFormFromDetail(detail: ReimbursementDetail): ExpenseFormValue {
  return {
    expenseType: detail.expenseType,
    amount: detail.amount,
    expenseDate: detail.expenseDate,
    plateNumber: detail.plateNumber,
    shipmentNumber: detail.shipmentNumber ?? "",
    noShipment: detail.noShipment,
    receiptNumber: detail.receiptNumber ?? "",
    paymentMethod: detail.paymentMethod ?? "",
    payeeName: detail.payeeName ?? "",
    payeeAccount: detail.payeeAccount ?? "",
    attachments: detail.attachments.map((attachment) => ({
      id: attachment.id,
      filename: attachment.filename,
      contentType: attachment.contentType,
      size: attachment.size,
    })),
  };
}

export function toExpenseItem(value: ExpenseFormValue): ExpenseItemPayload {
  return {
    plateNumber: value.plateNumber,
    shipmentNumber: value.noShipment
      ? null
      : value.shipmentNumber.trim()
      ? value.shipmentNumber
      : null,
    noShipment: value.noShipment,
    expenseType: value.expenseType,
    amount: value.amount,
    expenseDate: value.expenseDate,
    receiptNumber: value.receiptNumber.trim() ? value.receiptNumber : null,
    paymentMethod: value.paymentMethod,
    payeeName: value.payeeName,
    payeeAccount: value.payeeAccount,
    attachmentIds: value.attachments.map((attachment) => attachment.id),
  };
}

export function sameExpenseForm(a: ExpenseFormValue, b: ExpenseFormValue): boolean {
  const itemA = { ...toExpenseItem(a), attachmentIds: toExpenseItem(a).attachmentIds.slice().sort() };
  const itemB = { ...toExpenseItem(b), attachmentIds: toExpenseItem(b).attachmentIds.slice().sort() };
  return JSON.stringify(itemA) === JSON.stringify(itemB);
}

export interface ExpenseFormProps {
  value: ExpenseFormValue;
  onChange: (next: ExpenseFormValue) => void;
  fieldErrors?: Record<string, string[]>;
  disabled?: boolean;
  idPrefix?: string;
  onUploadError?: (message: string) => void;
  onUploading?: (busy: boolean) => void;
}

function FieldErrors({ id, messages }: { id: string; messages?: string[] }) {
  if (!messages?.length) return null;
  return (
    <p className="field-error" id={id} role="alert">
      {messages.join("；")}
    </p>
  );
}

export function ExpenseForm({
  value,
  onChange,
  fieldErrors = {},
  disabled = false,
  idPrefix = "expense",
  onUploadError,
  onUploading,
}: ExpenseFormProps) {
  const valueRef = useRef(value);
  valueRef.current = value;
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<Attachment | null>(null);

  function patch(partial: Partial<ExpenseFormValue>) {
    onChange({ ...valueRef.current, ...partial });
  }

  function errorProps(field: string) {
    const messages = fieldErrors[field];
    return {
      invalid: Boolean(messages?.length),
      describedBy: messages?.length ? `${idPrefix}-${field}-error` : undefined,
    };
  }

  async function handleFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length || uploading) return;
    const current = valueRef.current.attachments;
    if (current.length + files.length > 5) {
      onUploadError?.("每单最多关联 5 张票据照片，请先移除多余照片。");
      return;
    }
    setUploading(true);
    onUploading?.(true);
    try {
      const uploaded: Attachment[] = [];
      for (const file of files) {
        uploaded.push(await uploadAttachment(file));
      }
      patch({ attachments: [...valueRef.current.attachments, ...uploaded] });
    } catch (cause) {
      onUploadError?.(`票据上传失败：${describeError(cause)}`);
    } finally {
      setUploading(false);
      onUploading?.(false);
    }
  }

  const locked = disabled || uploading;
  const shipmentError = errorProps("shipmentNumber");

  return (
    <div className="expense-form">
      <section className="expense-section" aria-label="费用信息">
        <h3>费用信息</h3>
        <div className="expense-grid">
          <div className="expense-field" data-field="expenseType">
            <label htmlFor={`${idPrefix}-expenseType`}>费用类型</label>
            <select
              id={`${idPrefix}-expenseType`}
              name="expenseType"
              value={value.expenseType}
              disabled={locked}
              aria-invalid={errorProps("expenseType").invalid}
              aria-describedby={errorProps("expenseType").describedBy}
              onChange={(event) => patch({ expenseType: event.currentTarget.value })}
            >
              <option value="">请选择费用类型</option>
              {expenseTypeOptions.map((type) => <option key={type} value={type}>{type}</option>)}
            </select>
            <FieldErrors id={`${idPrefix}-expenseType-error`} messages={fieldErrors.expenseType} />
          </div>

          <div className="expense-field" data-field="amount">
            <label htmlFor={`${idPrefix}-amount`}>金额（元）</label>
            <input
              id={`${idPrefix}-amount`}
              name="amount"
              inputMode="decimal"
              placeholder="如 85.00"
              value={value.amount}
              disabled={locked}
              aria-invalid={errorProps("amount").invalid}
              aria-describedby={errorProps("amount").describedBy}
              onChange={(event) => patch({ amount: event.currentTarget.value })}
            />
            <FieldErrors id={`${idPrefix}-amount-error`} messages={fieldErrors.amount} />
          </div>

          <div className="expense-field" data-field="expenseDate">
            <label htmlFor={`${idPrefix}-expenseDate`}>费用日期</label>
            <input
              id={`${idPrefix}-expenseDate`}
              type="date"
              name="expenseDate"
              value={value.expenseDate}
              disabled={locked}
              aria-invalid={errorProps("expenseDate").invalid}
              aria-describedby={errorProps("expenseDate").describedBy}
              onChange={(event) => patch({ expenseDate: event.currentTarget.value })}
            />
            <FieldErrors id={`${idPrefix}-expenseDate-error`} messages={fieldErrors.expenseDate} />
          </div>

          <div className="expense-field" data-field="plateNumber">
            <label htmlFor={`${idPrefix}-plateNumber`}>车牌号</label>
            <input
              id={`${idPrefix}-plateNumber`}
              name="plateNumber"
              maxLength={32}
              placeholder="如 沪A12345"
              value={value.plateNumber}
              disabled={locked}
              aria-invalid={errorProps("plateNumber").invalid}
              aria-describedby={errorProps("plateNumber").describedBy}
              onChange={(event) => patch({ plateNumber: event.currentTarget.value })}
            />
            <FieldErrors id={`${idPrefix}-plateNumber-error`} messages={fieldErrors.plateNumber} />
          </div>

          <div className="expense-field span-2 shipment-field" data-field="shipmentNumber">
            <label htmlFor={`${idPrefix}-shipmentNumber`}>运单号</label>
            <input
              id={`${idPrefix}-shipmentNumber`}
              name="shipmentNumber"
              maxLength={64}
              placeholder="保留前导零，如 001234"
              value={value.shipmentNumber}
              disabled={locked || value.noShipment}
              aria-invalid={shipmentError.invalid}
              aria-describedby={shipmentError.describedBy}
              onChange={(event) => patch({ shipmentNumber: event.currentTarget.value })}
            />
            <label className="checkbox-label" htmlFor={`${idPrefix}-noShipment`}>
              <input
                id={`${idPrefix}-noShipment`}
                type="checkbox"
                name="noShipment"
                checked={value.noShipment}
                disabled={locked}
                onChange={(event) =>
                  patch(
                    event.currentTarget.checked
                      ? { noShipment: true, shipmentNumber: "" }
                      : { noShipment: false },
                  )}
              />
              本费用不关联运单
            </label>
            <FieldErrors
              id={`${idPrefix}-shipmentNumber-error`}
              messages={fieldErrors.shipmentNumber}
            />
          </div>

          <div className="expense-field span-2" data-field="receiptNumber">
            <label htmlFor={`${idPrefix}-receiptNumber`}>票号（选填）</label>
            <input
              id={`${idPrefix}-receiptNumber`}
              name="receiptNumber"
              maxLength={128}
              value={value.receiptNumber}
              disabled={locked}
              aria-invalid={errorProps("receiptNumber").invalid}
              aria-describedby={errorProps("receiptNumber").describedBy}
              onChange={(event) => patch({ receiptNumber: event.currentTarget.value })}
            />
            <FieldErrors
              id={`${idPrefix}-receiptNumber-error`}
              messages={fieldErrors.receiptNumber}
            />
          </div>
        </div>
      </section>

      <section className="expense-section" aria-label="票据照片">
        <h3>票据照片（1–5 张）</h3>
        <div className="expense-field" data-field="attachmentIds">
          <label htmlFor={`${idPrefix}-photos`}>上传发票、收费小票或支付截图</label>
          <input
            id={`${idPrefix}-photos`}
            name="photos"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            disabled={locked || value.attachments.length >= 5}
            onChange={handleFiles}
          />
          <p className="muted file-hint">支持 JPEG、PNG、WebP，单张最大 10 MiB，已选 {value.attachments.length}/5 张</p>
          {uploading && <p className="notice" role="status">正在上传票据照片…</p>}
          <FieldErrors
            id={`${idPrefix}-attachmentIds-error`}
            messages={fieldErrors.attachmentIds}
          />
          {value.attachments.length > 0 && (
            <div className="photo-grid editable-photos">
              {value.attachments.map((attachment) => (
                <figure className="photo-card" key={attachment.id} data-attachment-id={attachment.id}>
                  <button
                    type="button"
                    className="photo-preview-button"
                    aria-label={`预览已上传票据 ${attachment.filename}`}
                    onClick={() => setPreview(attachment)}
                  >
                    <img src={attachmentUrl(attachment.id)} alt={attachment.filename} />
                  </button>
                  <figcaption className="photo-card-footer">
                    <span className="photo-name muted">{attachment.filename}</span>
                    <button
                      type="button"
                      disabled={locked}
                      aria-label={`移除照片 ${attachment.filename}`}
                      onClick={() =>
                        patch({
                          attachments: valueRef.current.attachments.filter(
                            (item) => item.id !== attachment.id,
                          ),
                        })}
                    >
                      移除
                    </button>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="expense-section" aria-label="收款信息">
        <h3>收款信息</h3>
        <p className="muted file-hint">请填写本人收款信息，首次提交成功后将作为下次填写的默认值。</p>
        <div className="expense-grid">
          <div className="expense-field span-2" data-field="paymentMethod">
            <label htmlFor={`${idPrefix}-paymentMethod`}>收款方式</label>
            <select
              id={`${idPrefix}-paymentMethod`}
              name="paymentMethod"
              value={value.paymentMethod}
              disabled={locked}
              aria-invalid={errorProps("paymentMethod").invalid}
              aria-describedby={errorProps("paymentMethod").describedBy}
              onChange={(event) => patch({ paymentMethod: event.currentTarget.value })}
            >
              <option value="">请选择收款方式</option>
              {paymentMethodOptions.map((method) => (
                <option key={method} value={method}>{method}</option>
              ))}
            </select>
            <FieldErrors id={`${idPrefix}-paymentMethod-error`} messages={fieldErrors.paymentMethod} />
          </div>

          <div className="expense-field" data-field="payeeName">
            <label htmlFor={`${idPrefix}-payeeName`}>收款人姓名</label>
            <input
              id={`${idPrefix}-payeeName`}
              name="payeeName"
              maxLength={80}
              autoComplete="name"
              value={value.payeeName}
              disabled={locked}
              aria-invalid={errorProps("payeeName").invalid}
              aria-describedby={errorProps("payeeName").describedBy}
              onChange={(event) => patch({ payeeName: event.currentTarget.value })}
            />
            <FieldErrors id={`${idPrefix}-payeeName-error`} messages={fieldErrors.payeeName} />
          </div>

          <div className="expense-field" data-field="payeeAccount">
            <label htmlFor={`${idPrefix}-payeeAccount`}>收款账号</label>
            <input
              id={`${idPrefix}-payeeAccount`}
              name="payeeAccount"
              maxLength={128}
              value={value.payeeAccount}
              disabled={locked}
              aria-invalid={errorProps("payeeAccount").invalid}
              aria-describedby={errorProps("payeeAccount").describedBy}
              onChange={(event) => patch({ payeeAccount: event.currentTarget.value })}
            />
            <FieldErrors id={`${idPrefix}-payeeAccount-error`} messages={fieldErrors.payeeAccount} />
          </div>
        </div>
      </section>

      {preview && (
        <ImageLightbox
          id={preview.id}
          filename={preview.filename}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  );
}
