## ADDED Requirements

### Requirement: 进度查询
司机应能在手机端查询本人报销单及当前处理状态。（MUST）

#### Scenario: 司机在各次状态变化后查看本人记录
- **WHEN** 司机在各次状态变化后查看本人记录
- **THEN** 显示与财务端一致的当前状态

### Requirement: 处理通知
系统必须通知该单司机审核通过、审核未通过和已付款三个结果。（MUST）

#### Scenario: 审核通过
- **WHEN** 审核通过
- **THEN** 通知司机审核通过，单据待付款

#### Scenario: 审核未通过
- **WHEN** 审核未通过
- **THEN** 通知司机并包含财务填写的拒绝原因

#### Scenario: 财务成功登记付款
- **WHEN** 财务成功登记付款
- **THEN** 通知该单司机已付款
