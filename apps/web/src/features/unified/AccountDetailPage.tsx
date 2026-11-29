import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  Select,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography,
} from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import { ProductModal, useProductMessage, useProductModal } from "../../components/ProductOverlays.js";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import type {
  AutomationOperationView,
  UnifiedAccountDetailView,
} from "@team-manager/shared";
import {
  unifiedApi,
  type AccountActivityView,
  type CredentialPoolGroupView,
  type PersonalSpaceDetailView,
} from "../../unifiedApi.js";
import {
  AccountActionButtons,
  AccountActionModals,
} from "./AccountActions.js";
import {
  actionModalFromParams,
  setAccountActionInParams,
  type AccountActionModal,
  type AccountActionSummary,
  lifecycleLabel,
  operationStatusLabel,
  primaryPlanLabel,
  accountDetailDescription,
} from "./accountActionsModel.js";
import { LoadBoundary, PageHeader, formatTime } from "../../components/ProductPrimitives.js";
import { ActivityTimeline, BillingSummary, SubscriptionSummary } from "../../components/OperationalDataPanels.js";
import { AccountOperationSummary } from "./AccountOperationSummary.js";
import { operationTypeLabel } from "./operationUiModel.js";
import { OperationDrawer } from "../../components/OperationDrawer.js";
import { SubscriptionPaymentMethodModal } from "../../components/SubscriptionPaymentMethodModal.js";
import { errorMessage } from "../../api.js";
import { useUrlPagination } from "../../components/urlPagination.js";
import { AccountWorkspacePanel } from "./AccountWorkspacePanel.js";
import { AccountDeletionModal } from "./AccountDeletionModal.js";
import { AdminSessionModal } from "./AdminSessionModal.js";
import {
  resolvePersonalSpaceTab,
  selectPersonalSpaceTabParams,
  type PersonalSpaceTab,
} from "./accountPersonalModel.js";

