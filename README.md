# 行途司机报销

本地教学应用，默认只监听回环地址。手机布局可在浏览器 375 像素宽度预览。测试账号与默认配置仅适合本机演示。

## 操作说明

1. 用 user 角色的司机账号登录，选择「新增报销」，填写单笔费用、金额、日期和报销人。选择「其他费用」时补充用途。车牌、运单号可留空。填写运单后，同账号、同运单、同日、同类、同金额的未拒绝单据会拦截重复申请。
2. 上传一张或多张 JPEG、PNG、WebP 图片，每张最多 10 MiB。上传失败可重试或移除。没有凭证时切换到「无票报销」并说明原因。切换时保留当前输入，只有当前所选模式的凭证或说明会提交。点击「下一步，核对报销单」检查金额、费用和凭证。「返回修改」保留填写内容，点击「确认提交」才生成报销单。重新申请也需核对。提交后在「我的记录」查看进度。拒绝单可通过「修改后重新申请」带入原图并提交新单。
3. 用 admin 角色的财务账号查看「待审核」，打开单据核对原图或无票说明。通过后转待付款。选择「拒绝申请」后填写原因并确认拒绝。仅在线下实际打款后，勾选确认并点击「登记已付款」。应用不会转账。点击刷新即可查看其他窗口的处理结果。

首页统计全部记录的笔数和金额。点击状态汇总可清除筛选并查看该状态下的单据。列表支持关键字、费用类型、仅无票和状态组合筛选，返回列表时保留筛选条件。

## 接口示例

在同源页面登录后使用会话 Cookie。司机 POST /api/claims，以下请求的 key 由客户端用 crypto.randomUUID() 生成，同一次超时重试沿用原键及内容。

```json
{"key":"f96b2b77-ac6e-465a-b60f-844a7ae2c610","claimant":"林师傅","category":"停车费","spent":"2026-12-20","amount":"20","waybill":"001","files":[],"noReceipt":true,"missing":"路边停车只收现金"}
```

有票时先 POST /api/attachments 上传图片原始字节，设置图片 Content-Type 和编码后的 x-filename。files 填返回的 ID 数组，noReceipt 为 false，省略 missing。可选 plate、purpose、source 对应车牌、用途、拒绝原单号。

- 提交返回 201 和 id，重试成功返回 200。司机 GET /api/claims，财务 GET /api/finance/claims，可加 ?status=pending、approved、paid 或 rejected。
- 本人及财务 GET /api/claims/{id} 查看详情，金额 cents 为分的字符串。凭证使用 GET /api/claims/{id}/attachments/{fileId}。
- 财务向 /api/claims/{id}/approve 提交 {}，或向 /reject 后缀提交 {"reason":"请补充地点"}。实际付款后向 /api/claims/{id}/mark-paid 提交 {"confirmed":true}。成功返回相同 id 和新状态。
- 400 表示字段无效，401 会话失效，403 角色错误，404 资源不可见，409 为状态或重复冲突，duplicate 指向已有申请。413 表示超限，415 表示格式错误。

## 升级与回退

暂停写入，使用 pg_dump -Fc 备份专用库并复制 APP_UPLOAD_DIR（含旧版 receipts 目录，如存在）。先在独立库用 pg_restore 恢复副本并指向附件副本。启动后核对旧账号和原图，再升级主库。0004 仅增加业务表，不改变既有登录和附件表。回退时停止新服务并切回原版代码，重新构建，沿用同一数据库与文件路径，保留新增表与历史。恢复处理前核对线下付款，避免重复打款。

## 本地启动

准备 Deno 2.8 和 PostgreSQL 16。从仓库根目录执行。

```sh
cp -n .env.local.example .env.local
docker compose up -d --wait postgres
deno task build
deno task start
```

打开 <http://127.0.0.1:8001/>。应用启动时执行数据库迁移并创建测试账号。已有本机数据库时，填写 `DATABASE_URL` 并继续使用现有数据库服务。升级已有安装时，保留原来的数据库地址和 `APP_UPLOAD_DIR`，即可继续使用已有账号和文件。

| 测试账号 | 密码 |
| --- | --- |
| `user` | `user-local` |
| `admin` | `admin-local` |
| `user2` | `user2-local` |

在 `.env.local` 设置 `APP_SEED_SECOND_USER=1` 并重启后，可使用 `user2`。

## 模型配置

在 `.env.local` 填写以下变量，然后重启应用。

| 变量 | 用途 |
| --- | --- |
| `LLM_BASE_URL` | OpenAI 兼容接口基址，通常以 `/v1` 结尾 |
| `LLM_API_KEY` | 模型服务密钥 |
| `LLM_TEXT_MODEL` | 文本模型名 |
| `LLM_VISION_MODEL` | 支持图片输入的模型名 |

手工报销无需上述模型配置。原识别接口保留，报销页面不会调用。

## 开发与检查

`frontend/src/` 是 React 前端，`local/server.ts` 是本地服务入口，`local/migrations/` 存放数据库迁移。

```sh
deno task check
deno task build
deno test --allow-env backend/model_test.ts
deno test --allow-env backend/claimRules_test.ts
```

在独立测试库启用第二司机并启动应用，PowerShell 中设置 `$env:CLAIMS_TEST_ORIGIN='http://127.0.0.1:8001'` 后执行 `deno test --allow-env --allow-net tests/claims_test.ts`。测试创建真实样例单据和图片，仅用于测试库。

代码协作约定见 [AGENTS.md](AGENTS.md)。
