import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Form, Input, Space, Typography } from "antd";
import { inspectAdminPortalSessionInput } from "@team-manager/shared";
import { ProductModal, useProductMessage } from "../../components/ProductOverlays.js";
import { unifiedApi } from "../../unifiedApi.js";
import { errorMessage } from "../../api.js";

export function AdminSessionModal({
  accountId,
  accountEmail,
  open,
  onClose,
  onSaved,
}: {
  accountId: string;
  accountEmail: string;
  open: boolean;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const productMessage = useProductMessage();
  const [rawInput, setRawInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) {
      setRawInput("");
      setError("");
      setSaving(false);
    }
  }, [open]);

  const inspection = useMemo(() => {
    if (!rawInput.trim()) return undefined;
    return inspectAdminPortalSessionInput(rawInput);
  }, [rawInput]);

  const handleSave = async () => {
    if (!rawInput.trim()) {
      setError("请粘贴 admin.openai.com Cookie 字符串或 cookies JSON");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const status = await unifiedApi.saveAccountAdminSession(accountId, {
        raw: rawInput.trim(),
        source: "web_manual_import",
      });
      productMessage.success(`Admin Console Session 已保存（${status.cookieCount} 个 Cookie）`);
      await onSaved();
      onClose();
    } catch (reason) {
      setError(errorMessage(reason, "Admin Console Session 保存失败"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ProductModal
      title={`导入 Admin Console Session · ${accountEmail}`}
      open={open}
      onCancel={onClose}
      width={680}
      footer={(
        <Space>
          <Button onClick={onClose} disabled={saving}>取消</Button>
          <Button
            type="primary"
            loading={saving}
            disabled={!rawInput.trim() || inspection?.valid === false}
            onClick={() => void handleSave()}
          >
            加密保存
          </Button>
        </Space>
      )}
    >
      <Space direction="vertical" size={14} className="panel-stack">
        <Alert
          type="info"
          showIcon
          message="支持 Cookie Header 字符串或浏览器 / Playwright cookies JSON 数组"
          description="admin.openai.com 使用独立 Cookie 会话（含 oai-access-token.*、__session.*、admin-portal-auth-cookie-generation 等）。保存时将使用应用密钥加密入库，不影响现有 chatgpt.com Session。"
        />
        {error && <Alert type="error" showIcon message={error} />}
        <Form layout="vertical">
          <Form.Item label="admin.openai.com Cookie 内容">
            <Input.TextArea
              aria-label="admin.openai.com Cookie 内容"
              rows={8}
              value={rawInput}
              onChange={(event) => {
                setRawInput(event.target.value);
                setError("");
              }}
              placeholder='粘贴 "admin-portal-auth-cookie-generation=...; oai-access-token.xxx=...; __session.xxx=..." 或 Playwright context.cookies() JSON 数组'
              spellCheck={false}
            />
          </Form.Item>
        </Form>
        {inspection && (
          <Alert
            type={inspection.valid ? (inspection.hasAuthCookie ? "success" : "warning") : "error"}
            showIcon
            message={inspection.message}
            description={inspection.valid && inspection.tenantId
              ? <Typography.Text type="secondary">识别到 Tenant ID：{inspection.tenantId}</Typography.Text>
              : undefined}
          />
        )}
      </Space>
    </ProductModal>
  );
}
