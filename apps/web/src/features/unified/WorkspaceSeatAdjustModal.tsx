import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Descriptions, Form, InputNumber, Space, Switch, Tag, Typography } from "antd";
import type {
  AdminPortalSessionStatusView,
  BillingDetailView,
  SubscriptionDetailView,
  WorkspaceDetailView,
  WorkspaceSeatAdjustPreviewView,
  WorkspaceSeatAdjustUpdateResultView,
} from "@team-manager/shared";
import { ProductModal, useProductMessage } from "../../components/ProductOverlays.js";
import { formatMoney } from "../../components/OperationalDataPanels.js";
import { formatTime } from "../../components/ProductPrimitives.js";
import { unifiedApi } from "../../unifiedApi.js";
import { errorMessage } from "../../api.js";

interface SeatAdjustFormValues {
  defaultSeats: number;
  proliteSeats: number;
  autoApplySeatsPromo: boolean;
}

export function WorkspaceSeatAdjustModal({
  workspace,
  accountId,
  adminSession,
  subscription,
  billing,
  open,
  onClose,
  onUpdated,
}: {
  workspace: WorkspaceDetailView;
  accountId: string;
  adminSession?: AdminPortalSessionStatusView;
  subscription?: SubscriptionDetailView;
  billing?: BillingDetailView;
  open: boolean;
  onClose: () => void;
  onUpdated: (result: WorkspaceSeatAdjustUpdateResultView) => Promise<void>;
}) {
  const productMessage = useProductMessage();
  const [form] = Form.useForm<SeatAdjustFormValues>();
  const [preview, setPreview] = useState<WorkspaceSeatAdjustPreviewView>();
  const [busy, setBusy] = useState<"preview" | "submit">();
  const [error, setError] = useState("");

  const occupied = useMemo(() => {
    let defaultCount = 0;
    let proliteCount = 0;
    for (const member of workspace.members) {
      if (member.status !== "active") continue;
      if (member.seatType === "default") defaultCount += 1;
      else if (member.seatType === "prolite") proliteCount += 1;
    }
    for (const invite of workspace.invitations) {
      if (invite.status !== "pending") continue;
      if (invite.seatType === "default") defaultCount += 1;
      else if (invite.seatType === "prolite") proliteCount += 1;
    }
    const billingDefault = billing?.seatTypeCounts?.default ?? 0;
    const billingProlite = billing?.seatTypeCounts?.prolite ?? 0;
    const d = Math.max(defaultCount, billingDefault);
    const p = Math.max(proliteCount, billingProlite);
    return { default: d, prolite: p, total: d + p };
  }, [workspace.members, workspace.invitations, billing?.seatTypeCounts]);

  const currentDefaultEntitled = billing?.billingSchedule?.currentSeatCounts?.default
    ?? subscription?.fixedSeatCapacity
    ?? Math.max(occupied.default, 2);
  const currentProliteEntitled = billing?.billingSchedule?.currentSeatCounts?.prolite ?? occupied.prolite;
  const adminConfigured = adminSession?.configured === true;

  useEffect(() => {
    if (open) {
      const initialDefault = Math.max(occupied.default, currentDefaultEntitled);
      const initialProlite = Math.max(occupied.prolite, currentProliteEntitled);
      form.setFieldsValue({
        defaultSeats: initialDefault,
        proliteSeats: initialProlite,
        autoApplySeatsPromo: true,
      });
      setPreview(undefined);
      setError("");
      setBusy(undefined);
    } else {
      form.resetFields();
      setPreview(undefined);
      setError("");
      setBusy(undefined);
    }
  }, [open, form, occupied.default, occupied.prolite, currentDefaultEntitled, currentProliteEntitled]);

  const handlePreview = async (values: SeatAdjustFormValues) => {
    setBusy("preview");
    setError("");
    try {
      const result = await unifiedApi.previewWorkspaceSeats(workspace.id, {
        executorAccountId: accountId,
        defaultSeats: values.defaultSeats,
        proliteSeats: values.proliteSeats,
        autoApplySeatsPromo: values.autoApplySeatsPromo,
      });
      setPreview(result);
    } catch (reason) {
      setPreview(undefined);
      setError(errorMessage(reason, "席位变更预览失败"));
    } finally {
      setBusy(undefined);
    }
  };

  const handleSubmit = async () => {
    if (!preview) return;
    setBusy("submit");
    setError("");
    try {
      const result = await unifiedApi.updateWorkspaceSeats(workspace.id, {
        executorAccountId: accountId,
        defaultSeats: preview.requestedSeats.default,
        proliteSeats: preview.requestedSeats.prolite,
        autoApplySeatsPromo: form.getFieldValue("autoApplySeatsPromo") !== false,
        flowId: preview.flowId,
        mutationAttemptId: preview.mutationAttemptId,
        prorationQuoteId: preview.prorationQuoteId ?? null,
      });
      if (result.refreshed) {
        productMessage.success("席位数已提交调整，订阅与账单已刷新");
      } else {
        productMessage.warning(`席位数已提交调整，但账单自动刷新失败：${result.refreshError ?? "请手动刷新确认"}`);
      }
      await onUpdated(result);
      onClose();
    } catch (reason) {
      setError(errorMessage(reason, "席位变更提交失败"));
    } finally {
      setBusy(undefined);
    }
  };

  const proposedZeroRenewal = preview !== undefined && preview.proposedRecurring.amountDue.amount === 0;

  return (
    <ProductModal
      title={`调整 Workspace 席位数 · ${workspace.name ?? workspace.externalId}`}
      open={open}
      onCancel={onClose}
      width={680}
    >
      <Space direction="vertical" size={16} className="panel-stack">
        {!adminConfigured && (
          <Alert
            type="warning"
            showIcon
            message="当前执行账号尚未配置 Admin Console Session"
            description="调整席位数需要 admin.openai.com 的独立 Cookie 会话。请先前往该账号的「账号管理」Tab 导入 Admin Console Session。"
          />
        )}
        {adminConfigured && adminSession?.status === "invalid" && (
          <Alert
            type="error"
            showIcon
            message="Admin Console Session 已失效"
            description="最近一次检查返回 401，请前往「账号管理」Tab 重新导入 admin.openai.com 会话 Cookie。"
          />
        )}
        <Alert
          type="info"
          showIcon
          message="安全闸门：先预览确认费用与折扣，再提交变更"
          description={`当前固定席位权益容量：${subscription?.fixedSeatCapacity ?? "未知"}；当前已占用固定席位：Standard ${occupied.default} / Premium ${occupied.prolite}（共 ${occupied.total}）。目标席位数不能低于当前已占用数。`}
        />
        {error && <Alert type="error" showIcon message={error} />}

        <Form<SeatAdjustFormValues>
          form={form}
          layout="vertical"
          onFinish={handlePreview}
          onValuesChange={() => {
            setPreview(undefined);
            setError("");
          }}
        >
          <div className="responsive-form-grid">
            <Form.Item
              name="defaultSeats"
              label="目标 Standard 席位数 (default)"
              extra={`至少 ${Math.max(occupied.default, 0)}（当前已占用 ${occupied.default}）`}
              rules={[
                { required: true, message: "请输入目标 Standard 席位数" },
                { type: "number", min: occupied.default, message: `不能小于当前已占用 Standard 席位数 (${occupied.default})` },
              ]}
            >
              <InputNumber min={occupied.default} max={billing?.seatOptions?.maximumTotalSeats ?? 500} precision={0} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item
              name="proliteSeats"
              label="目标 Premium 席位数 (prolite)"
              extra={`至少 ${Math.max(occupied.prolite, 0)}（当前已占用 ${occupied.prolite}）`}
              rules={[
                { required: true, message: "请输入目标 Premium 席位数" },
                { type: "number", min: occupied.prolite, message: `不能小于当前已占用 Premium 席位数 (${occupied.prolite})` },
              ]}
            >
              <InputNumber min={occupied.prolite} max={billing?.seatOptions?.maximumTotalSeats ?? 500} precision={0} style={{ width: "100%" }} />
            </Form.Item>
          </div>
          <Form.Item
            name="autoApplySeatsPromo"
            label="自动应用席位折扣 / 优惠"
            valuePropName="checked"
          >
            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
          </Form.Item>
          <Button htmlType="submit" loading={busy === "preview"} disabled={!adminConfigured || busy === "submit"}>
            预览变更
          </Button>
        </Form>

        {preview && (
          <Space direction="vertical" size={12} className="panel-stack">
            {proposedZeroRenewal && (
              <Alert
                type="success"
                showIcon
                message="变更后下期预计应付 0 元（折扣已覆盖全部席位费用）"
                description={`新周期小计 ${formatMoney(preview.proposedRecurring.subtotalAmount, preview.currency)}，折扣减免 ${formatMoney(preview.proposedRecurring.discountAmount, preview.currency)}，下期应付 ${formatMoney(preview.proposedRecurring.amountDue.amount, preview.currency)}。`}
              />
            )}
            <Descriptions
              bordered
              size="small"
              column={1}
              items={[
                {
                  key: "effective",
                  label: "生效时机",
                  children: (
                    <Space>
                      <Tag color={preview.changeEffectiveAt === "renewal" ? "blue" : "orange"}>
                        {effectiveAtLabel(preview.changeEffectiveAt)}
                      </Tag>
                      {preview.effectiveOn && <Typography.Text type="secondary">{formatTime(preview.effectiveOn)}</Typography.Text>}
                    </Space>
                  ),
                },
                {
                  key: "current",
                  label: "当前周期费用",
                  children: recurringSummaryText(preview.currentRecurring, preview.currency),
                },
                {
                  key: "proposed",
                  label: "变更后周期费用",
                  children: <Typography.Text strong>{recurringSummaryText(preview.proposedRecurring, preview.currency)}</Typography.Text>,
                },
                {
                  key: "due",
                  label: "当前账期应付",
                  children: `${formatMoney(preview.amountDue.amount, preview.currency)}（不含税 ${formatMoney(preview.amountDue.amountExcludingTax, preview.currency)}，税 ${formatMoney(preview.amountDue.taxAmount, preview.currency)}）`,
                },
                ...(preview.defaultPaymentMethod ? [{
                  key: "payment",
                  label: "默认支付方式",
                  children: `${(preview.defaultPaymentMethod.brand ?? "Card").toUpperCase()} ·••• ${preview.defaultPaymentMethod.last4 ?? "—"}`,
                }] : []),
              ]}
            />
            <Space wrap>
              <Button
                type="primary"
                loading={busy === "submit"}
                disabled={busy === "preview"}
                onClick={() => void handleSubmit()}
              >
                确认提交席位变更
              </Button>
              <Typography.Text type="secondary">
                提交后将自动刷新 Workspace 订阅与账单状态。
              </Typography.Text>
            </Space>
          </Space>
        )}
      </Space>
    </ProductModal>
  );
}

function effectiveAtLabel(value?: string): string {
  if (value === "renewal") return "下次续费时生效";
  if (value === "immediate") return "立即生效";
  return value || "以上游账单周期为准";
}

function recurringSummaryText(
  recurring: WorkspaceSeatAdjustPreviewView["currentRecurring"],
  currency: string,
): string {
  const seats = recurring.seatQuantities
    .filter((item) => item.quantity > 0 || item.seatType === "default")
    .map((item) => `${item.seatType === "prolite" ? "Premium" : "Standard"} ${item.quantity}`)
    .join(" + ");
  const interval = recurring.priceInterval === "year" ? "年付" : recurring.priceInterval === "month" ? "月付" : "";
  return [
    seats || "—",
    interval,
    `小计 ${formatMoney(recurring.subtotalAmount, currency)}`,
    `折扣 -${formatMoney(recurring.discountAmount, currency)}`,
    `应付 ${formatMoney(recurring.amountDue.amount, currency)}`,
  ].filter(Boolean).join(" · ");
}
