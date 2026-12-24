# Proposal

## Why

司机在手机上报销垫付费用时需要少填信息，财务需要可查、可核对的单据和凭证。本变更将《司机垫付费用报销需求文档》首版纳入 OpenSpec，基于本地提交 `7b9ce3d` 跟踪已实现功能与剩余验收工作。

## What Changes

- 司机登录后通过聊天和照片填报，核对信息、补齐必填项并确认是否继续提交可能重复的单据。
- 财务直接审核，退回时保留原因并允许原单重提。线下付款后单独登记。
- 司机查询本人记录并接收三类通知。用独立任务跟踪业务确认与公司系统对接。

## Capabilities

### New Capabilities

- `claim-access` — 账号与数据权限
- `claim-intake` — 聊天填报与识别
- `claim-submission` — 查重与修改
- `finance-review` — 财务审核与付款
- `claim-notifications` — 司机查询与通知

### Modified Capabilities

无。仓库此前没有 OpenSpec 规格。

## Impact

涉及 React 手机端和电脑端、Deno 会话与附件服务、报销 API、识别服务以及 PostgreSQL 迁移。此次仅建立规格和任务清单，不修改运行中的业务逻辑。