export function AccountDetailPage() {
  const productMessage = useProductMessage();
  const { accountId } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [account, setAccount] = useState<UnifiedAccountDetailView>();
  const [personal, setPersonal] = useState<PersonalSpaceDetailView>();
  const [activity, setActivity] = useState<AccountActivityView[]>([]);
  const [poolGroups, setPoolGroups] = useState<CredentialPoolGroupView[]>([]);
  const [error, setError] = useState("");
  const [optionalErrors, setOptionalErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const load = async () => {
    if (!accountId) return;
    setLoading(true);
    setError("");
    try {
      const nextAccount = await unifiedApi.account(accountId);
      setAccount(nextAccount);
      const optional = await Promise.allSettled([
        unifiedApi.personalSpace(accountId),
        unifiedApi.accountActivity(accountId),
        unifiedApi.credentialPoolGroups(),
      ]);
      setOptionalErrors(optional.flatMap((result) => result.status === 'rejected' ? [(result.reason as Error).message] : []));
      if (optional[0].status === "fulfilled") setPersonal(optional[0].value);
      if (optional[1].status === "fulfilled") setActivity(optional[1].value);
      if (optional[2].status === "fulfilled") setPoolGroups(optional[2].value);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, [accountId]);
  const tab = params.get("tab") ?? "overview";
  const accountAction = actionModalFromParams(params);
  const selectedOperation = useMemo(
    () => account?.operations.find((item) => item.id === params.get("operationId")),
    [account, params],
  );
  const setUrl = (key: string, value?: string) => {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    setParams(next);
  };
  const openAccountAction = (action: AccountActionModal) =>
    setParams(setAccountActionInParams(params, action, account?.id));
  const closeAccountAction = () =>
    setParams(setAccountActionInParams(params));
  const showCreatedOperation = (operation: AutomationOperationView) => {
    const next = setAccountActionInParams(params);
    next.set("operationId", operation.id);
    setParams(next);
  };
  return (
    <LoadBoundary
      loading={loading && !account}
      error={!account ? error : undefined}
      onRetry={load}
    >
      {account && (
        <Space direction="vertical" size={16} className="panel-stack">
          {error && (
            <Alert
              type="error"
              showIcon
              closable
              message={error}
              onClose={() => setError("")}
            />
          )}
          {optionalErrors.length > 0 && (
            <Alert type="warning" showIcon message="部分账号资料读取失败" description={optionalErrors.join('；')} />
          )}
          <Card>
            <PageHeader
              title={account.email}
              description={accountDetailDescription(account.group.name, account.remark)}
              actions={
                <>
                  <AccountActionButtons onOpen={openAccountAction} />
                  <Button
                    danger
                    onClick={() => setUrl("delete", "1")}
                  >
                    彻底删除账号
                  </Button>
                </>
              }
            />
          </Card>
          <Card>
            <Tabs
              activeKey={tab}
              onChange={(value) => setUrl("tab", value)}
              items={[
                {
                  key: "overview",
                  label: "概览",
                  children: <Overview account={account} openOperation={(id) => setUrl("operationId", id)} />,
                },
                {
                  key: "management",
                  label: "账号管理",
                  children: (
                    <Management account={account} onAccountChanged={load} />
                  ),
                },
                {
                  key: "personal",
                  label: "个人空间",
                  children: (
                    <PersonalPanel
                      account={account}
                      personal={personal}
                      onPersonalChanged={setPersonal}
                    />
                  ),
                },
                {
                  key: "workspaces",
                  label: `Workspaces (${account.workspaces.length})`,
                  children: (
                    <AccountWorkspacePanel
                      account={account}
                      poolGroups={poolGroups}
                      onAccountChanged={load}
                    />
                  ),
                },
                {
                  key: "operations",
                  label: `操作记录 (${account.operations.length})`,
                  children: (
                    <Operations
                      operations={account.operations}
                      open={(id) => setUrl("operationId", id)}
                    />
                  ),
                },
                {
                  key: "activity",
                  label: `活动日志 (${activity.length})`,
                  children: <ActivityTimeline value={activity}/>,
                },
              ]}
            />
          </Card>
          <AccountActionModals
            account={account as AccountActionSummary}
            action={accountAction}
            onClose={closeAccountAction}
            onChanged={load}
            onOperationCreated={showCreatedOperation}
          />
          <OperationDrawer
            operation={selectedOperation}
            operationId={params.get("operationId") ?? undefined}
            open={Boolean(params.get("operationId"))}
            onClose={() => setUrl("operationId")}
            onChanged={load}
          />
          <AccountDeletionModal
            accountId={account.id}
            email={account.email}
            open={params.get("delete") === "1"}
            onClose={() => setUrl("delete")}
            onDeleted={() => navigate("/accounts")}
          />
        </Space>
      )}
    </LoadBoundary>
  );
}

function Overview({
  account,
  openOperation,
}: {
  account: UnifiedAccountDetailView;
  openOperation: (id: string) => void;
}) {
  const invalidContexts = account.accessContexts.filter((item) => item.status === "invalid");
  return (
    <Space direction="vertical" size={16} className="panel-stack">
      {(account.isBanned || account.lastError) && <Alert type="error" showIcon message="账号需要处理" description={[
        account.isBanned ? "人工封号" : "",
        account.lastError,
      ].filter(Boolean).join("；")} />}
      {invalidContexts.length > 0 && <Alert
        type="warning"
        showIcon
        message="访问凭证需要刷新"
        description={`${invalidContexts.length} 个访问上下文的 Access Token 无效或过期；这不代表账号登录失效。`}
      />}
      {account.latestOperation && <AccountOperationSummary operation={account.latestOperation} onOpen={openOperation} />}
      <Descriptions
        bordered
        column={{ xs: 1, sm: 2 }}
        items={[
        { key: "group", label: "分组", children: account.group.name },
        {
          key: "plan",
          label: "主套餐",
          children: <Space><Tag color="blue">{primaryPlanLabel(account.primaryPlan)}</Tag><Typography.Text type="secondary">{lifecycleLabel(account.primaryPlanLifecycle)}</Typography.Text></Space>,
        },
        { key: "health", label: "访问凭证健康", children: invalidContexts.length > 0 ? <Tag color="warning">存在异常</Tag> : account.accessContexts.length > 0 && account.accessContexts.every((item) => item.status === "valid") ? <Tag color="success">有效</Tag> : "未验证" },
        { key: "admin-session", label: "Admin Console Session", children: renderAdminSessionTag(account.adminSession) },
        { key: "remote-user-id", label: "ChatGPT User ID", children: account.remoteUserId ? <Typography.Text copyable>{account.remoteUserId}</Typography.Text> : "—" },
        { key: "remote-account-id", label: "Personal Account ID", children: account.personalSpace.remoteAccountId ? <Typography.Text copyable>{account.personalSpace.remoteAccountId}</Typography.Text> : "—" },
        { key: "limit", label: "限额类型", children: account.limitType },
        {
          key: "banned",
          label: "人工封号",
          children: account.isBanned ? <Tag color="red">是</Tag> : "否",
        },
        ]}
      />
      <Table pagination={false} rowKey={(row) => `${row.kind}:${row.workspaceName ?? "personal"}`} dataSource={account.accessContexts}
        columns={[
          { title: "访问上下文", render: (_, row) => row.kind === "personal" ? "个人空间" : row.workspaceName ?? "Workspace" },
          { title: "状态", dataIndex: "status", render: (value) => <Tag color={value === "invalid" ? "error" : value === "valid" ? "success" : "default"}>{value === "invalid" ? "无效" : value === "valid" ? "有效" : "未知"}</Tag> },
          { title: "检查时间", dataIndex: "checkedAt", render: (value) => value ? formatTime(value) : "—" },
          { title: "过期时间", dataIndex: "expiresAt", render: (value) => value ? formatTime(value) : "—" },
        ]} />
    </Space>
  );
}

export function Management({
  account,
  onAccountChanged,
}: {
  account: UnifiedAccountDetailView;
  onAccountChanged?: () => Promise<void>;
}) {
  const productMessage = useProductMessage();
  const productModal = useProductModal();
  const [modalOpen, setModalOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<{ type: "success" | "error"; message: string }>();
  const adminSession = account.adminSession;

  const handleCheck = async () => {
    setChecking(true);
    setCheckFeedback(undefined);
    try {
      const result = await unifiedApi.checkAccountAdminSession(account.id);
      if (result.valid) {
        const msg = `Admin Console Session 有效${result.tenantId ? `（Tenant: ${result.tenantId}）` : ""}`;
        setCheckFeedback({ type: "success", message: msg });
        productMessage.success(msg);
      } else {
        const msg = result.error || "Admin Console Session 无效或已过期";
        setCheckFeedback({ type: "error", message: msg });
        productMessage.error(msg);
      }
      await onAccountChanged?.();
    } catch (reason) {
      const msg = errorMessage(reason, "Admin Console Session 检查失败");
      setCheckFeedback({ type: "error", message: msg });
      productMessage.error(msg);
    } finally {
      setChecking(false);
    }
  };

  const handleClear = () => {
    productModal.confirm({
      title: "清除 Admin Console Session？",
      content: "清除后该账号将无法调用 admin.openai.com 新接口（例如调整席位数），账单刷新将回退到 chatgpt.com 接口；现有 chatgpt.com Session 不受影响。",
      okText: "确认清除",
      okButtonProps: { danger: true },
      cancelText: "取消",
      onOk: async () => {
        setClearing(true);
        setCheckFeedback(undefined);
        try {
          await unifiedApi.clearAccountAdminSession(account.id);
          productMessage.success("Admin Console Session 已清除");
          await onAccountChanged?.();
        } catch (reason) {
          productMessage.error(errorMessage(reason, "清除失败"));
        } finally {
          setClearing(false);
        }
      },
    });
  };

  return (
    <Space direction="vertical" size={16} className="panel-stack">
      <Descriptions
        bordered
        column={{ xs: 1, sm: 2 }}
        items={[
          { key: "proxy", label: "出口代理", children: proxyLabel(account) },
          { key: "session", label: "本地 Session", children: account.hasSession ? "可用" : "无" },
          {
            key: "admin-session",
            label: "Admin Console Session",
            children: (
              <Space wrap>
                {renderAdminSessionTag(adminSession)}
                {adminSession?.configured && (
                  <Typography.Text type="secondary">
                    {adminSession.cookieCount} 个 Cookie
                    {adminSession.tenantId ? ` · ${adminSession.tenantId}` : ""}
                  </Typography.Text>
                )}
              </Space>
            ),
          },
          {
            key: "admin-session-checked",
            label: "Admin Session 最近检查",
            children: adminSession?.checkedAt ? formatTime(adminSession.checkedAt) : "—",
          },
        ]}
      />
      <Space wrap>
        <Button type="primary" onClick={() => setModalOpen(true)}>
          {adminSession?.configured ? "更新 Admin Console Session" : "导入 Admin Console Session"}
        </Button>
        <Button
          disabled={!adminSession?.configured}
          loading={checking}
          onClick={() => void handleCheck()}
        >
          检查有效性
        </Button>
        {adminSession?.configured && (
          <Button danger loading={clearing} onClick={handleClear}>
            清除 Admin Session
          </Button>
        )}
      </Space>
      {checkFeedback && (
        <Alert type={checkFeedback.type} showIcon closable message={checkFeedback.message} onClose={() => setCheckFeedback(undefined)} />
      )}
      <AdminSessionModal
        accountId={account.id}
        accountEmail={account.email}
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSaved={async () => {
          setCheckFeedback(undefined);
          await onAccountChanged?.();
        }}
      />
    </Space>
  );
}

function renderAdminSessionTag(adminSession?: UnifiedAccountDetailView["adminSession"]) {
  if (!adminSession?.configured) return <Tag>未配置</Tag>;
  if (adminSession.status === "valid") return <Tag color="success">有效</Tag>;
  if (adminSession.status === "invalid") return <Tag color="error">已失效</Tag>;
  return <Tag color="processing">待验证</Tag>;
}

export function proxyLabel(account: Pick<UnifiedAccountDetailView, "proxyConfigured" | "residentialProxy">): string {
  const proxy = account.residentialProxy;
  if (proxy) return `住宅代理 ${[proxy.country, proxy.asn, proxy.state, proxy.city].filter(Boolean).join(" / ")} · SID ${proxy.sid}`;
  return account.proxyConfigured ? "手工代理地址" : "未配置（默认出口）";
}

function PersonalPanel({
  account,
  personal,
  onPersonalChanged,
}: {
  account: UnifiedAccountDetailView;
  personal?: PersonalSpaceDetailView;
  onPersonalChanged: Dispatch<SetStateAction<PersonalSpaceDetailView | undefined>>;
}) {
  const productMessage = useProductMessage();
  const productModal = useProductModal();
  const [params, setParams] = useSearchParams();
  const [pendingActions, setPendingActions] = useState<Set<string>>(() => new Set());
  const pendingActionsRef = useRef(new Set<string>());
  const [error, setError] = useState('');
  const personalTab = resolvePersonalSpaceTab(params.get('personalTab'));
  const subscriptionSnapshot =
    personal?.subscription ?? account.personalSpace.subscription;
  const paidSubscription = Boolean(subscriptionSnapshot && !['free', 'unknown'].includes(subscriptionSnapshot.plan));
  const renewalCancelled = subscriptionSnapshot?.willRenew === false;
  const renewalEnd = subscriptionSnapshot?.endsAt ? formatTime(subscriptionSnapshot.endsAt) : '当前计费周期结束';

  const isPending = (key: string) => pendingActions.has(key);
  const setModal = (value?: string) => {
    const next = new URLSearchParams(params);
    value ? next.set('modal', value) : next.delete('modal');
    setParams(next);
  };
  const setPersonalTab = (value: string) => {
    setParams(selectPersonalSpaceTabParams(params, value as PersonalSpaceTab));
  };
  const runResource = async (
    resource: PersonalSpaceTab,
    key: string,
    successMessage: string,
    action: () => Promise<PersonalSpaceDetailView>,
  ) => {
    if (pendingActionsRef.current.has(key)) return false;
    pendingActionsRef.current = new Set(pendingActionsRef.current).add(key);
    setPendingActions(pendingActionsRef.current);
    setError('');
    try {
      const next = await action();
      onPersonalChanged((current) => ({ ...current, [resource]: next[resource] }));
      productMessage.success(successMessage);
      return true;
    } catch (reason) {
      const message = errorMessage(reason, "个人空间刷新失败");
      setError(message);
      productMessage.error(message);
      return false;
    } finally {
      const nextPendingActions = new Set(pendingActionsRef.current);
      nextPendingActions.delete(key);
      pendingActionsRef.current = nextPendingActions;
      setPendingActions(nextPendingActions);
    }
  };
  const refresh = (resource: PersonalSpaceTab, label: string) => runResource(
    resource,
    `refresh:${resource}`,
    `${label}已刷新`,
    () => unifiedApi.refreshPersonalSpace(account.id, resource),
  );

  return <Space direction="vertical" size={16} className="panel-stack">
    {error && <Alert type="error" showIcon closable message={error} onClose={() => setError('')} />}
    <Tabs
      activeKey={personalTab}
      onChange={setPersonalTab}
      items={[
        {
          key: 'subscription',
          label: '订阅',
          children: <PersonalSubscriptionPanel
            value={subscriptionSnapshot}
            refreshing={isPending('refresh:subscription')}
            cancelling={isPending('cancel:subscription')}
            paid={paidSubscription}
            renewalCancelled={renewalCancelled}
            onRefresh={() => void refresh('subscription', '订阅')}
            onCancel={() => productModal.confirm({
              title: '取消个人套餐自动续费？',
              content: `仅关闭自动续费，不退款；套餐权益保留到 ${renewalEnd}。`,
              okText: '确认取消续费',
              okButtonProps: { danger: true },
              cancelText: '返回',
              onOk: () => runResource('subscription', 'cancel:subscription', '自动续费已取消', () => unifiedApi.cancelPersonalRenewal(account.id)),
            })}
          />,
        },
        {
          key: 'billing',
          label: '账单与支付',
          children: <PersonalBillingPanel
            accountId={account.id}
            value={personal?.billing}
            billingRefreshing={isPending('refresh:billingDetails')}
            paymentMethodsRefreshing={isPending('refresh:paymentMethods')}
            onRefreshBilling={() => void runResource('billing', 'refresh:billingDetails', '账单已刷新', () => unifiedApi.refreshPersonalSpace(account.id, 'billingDetails'))}
            onRefreshPaymentMethods={() => void runResource('billing', 'refresh:paymentMethods', '支付方式已刷新', () => unifiedApi.refreshPersonalSpace(account.id, 'paymentMethods'))}
            onBind={() => setModal('payment')}
          />,
        },
        {
          key: 'quota',
          label: '额度',
          children: <PersonalQuotaPanel
            value={personal?.quota}
            refreshing={isPending('refresh:quota')}
            onRefresh={() => void refresh('quota', '额度')}
          />,
        },
        {
          key: 'settings',
          label: '设置',
          children: <PersonalSettingsPanel
            value={personal}
            refreshing={isPending('refresh:settings')}
            saving={isPending('save:settings')}
            onRefresh={() => void refresh('settings', '设置')}
            onSave={(value) => void runResource('settings', 'save:settings', '个人设置已保存', () => unifiedApi.updatePersonalSettings(account.id, value))}
          />,
        },
      ]}
    />
    <SubscriptionPaymentMethodModal
      targetLabel="个人空间"
      open={params.get('modal') === 'payment'}
      busy={isPending('bind:billing')}
      onClose={() => setModal()}
      loadDefaults={() => unifiedApi.paymentMethodDefaults(account.id)}
      onSubmit={async (value) => {
        const completed = await runResource('billing', 'bind:billing', '支付方式已绑定', async () => {
          await unifiedApi.addPersonalSpacePaymentMethod(account.id, value);
          return unifiedApi.personalSpace(account.id);
        });
        if (completed) setModal();
      }}
    />
  </Space>;
}

function PersonalSubscriptionPanel({ value, refreshing, cancelling, paid, renewalCancelled, onRefresh, onCancel }: {
  value?: PersonalSpaceDetailView['subscription'];
  refreshing: boolean;
  cancelling: boolean;
  paid: boolean;
  renewalCancelled: boolean;
  onRefresh: () => void;
  onCancel: () => void;
}) {
  return <Space direction="vertical" size={16} className="panel-stack">
    <Space wrap>
      <Typography.Text type="secondary">订阅快照：{formatTime(value?.observedAt)}</Typography.Text>
      <Button icon={<ReloadOutlined />} loading={refreshing} disabled={cancelling} onClick={onRefresh}>刷新订阅</Button>
      {paid && <Button danger={!renewalCancelled} disabled={renewalCancelled || refreshing} loading={cancelling} onClick={onCancel}>
        {renewalCancelled ? '已取消续费' : '取消续费'}
      </Button>}
    </Space>
    <SubscriptionSummary value={value} />
  </Space>;
}

function PersonalBillingPanel({ accountId, value, billingRefreshing, paymentMethodsRefreshing, onRefreshBilling, onRefreshPaymentMethods, onBind }: {
  accountId: string;
  value?: PersonalSpaceDetailView['billing'];
  billingRefreshing: boolean;
  paymentMethodsRefreshing: boolean;
  onRefreshBilling: () => void;
  onRefreshPaymentMethods: () => void;
  onBind: () => void;
}) {
  return <Space direction="vertical" size={16} className="panel-stack">
    <Space wrap>
      <Button icon={<ReloadOutlined />} loading={billingRefreshing} disabled={paymentMethodsRefreshing} onClick={onRefreshBilling}>刷新账单</Button>
      <Button icon={<ReloadOutlined />} loading={paymentMethodsRefreshing} disabled={billingRefreshing} onClick={onRefreshPaymentMethods}>刷新支付方式</Button>
      <Button type="primary" onClick={onBind}>绑定支付方式</Button>
    </Space>
    <BillingSummary value={value} paymentMethodActions={{
      onSetDefault: (paymentMethodId) => unifiedApi.setPersonalSpaceDefaultPaymentMethod(accountId, paymentMethodId),
      onRemove: (paymentMethodId) => unifiedApi.removePersonalSpacePaymentMethod(accountId, paymentMethodId),
    }}/>
  </Space>;
}

function PersonalQuotaPanel({ value, refreshing, onRefresh }: {
  value?: PersonalSpaceDetailView['quota'];
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const quotaPayload = asRecord(value?.payload);
  const quotaWindows = value?.windows ?? asRecordArray(quotaPayload?.windows) ?? asRecordArray(quotaPayload?.credits) ?? [];
  const quotaPagination = useUrlPagination({ total: quotaWindows.length, pageKey: 'quotaPage', pageSizeStorageKey: 'account-quota' });
  return <Space direction="vertical" size={16} className="panel-stack">
    <Space wrap>
      <Typography.Text type="secondary">额度快照：{formatTime(value?.observedAt)}</Typography.Text>
      <Button icon={<ReloadOutlined />} loading={refreshing} onClick={onRefresh}>刷新额度</Button>
    </Space>
    <Table
      rowKey={(row, index) => String(row.id ?? row.label ?? row.type ?? index)}
      dataSource={quotaWindows}
      pagination={quotaPagination}
      columns={[
        { title: '窗口/项目', render: (_, row) => String(row.label ?? row.name ?? row.type ?? row.id ?? '—') },
        { title: '使用率', render: (_, row) => row.usedPercent === undefined ? '—' : `${row.usedPercent}%` },
        { title: '数量', render: (_, row) => String(row.available_count ?? row.count ?? row.amount ?? '—') },
        { title: '重置时间', render: (_, row) => formatTime(asTime(row.resetAt ?? row.reset_at)) },
      ]}
    />
  </Space>;
}

function PersonalSettingsPanel({ value, refreshing, saving, onRefresh, onSave }: {
  value?: PersonalSpaceDetailView;
  refreshing: boolean;
  saving: boolean;
  onRefresh: () => void;
  onSave: (settings: Record<string, unknown>) => void;
}) {
  const settingsPayload = asRecord(value?.settings?.payload);
  const settingsValues = deriveSettingsValues(value, settingsPayload);
  return <Space direction="vertical" size={16} className="panel-stack">
    <Space wrap>
      <Typography.Text type="secondary">设置快照：{formatTime(value?.settings?.observedAt)}</Typography.Text>
      <Button icon={<ReloadOutlined />} loading={refreshing} disabled={saving} onClick={onRefresh}>刷新设置</Button>
    </Space>
    {Boolean(asRecord(settingsPayload?.profile)?.error) && <Alert type="warning" showIcon message="Profile 上游读取失败，请刷新设置后重试。" />}
    <Form key={value?.settings?.observedAt ?? 'settings-empty'} layout="vertical" initialValues={settingsValues} onFinish={onSave} disabled={refreshing}>
      <div className="responsive-form-grid">
        <Form.Item name="username" label="用户名"><Input /></Form.Item>
        <Form.Item name="displayName" label="显示名"><Input /></Form.Item>
      </div>
      <div className="switch-grid">
        <Form.Item name="marketingPush" label="营销推送" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="marketingEmail" label="营销邮件" valuePropName="checked"><Switch /></Form.Item>
        <Form.Item name="memoryEnabled" label="Memory（三态）">
          <Select allowClear placeholder="未知（上游 GET 返回 405）" options={[
            { value: true, label: '明确开启' },
            { value: false, label: '明确关闭' },
          ]} />
        </Form.Item>
      </div>
      <Button htmlType="submit" loading={saving}>保存个人设置</Button>
    </Form>
  </Space>;
}

function Operations({
  operations,
  open,
}: {
  operations: AutomationOperationView[];
  open: (id: string) => void;
}) {
  const pagination=useUrlPagination({total:operations.length,pageKey:"operationsPage",pageSizeStorageKey:"account-operations"});
  return (
    <Table
      rowKey="id"
      dataSource={operations}
      pagination={pagination}
      scroll={{ x: 1000 }}
      columns={[
        { title: "时间", dataIndex: "updatedAt", render: formatTime },
        { title: "类型", dataIndex: "type", render: operationTypeLabel },
        { title: "状态", dataIndex: "status", render: (v) => <Tag>{operationStatusLabel(v)}</Tag> },
        { title: "阶段", dataIndex: "phase", render: readableCode },
        { title: "进度", dataIndex: "progress", render: (v) => `${v ?? 0}%` },
        { title: "错误", dataIndex: "errorMessage" },
        {
          title: "操作",
          fixed: "right",
          render: (_, row) => (
            <Button size="small" onClick={() => open(row.id)}>
              查看
            </Button>
          ),
        },
      ]}
    />
  );
}

function readableCode(value: unknown): string {
  return String(value ?? "—").replaceAll("_", " ");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
function asRecordArray(value: unknown): Record<string, unknown>[] | undefined {
  return Array.isArray(value)
    ? (value.map(asRecord).filter(Boolean) as Record<string, unknown>[])
    : undefined;
}
function asTime(value: unknown): string | number | undefined {
  return typeof value === "string" || typeof value === "number"
    ? value
    : undefined;
}
function deriveSettingsValues(
  personal: PersonalSpaceDetailView | undefined,
  payload: Record<string, unknown> | undefined,
) {
  const explicit =
    personal?.settings?.values ?? asRecord(payload?.values) ?? {};
  const profile = personal?.settings?.profile ?? asRecord(payload?.profile);
  const validProfile = profile && !profile.error ? profile : undefined;
  const me = asRecord(payload?.me);
  const notifications = asRecord(payload?.notifications);
  const marketing = notificationCategory(notifications, "marketing");
  return {
    ...explicit,
    username: explicit.username ?? validProfile?.username,
    displayName: explicit.displayName ?? validProfile?.display_name ?? me?.name,
    marketingPush:
      explicit.marketingPush ?? notificationChannel(marketing, "push"),
    marketingEmail:
      explicit.marketingEmail ?? notificationChannel(marketing, "email"),
    memoryEnabled:
      typeof explicit.memoryEnabled === "boolean"
        ? explicit.memoryEnabled
        : undefined,
  };
}
function notificationCategory(
  value: Record<string, unknown> | undefined,
  category: string,
) {
  const settings = asRecordArray(value?.settings) ?? [];
  return settings.find((item) => item.category === category);
}
function notificationChannel(
  value: Record<string, unknown> | undefined,
  channel: string,
) {
  const options = asRecordArray(value?.options) ?? [];
  const option = options.find((item) => item.channel === channel);
  return typeof option?.enabled === "boolean" ? option.enabled : undefined;
}
