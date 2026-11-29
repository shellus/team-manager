import { CheckCircleOutlined, DeleteOutlined } from '@ant-design/icons';
import { Alert, Button, Descriptions, Empty, Space, Table, Tag, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import type {
  AccountActivityView,
  BillingAppliedDiscountView,
  BillingDetailView,
  BillingInvoiceView,
  BillingUpcomingSeatChangeView,
  PersonalPaymentMethodView,
  SubscriptionDetailView,
  SubscriptionPaymentMethodBindingResult,
} from '@team-manager/shared';
import { formatPaymentCardLast4, formatTime } from './ProductPrimitives.js';
import { useProductMessage } from './ProductOverlays.js';
import { useUrlPagination } from './urlPagination.js';

const planLabels: Record<string, string> = { free:'Free',go:'Go',plus:'Plus',pro_5x:'Pro 5x',pro_20x:'Pro 20x',business:'Business',business_usage_based:'Business 0.52',unknown:'未知' };
const statusLabels: Record<string,string> = { active:'生效中',paid:'已支付',open:'待支付',draft:'草稿',void:'已作废',uncollectible:'无法收款',delinquent:'欠费',unknown:'未知' };

export function SubscriptionSummary({ value }: { value?: SubscriptionDetailView }) {
  if (!value) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无订阅快照" />;
  return <Descriptions bordered size="small" column={{xs:1,sm:2}} items={[
    {key:'plan',label:'套餐',children:<Tag color="blue">{planLabels[value.plan]??value.plan}</Tag>},
    {key:'status',label:'状态',children:statusLabels[value.status]??value.status},
    {key:'renew',label:value.willRenew===false?'到期时间':'下次续费',children:formatTime(value.endsAt)},
    {key:'auto',label:'自动续费',children:value.willRenew===undefined?'未知':value.willRenew?'开启':'已关闭'},
    {key:'effective',label:'生效时间',children:formatTime(value.effectiveAt)},
    ...(value.plan==='business'?[
      {key:'capacity',label:'固定席位权益容量',children:value.fixedSeatCapacity??'未知'},
      {key:'in-use',label:'订阅报告使用数',children:value.subscriptionSeatsInUse??'未知'},
    ]:[]),
    {key:'observed',label:'快照时间',children:formatTime(value.observedAt)},
  ]}/>;
}

type PaymentMethodAction = 'default' | 'remove';

export function paymentMethodActionKey(action: PaymentMethodAction, paymentMethodId: string) {
  return `payment-method:${action}:${paymentMethodId}`;
}

export function paymentMethodRowBusy(pendingActions: ReadonlySet<string>, paymentMethodId: string) {
  return pendingActions.has(paymentMethodActionKey('default', paymentMethodId))
    || pendingActions.has(paymentMethodActionKey('remove', paymentMethodId));
}

export function reconcilePaymentMethods(
  paymentMethods: PersonalPaymentMethodView[],
  removedPaymentMethodIds: ReadonlySet<string>,
) {
  return paymentMethods.filter((paymentMethod) => !removedPaymentMethodIds.has(paymentMethod.id));
}

export function BillingSummary({ value, paymentMethodActions }: {
  value?: BillingDetailView;
  paymentMethodActions?: {
    disabled?: boolean;
    onSetDefault: (paymentMethodId: string) => Promise<SubscriptionPaymentMethodBindingResult>;
    onRemove: (paymentMethodId: string) => Promise<SubscriptionPaymentMethodBindingResult>;
  };
}) {
  const productMessage = useProductMessage();
  const [paymentMethods, setPaymentMethods] = useState<PersonalPaymentMethodView[]>(value?.paymentMethods ?? []);
  const [pendingActions, setPendingActions] = useState<Set<string>>(() => new Set());
  const pendingActionsRef = useRef(new Set<string>());
  const removedPaymentMethodIdsRef = useRef(new Set<string>());

  useEffect(() => {
    removedPaymentMethodIdsRef.current.clear();
    setPaymentMethods(value?.paymentMethods ?? []);
  }, [value?.observedAt, value?.paymentMethods]);

  if (!value) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无账单快照" />;

  async function runPaymentMethodAction(action: PaymentMethodAction, paymentMethodId: string) {
    if (!paymentMethodActions || paymentMethodActions.disabled || paymentMethodRowBusy(pendingActionsRef.current, paymentMethodId)) return;

    const actionKey = paymentMethodActionKey(action, paymentMethodId);
    pendingActionsRef.current = new Set(pendingActionsRef.current).add(actionKey);
    setPendingActions(pendingActionsRef.current);

    try {
      const result = action === 'default'
        ? await paymentMethodActions.onSetDefault(paymentMethodId)
        : await paymentMethodActions.onRemove(paymentMethodId);
      if (action === 'remove') removedPaymentMethodIdsRef.current.add(paymentMethodId);
      setPaymentMethods(reconcilePaymentMethods(result.paymentMethods, removedPaymentMethodIdsRef.current));
      productMessage.success(action === 'default' ? '默认支付方式已更新' : '支付方式已移除');
    } catch (error) {
      productMessage.error(error instanceof Error ? error.message : '支付方式操作失败');
    } finally {
      const nextPendingActions = new Set(pendingActionsRef.current);
      nextPendingActions.delete(actionKey);
      pendingActionsRef.current = nextPendingActions;
      setPendingActions(nextPendingActions);
    }
  }

  return <Space direction="vertical" size={16} className="panel-stack">
    <Space wrap>
      <Typography.Text type="secondary">账单快照：{formatTime(value.observedAt)}</Typography.Text>
      {value.source && (
        <Tag color={value.source === 'admin_portal' ? 'geekblue' : 'default'}>
          {value.source === 'admin_portal' ? '来源：admin.openai.com' : '来源：chatgpt.com'}
        </Tag>
      )}
    </Space>
    {value.upcomingSeatChanges && value.upcomingSeatChanges.length > 0 && (
      <Alert
        type="info"
        showIcon
        message="待生效席位变更（Upcoming changes）"
        description={
          <Space direction="vertical" size={4}>
            {value.upcomingSeatChanges.map((change) => (
              <Typography.Text key={change.seatType}>
                {upcomingSeatChangeText(change)}
              </Typography.Text>
            ))}
          </Space>
        }
      />
    )}
    {value.appliedDiscounts && value.appliedDiscounts.length > 0 && (
      <>
        <Typography.Title level={5}>已应用折扣</Typography.Title>
        <Descriptions
          bordered
          size="small"
          column={{ xs: 1, sm: 2 }}
          items={value.appliedDiscounts.map((discount, index) => ({
            key: `discount-${index}`,
            label: discount.promoCampaignId ? `折扣 · ${discount.promoCampaignId}` : `折扣 #${index + 1}`,
            children: appliedDiscountText(discount),
          }))}
        />
      </>
    )}
    {(value.billingSchedule || value.wallet || value.autoReload) && (
      <>
        <Typography.Title level={5}>计费计划与余额</Typography.Title>
        <Descriptions
          bordered
          size="small"
          column={{ xs: 1, sm: 2 }}
          items={[
            ...(value.billingSchedule?.currentInterval ? [{
              key: 'interval',
              label: '计费周期',
              children: value.billingSchedule.currentInterval === 'year' ? '按年计费' : value.billingSchedule.currentInterval === 'month' ? '按月计费' : value.billingSchedule.currentInterval,
            }] : []),
            ...(value.billingSchedule?.currentSeatCounts ? [{
              key: 'schedule-seats',
              label: '当前 / 下期计费席位',
              children: `当前 Standard ${value.billingSchedule.currentSeatCounts.default} / Premium ${value.billingSchedule.currentSeatCounts.prolite}${value.billingSchedule.renewalSeatCounts ? ` → 下期 Standard ${value.billingSchedule.renewalSeatCounts.default} / Premium ${value.billingSchedule.renewalSeatCounts.prolite}` : ''}`,
            }] : []),
            ...(value.billingSchedule?.currentAmountMinor !== undefined ? [{
              key: 'schedule-amount',
              label: '当前 / 下期原价小计',
              children: `${money(value.billingSchedule.currentAmountMinor, value.billingSchedule.currency)}${value.billingSchedule.renewalAmountMinor !== undefined ? ` → ${money(value.billingSchedule.renewalAmountMinor, value.billingSchedule.currency)}` : ''}`,
            }] : []),
            ...(value.wallet ? [{
              key: 'wallet',
              label: '钱包余额',
              children: value.wallet.balance !== undefined
                ? `${value.wallet.balance} ${value.wallet.displayCurrency ?? ''}`.trim()
                : '—',
            }] : []),
            ...(value.autoReload ? [{
              key: 'auto-reload',
              label: '自动充值',
              children: value.autoReload.isEnabled ? <Tag color="blue">已开启</Tag> : '已关闭',
            }] : []),
          ]}
        />
      </>
    )}
    <Typography.Title level={5}>下期预计账单</Typography.Title>
    <InvoiceTable invoices={value.upcomingInvoice?[value.upcomingInvoice]:[]} empty="暂无下期预计账单" upcoming expectedPaymentAt={value.expectedPaymentAt} />
    <Typography.Title level={5}>最近发票</Typography.Title>
    <InvoiceTable invoices={value.invoices} empty="暂无发票" />
    <Typography.Title level={5}>支付方式</Typography.Title>
    <Table rowKey="id" size="small" pagination={false} dataSource={paymentMethods} locale={{emptyText:'暂无支付方式'}} scroll={{x:paymentMethodActions?820:undefined}} columns={[
      {title:'类型',render:(_,row)=><Space>{row.type??'银行卡'}{row.isDefault&&<Tag color="blue">默认</Tag>}</Space>},
      {title:'品牌',dataIndex:'brand',render:(v)=>v??'—'},
      {title:'尾号',dataIndex:'last4',render:(v)=>formatPaymentCardLast4(v)??'—'},
      {title:'有效期',render:(_,row)=>row.expMonth&&row.expYear?`${String(row.expMonth).padStart(2,'0')}/${row.expYear}`:'—'},
      {title:'标识',dataIndex:'id',render:(id:string)=><Typography.Text code copyable={{text:id}}>{id.slice(-8)}</Typography.Text>},
      ...(paymentMethodActions ? [{
        title:'操作',
        key:'actions',
        width:220,
        render:(_: unknown, row: BillingDetailView['paymentMethods'][number]) => {
          const setDefaultKey = paymentMethodActionKey('default', row.id);
          const removeKey = paymentMethodActionKey('remove', row.id);
          const rowBusy = paymentMethodRowBusy(pendingActions, row.id);
          const actionDisabled = paymentMethodActions.disabled || rowBusy;
          return <Space size={4}>
            {!row.isDefault && <Button
              type="link"
              size="small"
              icon={<CheckCircleOutlined />}
              loading={pendingActions.has(setDefaultKey)}
              disabled={actionDisabled}
              onClick={() => void runPaymentMethodAction('default', row.id)}
            >设为默认</Button>}
            <Button
              danger
              type="link"
              size="small"
              icon={<DeleteOutlined />}
              loading={pendingActions.has(removeKey)}
              disabled={actionDisabled}
              onClick={() => void runPaymentMethodAction('remove', row.id)}
            >移除</Button>
          </Space>;
        },
      }] : []),
    ]}/>
    {value.billingIdentity&&<><Typography.Title level={5}>账单主体</Typography.Title><Descriptions bordered size="small" column={{xs:1,sm:2}} items={[
      {key:'name',label:'名称',children:value.billingIdentity.name??'—'},
      {key:'email',label:'邮箱',children:value.billingIdentity.email??'—'},
      {key:'tax',label:'税号',children:value.billingIdentity.taxId??'—'},
      {key:'address',label:'地址',span:2,children:value.billingIdentity.address??'—'},
    ]}/></>}
    {value.seatTypeCounts&&<><Typography.Title level={5}>当前席位类型数量</Typography.Title><Descriptions bordered size="small" column={{xs:1,sm:2}} items={[
      {key:'default',label:'ChatGPT 固定关系',children:value.seatTypeCounts.default},
      {key:'usage',label:'Codex 关系',children:value.seatTypeCounts.usageBased},
      {key:'prolite',label:'Premium 关系',children:value.seatTypeCounts.prolite ?? 0},
    ]}/></>}
  </Space>;
}

function InvoiceTable({ invoices, empty, upcoming=false, expectedPaymentAt }: { invoices: BillingInvoiceView[]; empty:string; upcoming?:boolean; expectedPaymentAt?: string }) {
  return <Table rowKey="id" size="small" pagination={false} dataSource={invoices} locale={{emptyText:empty}} scroll={{x:950}} columns={[
    {title:upcoming?'状态':'发票',render:(_,row)=><Space direction="vertical" size={1}>{!upcoming&&<Typography.Text strong>{row.number??row.externalId??row.id}</Typography.Text>}<Tag>{statusLabels[row.status??'unknown']??row.status??'未知'}</Tag>{row.billingReason&&<Typography.Text type="secondary">{row.billingReason}</Typography.Text>}</Space>},
    {title:upcoming?'预计扣款':'金额',render:(_,row)=><Space direction="vertical" size={1}><Typography.Text strong>{money(row.amountDue??row.total,row.currency)}</Typography.Text>{row.subtotal!==undefined&&<Typography.Text type="secondary">小计 {money(row.subtotal,row.currency)} · 税 {money(row.tax,row.currency)}</Typography.Text>}{row.amountRemaining!==undefined&&<Typography.Text type="secondary">剩余 {money(row.amountRemaining,row.currency)}</Typography.Text>}</Space>},
    {title:'项目',render:(_,row)=><Space direction="vertical" size={1}><span>{row.lineDescription??'—'}</span>{(row.lineQuantity!==undefined||row.lineUnitAmount!==undefined)&&<Typography.Text type="secondary">数量 {row.lineQuantity??'—'} · 单价 {money(row.lineUnitAmount,row.currency)}</Typography.Text>}</Space>},
    {title:'账期',render:(_,row)=>row.periodStart||row.periodEnd?`${formatTime(row.periodStart)} — ${formatTime(row.periodEnd)}`:'—'},
    {title:upcoming?'预计扣款时间':'开票时间',render:(_,row)=>formatTime(upcoming?expectedPaymentAt:row.createdAt)},
    ...(!upcoming?[{title:'链接',render:(_:unknown,row:BillingInvoiceView)=><Space>{row.hostedInvoiceUrl&&<Typography.Link href={row.hostedInvoiceUrl} target="_blank" rel="noreferrer">在线发票</Typography.Link>}{row.invoicePdfUrl&&<Typography.Link href={row.invoicePdfUrl} target="_blank" rel="noreferrer">PDF</Typography.Link>}{!row.hostedInvoiceUrl&&!row.invoicePdfUrl?'—':null}</Space>}]:[]),
  ]}/>;
}

export function ActivityTimeline({ value, pageKey='activityPage' }: { value: AccountActivityView[]; pageKey?:string }) {
  const pagination=useUrlPagination({total:value.length,pageKey,pageSizeStorageKey:"account-activity",defaultPageSize:30});
  return <Table rowKey="id" size="small" pagination={pagination} dataSource={value} locale={{emptyText:'暂无活动记录'}} columns={[
    {title:'时间',dataIndex:'occurredAt',width:190,render:formatTime},
    {title:'事件',dataIndex:'title',width:220},
    {title:'说明',dataIndex:'detail',render:(v)=>v??'—'},
  ]}/>;
}

export function formatMoney(amount?:number|string,currency?:string){const value=typeof amount==='string'?Number(amount):amount;if(value===undefined||!Number.isFinite(value)||!currency)return '—';try{return new Intl.NumberFormat('zh-CN',{style:'currency',currency:currency.toUpperCase()}).format(value/100);}catch{return `${(value/100).toFixed(2)} ${currency.toUpperCase()}`;}}
const money=formatMoney;

function upcomingSeatChangeText(change: BillingUpcomingSeatChangeView): string {
  const seatName = change.seatType === 'prolite' ? 'Premium' : 'Standard';
  const direction = change.delta < 0 ? `减少 ${Math.abs(change.delta)} 席` : `增加 ${change.delta} 席`;
  const effective = change.effectiveOn ? `（预计 ${formatTime(change.effectiveOn)} 生效）` : '（下次续费生效）';
  return `${seatName} 席位：${change.currentQuantity} → ${change.renewalQuantity}（${direction}）${effective}`;
}

function appliedDiscountText(discount: BillingAppliedDiscountView): string {
  const parts: string[] = [];
  if (discount.discountType === 'fixed' && discount.amount !== undefined) {
    parts.push(`每期固定减免 ${discount.amount} ${discount.currency ?? ''}`.trim());
  } else if (discount.quantityOff !== undefined) {
    parts.push(`减免 ${discount.quantityOff} 个席位`);
  } else if (discount.amount !== undefined) {
    parts.push(`减免 ${discount.amount} ${discount.currency ?? ''}`.trim());
  } else {
    parts.push(discount.discountType ?? '已应用折扣');
  }
  if (discount.durationNumPeriods !== undefined) {
    parts.push(`共 ${discount.durationNumPeriods} 期`);
  }
  if (discount.expiresAt) {
    parts.push(`有效期至 ${formatTime(discount.expiresAt)}`);
  }
  return parts.join(' · ');
}
