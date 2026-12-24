## ADDED Requirements

### Requirement: 审核结果通知
系统 SHALL 在财务审核通过和审核不通过时通知司机；审核不通过的通知 SHALL 包含财务填写的拒绝原因。

#### Scenario: 审核通过通知
- **WHEN** 财务审核通过一张报销单
- **THEN** 司机收到审核通过通知

#### Scenario: 拒绝通知含原因
- **WHEN** 财务填写拒绝原因"票据模糊"并审核不通过
- **THEN** 司机收到的通知中包含"票据模糊"

### Requirement: 付款通知
系统 SHALL 在财务标记已付款后通知司机。

#### Scenario: 已付款通知
- **WHEN** 财务将一张待付款报销单标记为已付款
- **THEN** 司机收到已付款通知

#### Scenario: 未标记不通知
- **WHEN** 报销单审核通过但财务尚未标记已付款
- **THEN** 司机不会收到已付款通知
