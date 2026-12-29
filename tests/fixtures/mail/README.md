# 邮件合成夹具

本目录只包含合成的测试样本，不包含真实账号、真实邮件或真实凭据：

- `plain-text.eml`：纯文本 EML。
- `html-and-attachment.eml`：HTML 正文与 CSV 附件。
- `two-messages.mbox`：两封邮件的 MBOX 样本。

所有邮箱地址均使用保留域 `example.test`。样本由 `tests/unit/mailFixtures.test.ts` 解析校验；后续导入/导出与迁移测试应复用这些文件，并继续保持无真实个人数据。

