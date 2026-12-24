# 司机垫付费用报销 · 首版

## Why

司机垫付后需整理信息和票据，财务还需逐笔收集核对。通过聊天识别、司机确认和按状态处理，让司机少填字段，让财务能在同一单据上审核并登记付款。

## What Changes

- 手机端逐笔报销，支持高速费、停车费、油费、电费。缺项必须补齐，疑似重复允许继续。
- 财务直接审核，退回后沿用原单。线下付款后手动登记，司机可查进度并接收结果。
- [流程与待确认事项](design.md) · [实施清单](tasks.md)

## Capabilities

### New Capabilities

- `claim-access` 身份与数据权限（原文验收 1、7） · [查看规格](specs/claim-access/spec.md)
- `chat-intake` 手机聊天录入与核对（原文验收 1、2） · [查看规格](specs/chat-intake/spec.md)
- `claim-submission` 查重、提交与原单修改（原文验收 1、3、4、5） · [查看规格](specs/claim-submission/spec.md)
- `finance-review` 财务工作台与审核（原文验收 5、6、7） · [查看规格](specs/finance-review/spec.md)
- `payment-record` 线下打款与付款登记（原文验收 6） · [查看规格](specs/payment-record/spec.md)
- `driver-tracking` 本人查询与通知（原文验收 5、6、7） · [查看规格](specs/driver-tracking/spec.md)

### Modified Capabilities

当前工作区没有既有规格。

## Impact

涉及公司账号、手机聊天和记录页、凭证存储与识别、报销服务、财务电脑端及通知渠道。首版不执行线上打款。
