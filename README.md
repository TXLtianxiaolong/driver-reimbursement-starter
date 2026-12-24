# 途账 · 司机垫付费用报销

沿用 starter 的 React、Deno 2.8、PostgreSQL 16、本地会话与私有附件。适用于单机演示，默认监听 http://127.0.0.1:8001/ 。移动端布局可用浏览器设备模拟查看。未开放局域网访问。

## 本地启动

在仓库根目录准备 Deno 2.8 和 PostgreSQL 16。首次启动将 `.env.local.example` 复制为 `.env.local`。已有安装保留原数据库地址、上传目录与配置。可用 Docker Compose 启动数据库，有现成的 PostgreSQL 时跳过第一行，先确保目标库已创建。

```sh
docker compose up -d --wait postgres
deno task build
deno task start
```

启动自动执行增量迁移及创建缺失的测试账号。使用普通窗口与隐私窗口分别登录，避免同一浏览器共享登录状态。

|身份|本地账号|本地密码|
|---|---|---|
|司机|user|user-local|
|财务|admin|admin-local|
|第二位司机（设置 APP_SEED_SECOND_USER=1 后重启）|user2|user2-local|

## 走查一笔报销

1. 司机点「新建报销」，发送「今天停车费 25 元，粤B12345，运单号 YD0123」。先发一张主凭证，核对预填字段，可在表单中点「补充凭证」再加一至两张。发票、小票或支付截图均可，支持 JPEG、PNG 或 WebP，每张最大 10 MiB。四类费用分别提交。
2. 在「我的报销」打开待审核记录，可修改信息或更换照片。报销人由登录身份决定。金额用分保存，日期按费用发生日。相同司机、类型、费用日期、运单号与金额的其他单据触发二次确认，排除本人审核未通过的单据。车牌和运单号去除首尾空白并转大写，未对接外部台账。
3. 财务可组合筛选司机、费用类型和日期，默认费用日期，可切换为首次提交日（北京时间）。打开原件，填写原因后退回。司机从消息或原单重新提交。处理记录按版本保留字段和票据。若双方同时操作，仅首次保存的版本生效，另一方须重新打开核对。
4. 财务按公司台账核对司机姓名及收款账号，核实线下转账成功后填写付款回执编号（1 至 64 字）并确认。系统不转账，不保存银行账号。付款回执编号与司机的费用支付流水号分开。司机本人和财务可查看全部历史及旧票据。审核、退回和付款结果提交后发送站内通知。未送达时服务启动及每 5 秒自动补发，同单同版本只投递一次。前台每 12 秒刷新。

## 识别与审查

一条消息只填写一笔费用。若提示多笔或多个金额，直接编辑原消息后重发。消息、票据和已有字段不一致时，系统保留已填值并列出差异，核对表单后再确认提交。

未配模型时使用本地规则提取中文费用消息。Windows 可在 `.env.local` 设置 `APP_WINDOWS_OCR=1`，重启后使用系统 OCR 后备识别，需要 Windows PowerShell 和中文 OCR 语言包。上传图片以标准输入传给固定脚本，单次限时 12 秒。识别不可用或结果不准时请在表单手动补齐。

如需外部识别，另行在服务端配置 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_TEXT_MODEL` 和 `LLM_VISION_MODEL`。启用后消息及票据将发往该服务，使用前应确认数据授权。独立代码复核命令 `deno task review` 从仓库上一级的 `.env.review` 读取 `QWEN_REVIEW_KEY`，仅输入已脱敏的代码。详见 AGENTS.md。

## 验证

本机演示使用 8108、receipt_demo 数据库和 ../demo-receipts 目录。自动化测试使用 8118、qa_claims 数据库和 ../qa-receipts 目录。自动化用例会上传黑色像素或纯色图片，请勿共用数据库或附件目录。

手机端浏览器回归需先按下文启动 8118 独立测试服务。在安装了 Node.js 和 Edge 的环境中，从仓库上一级目录执行 `npm install --no-save playwright-core@1.66.1`，再从仓库根目录执行 `node tools/claim-browser.mjs`。该脚本固定模型识别返回值，真实上传测试图并写入两张测试单，检查金额、拆单拦截、冲突确认与重复提醒。

```sh
deno task check
deno task build
deno test --allow-env --allow-read --allow-ffi backend/model_test.ts local/claims_test.ts local/receipt_checks_test.ts
```

集成用例默认跳过。另建空白测试数据库和独立上传目录，在独立终端中指定 `DATABASE_URL`、`APP_UPLOAD_DIR`、`APP_SEED_SECOND_USER=1`、`APP_PORT=8118`，启动测试服务。PowerShell 中执行以下命令，会在测试库写入模拟单据。

```powershell
$env:CLAIM_TEST='1'
deno test --allow-env --allow-read --allow-ffi --allow-net=127.0.0.1:8118 backend/model_test.ts local/claims_test.ts local/receipt_checks_test.ts
```

本地演示使用模拟台账。运单号和车牌必须匹配，未收录、查询失败或不匹配均不能提交。完整对照表和七项验收结果见 [验收报告](openspec/changes/driver-reimbursement-v1/acceptance.md)。正式验收仍需接入公司已有账号并验证授权及撤权。

## 并发与付款回归

同一版本先保存成功的一方生效，另一方点击「查看最新版本」重新核对。付款登记须先填写回执编号并勾选线下付款成功，再核对弹窗中的收款人、运单号、编号和金额。取消或按 Esc 可退出。

仅在隔离测试环境运行。让 8118 测试服务和当前终端的 DATABASE_URL 指向本机 55433 端口的 qa_claims 库，启用第二司机。浏览器测试需要 playwright-core 和 Edge。

```powershell
$env:CLAIM_TEST='1'
$env:CLAIM_RACE_TEST='1'
deno test --allow-env --allow-read --allow-ffi --allow-net=127.0.0.1:8118,127.0.0.1:55433 local/claims_test.ts --filter "/6[.][34]/"
node tools/conflict-browser.mjs
```

## 票据查重

- 同一司机的费用类型、费用日期、运单号与金额四项相同会触发提醒。所有本人查重均排除原单和审核未通过单，比较待审核、待付款、已付款单的最新版本。重提后恢复参与。
- 发票号码与支付流水号分别匹配，均可选填。统一全角字符、大小写，去除空格和短横线，保留前导零。表单号码及服务端本地 OCR 提取的号码均作为线索。仅限核对，不代表发票验真。
- 服务端用 SHA-256 比对文件内容，另将去边后的 128×128 灰度图提取边缘，按四个直角方向比较。相似度至少 0.98 时提示；若双方有至少两个 OCR 数字片段且完全不重合，阈值提高至 0.998。数字片段高度重合时辅助识别裁切、重截图等变体。无 OCR 时仍能按同图、轮廓和已填写的号码匹配。严重裁剪、低清图、相同模板和 OCR 错误可能造成漏报或误报。
- 司机只看本人的原因。财务在当前状态分类中选择「只看疑似重复」，打开红色标记的记录，展开「并排对比报销单与原件」。关联单跨司机、跨状态，支持切换多张关联单。合理的拆单可能共享票据，需要人工核对。
- 首次启动补建当前票据索引。该实现面向本机小规模试用，首次建索引与新图比对耗时随票据数量增长。系统不会因风险标记自动拒绝或变更付款状态。
