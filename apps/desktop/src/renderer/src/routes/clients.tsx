import { useState } from 'react';
import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import {
  IconArrowDown,
  IconArrowUp,
  IconEdit,
  IconEraser,
  IconFlask,
  IconGripVertical,
  IconPlus,
  IconRadar,
  IconRestore,
  IconShieldCode,
  IconSparkles,
  IconTrash,
  IconX
} from '@tabler/icons-react';
import type {
  ImpersonationProfile,
  ImpersonationProfileSave
} from '@codex-proxy/contracts/profiles';
import type {
  ClientRule,
  DiscoveredClient,
  RuleAction,
  RuleMatcher,
  RuleMatcherOperator,
  RuleMatchLogic,
  RuleTestResult
} from '@codex-proxy/contracts/rules';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SentryBadge, StatusCodeBadge } from '@/components/sentry/status-primitives';
import {
  desktopQueryKeys,
  useAppSettings,
  useDiscoveredClients,
  useProfiles,
  useRules
} from '@/lib/desktop-queries';

interface ClientsSearch {
  tab?: 'rules' | 'profiles';
  prefillOriginator?: string;
  prefillUserAgent?: string;
}

export const Route = createFileRoute('/clients')({
  validateSearch: (search: Record<string, unknown>): ClientsSearch => ({
    tab: search.tab === 'profiles' ? 'profiles' : 'rules',
    prefillOriginator:
      typeof search.prefillOriginator === 'string' ? search.prefillOriginator : undefined,
    prefillUserAgent:
      typeof search.prefillUserAgent === 'string' ? search.prefillUserAgent : undefined
  }),
  component: ClientsPage
});

const OPERATOR_LABELS: Record<RuleMatcherOperator, string> = {
  contains: '包含',
  startsWith: '前缀匹配',
  equals: '精确等于',
  regex: '正则匹配'
};

function newMatcher(field = 'originator', operator: RuleMatcherOperator = 'contains', value = ''): RuleMatcher {
  return {
    id: crypto.randomUUID(),
    field,
    operator,
    value
  };
}

function SortableRuleRow({
  rule,
  index,
  total,
  profileName,
  onToggle,
  onMove,
  onEdit,
  onResetBuiltIn,
  onDelete
}: {
  rule: ClientRule;
  index: number;
  total: number;
  profileName: string | null;
  onToggle: (enabled: boolean) => void;
  onMove: (delta: -1 | 1) => void;
  onEdit: () => void;
  onResetBuiltIn: () => void;
  onDelete: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: rule.id
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`flex flex-wrap items-center gap-3 rounded-md border border-border bg-background/80 px-3 py-2.5 text-xs transition-colors ${
        isDragging ? 'z-20 border-primary shadow-md' : 'hover:border-primary/40'
      } ${!rule.enabled ? 'opacity-60' : ''}`}
    >
      <button
        type='button'
        {...attributes}
        {...listeners}
        className='cursor-grab text-muted-foreground hover:text-foreground active:cursor-grabbing'
        aria-label='拖拽调整优先级'
      >
        <IconGripVertical className='size-4' />
      </button>

      <span className='w-6 font-mono-tabular text-[11px] font-semibold text-muted-foreground'>
        #{index + 1}
      </span>

      <Switch checked={rule.enabled} onCheckedChange={onToggle} size='sm' />

      <div className='min-w-0 flex-1 space-y-1'>
        <div className='flex flex-wrap items-center gap-1.5'>
          <span className='font-semibold text-foreground'>{rule.name}</span>
          {rule.builtIn && <SentryBadge tone='neutral'>内置预设</SentryBadge>}
          {rule.action === 'rewrite' && (
            <SentryBadge tone='accent'>改写 → {profileName ?? 'Codex Desktop'}</SentryBadge>
          )}
          {rule.action === 'passthrough' && (
            <SentryBadge tone='success'>
              原样透传{rule.captureProfile ? ' · 自动学习' : ''}
            </SentryBadge>
          )}
          {rule.action === 'block' && <SentryBadge tone='danger'>拒绝 (403)</SentryBadge>}
          {rule.modelOverride && (
            <SentryBadge tone='promotion' className='font-mono-tabular'>
              model → {rule.modelOverride}
            </SentryBadge>
          )}
        </div>
        <div className='flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground'>
          <span className='rounded bg-secondary px-1 py-0.5 text-[10px]'>
            {rule.matchLogic === 'all' ? '满足全部' : '满足任一'}
          </span>
          {rule.matchers.map((m) => (
            <span
              key={m.id}
              className='max-w-xs truncate rounded border border-border/80 bg-card px-1.5 py-0.5 font-mono-tabular text-[10px]'
              title={`${m.field} ${m.operator} ${m.value}`}
            >
              {m.field} {OPERATOR_LABELS[m.operator]} "{m.value}"
            </span>
          ))}
        </div>
      </div>

      <div className='flex shrink-0 items-center gap-1'>
        <Button
          size='icon-xs'
          variant='ghost'
          disabled={index === 0}
          onClick={() => onMove(-1)}
          title='上移优先级'
        >
          <IconArrowUp className='size-3.5' />
        </Button>
        <Button
          size='icon-xs'
          variant='ghost'
          disabled={index === total - 1}
          onClick={() => onMove(1)}
          title='下移优先级'
        >
          <IconArrowDown className='size-3.5' />
        </Button>
        <Button size='icon-xs' variant='ghost' onClick={onEdit} title='编辑规则'>
          <IconEdit className='size-3.5' />
        </Button>
        {rule.builtIn ? (
          <Button
            size='icon-xs'
            variant='ghost'
            onClick={onResetBuiltIn}
            title='恢复内置默认规则参数'
          >
            <IconRestore className='size-3.5 text-info' />
          </Button>
        ) : (
          <Button size='icon-xs' variant='ghost' onClick={onDelete} title='删除规则'>
            <IconTrash className='size-3.5 text-danger-content' />
          </Button>
        )}
      </div>
    </div>
  );
}

function ProfileCard({
  profile,
  onSave,
  onResetLearned,
  onDelete
}: {
  profile: ImpersonationProfile;
  onSave: (input: ImpersonationProfileSave) => void;
  onResetLearned: () => void;
  onDelete: () => void;
}) {
  const [ovOriginator, setOvOriginator] = useState(profile.overrides.originator ?? '');
  const [ovUserAgent, setOvUserAgent] = useState(profile.overrides.userAgent ?? '');
  const [ovVersion, setOvVersion] = useState(profile.overrides.version ?? '');
  const [ovClientVersion, setOvClientVersion] = useState(profile.overrides.clientVersion ?? '');
  const [ovOpenaiBeta, setOvOpenaiBeta] = useState(profile.overrides.openaiBeta ?? '');

  const handleSaveOverrides = () => {
    onSave({
      id: profile.id,
      name: profile.name,
      description: profile.description,
      defaultOriginator: profile.defaultOriginator,
      defaultVersion: profile.defaultVersion,
      defaultClientVersion: profile.defaultClientVersion,
      autoLearnEnabled: profile.autoLearnEnabled,
      overrides: {
        originator: ovOriginator.trim() || undefined,
        userAgent: ovUserAgent.trim() || undefined,
        version: ovVersion.trim() || undefined,
        clientVersion: ovClientVersion.trim() || undefined,
        openaiBeta: ovOpenaiBeta.trim() || undefined
      }
    });
  };

  const preview = profile.effectivePreview;

  return (
    <div className='rounded-lg border border-border bg-card'>
      <div className='flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3'>
        <div className='flex items-center gap-2'>
          <IconSparkles className='size-4 text-primary' />
          <h3 className='text-sm font-semibold text-foreground'>{profile.name}</h3>
          {profile.builtIn && <SentryBadge tone='accent'>内置核心档案</SentryBadge>}
          {preview && (
            <SentryBadge
              tone={
                preview.source === 'override'
                  ? 'promotion'
                  : preview.source === 'learned'
                    ? 'success'
                    : 'neutral'
              }
            >
              {preview.source === 'override'
                ? '当前生效：手动覆盖'
                : preview.source === 'learned'
                  ? '当前生效：已自动捕获'
                  : '当前生效：内置默认值'}
            </SentryBadge>
          )}
        </div>

        <div className='flex items-center gap-3'>
          <div className='flex items-center gap-2 text-xs'>
            <span className='text-muted-foreground'>自动学习</span>
            <Switch
              size='sm'
              checked={profile.autoLearnEnabled}
              onCheckedChange={(checked) =>
                onSave({
                  id: profile.id,
                  name: profile.name,
                  description: profile.description,
                  defaultOriginator: profile.defaultOriginator,
                  defaultVersion: profile.defaultVersion,
                  defaultClientVersion: profile.defaultClientVersion,
                  autoLearnEnabled: checked,
                  overrides: profile.overrides
                })
              }
            />
          </div>
          {!profile.builtIn && (
            <Button size='xs' variant='destructive-soft' onClick={onDelete}>
              <IconTrash className='size-3' />
              删除档案
            </Button>
          )}
        </div>
      </div>

      {/* 3-Column Sentry Workbench: Learned | Overrides | Effective Preview */}
      <div className='grid grid-cols-1 divide-y divide-border lg:grid-cols-3 lg:divide-x lg:divide-y-0'>
        {/* Column 1: Auto-learned */}
        <div className='flex flex-col justify-between p-4'>
          <div className='space-y-2.5'>
            <div className='flex items-center justify-between'>
              <span className='text-xs font-semibold text-foreground'>1. 自动捕获值（Learned）</span>
              <Button size='xs' variant='ghost' onClick={onResetLearned}>
                <IconEraser className='size-3' />
                清空缓存
              </Button>
            </div>
            <div className='space-y-1.5 rounded-md border border-border bg-background/70 p-2.5 font-mono-tabular text-[11px]'>
              <div>
                <span className='text-muted-foreground'>originator: </span>
                <span className='text-foreground'>{profile.learned.originator ?? '—'}</span>
              </div>
              <div>
                <span className='text-muted-foreground'>version: </span>
                <span className='text-foreground'>{profile.learned.version ?? '—'}</span>
              </div>
              <div className='break-all'>
                <span className='text-muted-foreground'>user-agent: </span>
                <span className='text-foreground'>{profile.learned.userAgent ?? '—'}</span>
              </div>
              <div>
                <span className='text-muted-foreground'>openai-beta: </span>
                <span className='text-foreground'>{profile.learned.openaiBeta ?? '—'}</span>
              </div>
              <div className='border-t border-border/60 pt-1 text-[10px] text-muted-foreground'>
                捕获时间：
                {profile.learned.capturedAt
                  ? new Date(profile.learned.capturedAt).toLocaleString('zh-CN', { hour12: false })
                  : '等待真实客户端请求自动捕获'}
              </div>
            </div>
          </div>
          <div className='mt-3 rounded border border-border/70 bg-secondary/40 px-2.5 py-2 font-mono-tabular text-[10px] text-muted-foreground'>
            内置兜底：{profile.defaultOriginator} / v{profile.defaultVersion} (client{' '}
            {profile.defaultClientVersion})
          </div>
        </div>

        {/* Column 2: Manual Overrides */}
        <div className='space-y-2.5 p-4'>
          <div className='flex items-center justify-between'>
            <span className='text-xs font-semibold text-foreground'>
              2. 手动覆盖值（最高优先级）
            </span>
            <Button size='xs' onClick={handleSaveOverrides}>
              保存覆盖
            </Button>
          </div>
          <div className='space-y-2'>
            <div className='grid grid-cols-2 gap-2'>
              <div className='space-y-1'>
                <Label className='text-[11px] text-muted-foreground'>originator</Label>
                <Input
                  value={ovOriginator}
                  onChange={(e) => setOvOriginator(e.target.value)}
                  placeholder='留空回退学习/默认'
                  className='sentry-debossed h-7 font-mono-tabular text-[11px]'
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-[11px] text-muted-foreground'>version</Label>
                <Input
                  value={ovVersion}
                  onChange={(e) => setOvVersion(e.target.value)}
                  placeholder='例如 0.171.0-alpha'
                  className='sentry-debossed h-7 font-mono-tabular text-[11px]'
                />
              </div>
            </div>
            <div className='space-y-1'>
              <Label className='text-[11px] text-muted-foreground'>user-agent</Label>
              <Input
                value={ovUserAgent}
                onChange={(e) => setOvUserAgent(e.target.value)}
                placeholder='留空自动改写或复用学习 UA'
                className='sentry-debossed h-7 font-mono-tabular text-[11px]'
              />
            </div>
            <div className='grid grid-cols-2 gap-2'>
              <div className='space-y-1'>
                <Label className='text-[11px] text-muted-foreground'>clientVersion</Label>
                <Input
                  value={ovClientVersion}
                  onChange={(e) => setOvClientVersion(e.target.value)}
                  placeholder='例如 26.1120.50957'
                  className='sentry-debossed h-7 font-mono-tabular text-[11px]'
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-[11px] text-muted-foreground'>openai-beta</Label>
                <Input
                  value={ovOpenaiBeta}
                  onChange={(e) => setOvOpenaiBeta(e.target.value)}
                  placeholder='可选补充头'
                  className='sentry-debossed h-7 font-mono-tabular text-[11px]'
                />
              </div>
            </div>
          </div>
        </div>

        {/* Column 3: Effective Preview */}
        <div className='space-y-2.5 p-4'>
          <span className='text-xs font-semibold text-foreground'>3. 当前实际生效预览</span>
          <div className='space-y-1.5 rounded-md border border-primary/25 bg-[var(--scraps-alert-info-bg)] p-3 font-mono-tabular text-[11px]'>
            <div>
              <span className='text-muted-foreground'>originator: </span>
              <span className='font-semibold text-foreground'>{preview?.originator ?? '—'}</span>
            </div>
            <div>
              <span className='text-muted-foreground'>version: </span>
              <span className='text-foreground'>{preview?.version ?? '—'}</span>
            </div>
            <div className='break-all'>
              <span className='text-muted-foreground'>user-agent: </span>
              <span className='text-foreground'>{preview?.userAgent ?? '—'}</span>
            </div>
            {preview?.openaiBeta && (
              <div>
                <span className='text-muted-foreground'>openai-beta: </span>
                <span className='text-foreground'>{preview.openaiBeta}</span>
              </div>
            )}
          </div>
          <p className='text-[11px] text-muted-foreground'>
            解析优先级：手动覆盖 &gt; 自动学习捕获 &gt; 内置默认值。认证头（Authorization / x-api-key）始终原样透传。
          </p>
        </div>
      </div>
    </div>
  );
}

function ClientsPage() {
  const search = Route.useSearch();
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState<'rules' | 'profiles'>(search.tab ?? 'rules');

  const { data: rules = [] } = useRules();
  const { data: profiles = [] } = useProfiles();
  const { data: discovered = [] } = useDiscoveredClients();
  const { data: settings } = useAppSettings();

  const hasPrefill = Boolean(search.prefillOriginator || search.prefillUserAgent);
  const initialPrefillMatchers = () => {
    const list: RuleMatcher[] = [];
    if (search.prefillOriginator) {
      list.push(newMatcher('originator', 'contains', search.prefillOriginator));
    }
    if (search.prefillUserAgent) {
      list.push(
        newMatcher(
          'user-agent',
          'contains',
          search.prefillUserAgent.split(' ')[0] || search.prefillUserAgent
        )
      );
    }
    return list.length ? list : [newMatcher()];
  };

  // Rule Editor Dialog
  const [ruleDialogOpen, setRuleDialogOpen] = useState(hasPrefill);
  const [editingRule, setEditingRule] = useState<ClientRule | null>(null);
  const [ruleName, setRuleName] = useState(
    hasPrefill
      ? search.prefillOriginator || search.prefillUserAgent?.split('/')[0] || '自定义客户端'
      : ''
  );
  const [ruleEnabled, setRuleEnabled] = useState(true);
  const [ruleLogic, setRuleLogic] = useState<RuleMatchLogic>('any');
  const [ruleMatchers, setRuleMatchers] = useState<RuleMatcher[]>(initialPrefillMatchers);
  const [ruleAction, setRuleAction] = useState<RuleAction>('rewrite');
  const [ruleTargetProfileId, setRuleTargetProfileId] = useState<string>('');
  const [ruleCaptureProfile, setRuleCaptureProfile] = useState(false);
  const [ruleModelOverride, setRuleModelOverride] = useState('');
  const [deleteRuleTarget, setDeleteRuleTarget] = useState<ClientRule | null>(null);

  // Rule Tester Modal (Q10)
  const [testerOpen, setTesterOpen] = useState(false);
  const [testOriginator, setTestOriginator] = useState('air-plugin:pycharm');
  const [testUserAgent, setTestUserAgent] = useState(
    'air-plugin:pycharm/0.1.0 (Windows 10.0; x86_64) (air-plugin:pycharm)'
  );
  const [testPath, setTestPath] = useState('/v1/responses');
  const [testModel, setTestModel] = useState('gpt-5-codex');
  const [testResult, setTestResult] = useState<RuleTestResult | null>(null);

  // New Profile Modal
  const [newProfileOpen, setNewProfileOpen] = useState(false);
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileOriginator, setNewProfileOriginator] = useState('');
  const [newProfileVersion, setNewProfileVersion] = useState('0.171.0');
  const [newProfileClientVer, setNewProfileClientVer] = useState('1.0.0');
  const [deleteProfileTarget, setDeleteProfileTarget] = useState<ImpersonationProfile | null>(null);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const defaultProfileId = profiles[0]?.id ?? 'builtin-codex-desktop';

  const openCreateRuleFromFingerprint = (originator: string, userAgent: string) => {
    setEditingRule(null);
    const guessedName = originator || userAgent.split('/')[0] || '自定义客户端';
    setRuleName(guessedName);
    setRuleEnabled(true);
    setRuleLogic('any');
    const list: RuleMatcher[] = [];
    if (originator) list.push(newMatcher('originator', 'contains', originator));
    if (userAgent) list.push(newMatcher('user-agent', 'contains', userAgent.split(' ')[0] || userAgent));
    setRuleMatchers(list.length ? list : [newMatcher()]);
    setRuleAction('rewrite');
    setRuleTargetProfileId(defaultProfileId);
    setRuleCaptureProfile(false);
    setRuleModelOverride('');
    setRuleDialogOpen(true);
  };

  const openNewRuleDialog = () => {
    setEditingRule(null);
    setRuleName('');
    setRuleEnabled(true);
    setRuleLogic('any');
    setRuleMatchers([newMatcher('originator', 'contains', '')]);
    setRuleAction('rewrite');
    setRuleTargetProfileId(defaultProfileId);
    setRuleCaptureProfile(false);
    setRuleModelOverride('');
    setRuleDialogOpen(true);
  };

  const openEditRuleDialog = (rule: ClientRule) => {
    setEditingRule(rule);
    setRuleName(rule.name);
    setRuleEnabled(rule.enabled);
    setRuleLogic(rule.matchLogic);
    setRuleMatchers(rule.matchers.map((m) => ({ ...m })));
    setRuleAction(rule.action);
    setRuleTargetProfileId(rule.targetProfileId ?? defaultProfileId);
    setRuleCaptureProfile(rule.captureProfile);
    setRuleModelOverride(rule.modelOverride ?? '');
    setRuleDialogOpen(true);
  };

  const saveRuleMutation = useMutation({
    mutationFn: () =>
      window.desktop.rules.save({
        id: editingRule?.id,
        name: ruleName.trim(),
        enabled: ruleEnabled,
        matchLogic: ruleLogic,
        matchers: ruleMatchers.filter((m) => m.field.trim() && m.value.trim()),
        action: ruleAction,
        targetProfileId: ruleAction === 'rewrite' ? ruleTargetProfileId || defaultProfileId : null,
        captureProfile: ruleAction === 'passthrough' ? ruleCaptureProfile : false,
        captureProfileId:
          ruleAction === 'passthrough' && ruleCaptureProfile
            ? ruleTargetProfileId || defaultProfileId
            : null,
        modelOverride: ruleModelOverride.trim() || null
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.rules });
      setRuleDialogOpen(false);
      toast.success(editingRule ? '规则已更新' : '新规则已保存并生效');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存规则失败')
  });

  const toggleRuleMutation = useMutation({
    mutationFn: ({ rule, enabled }: { rule: ClientRule; enabled: boolean }) =>
      window.desktop.rules.save({
        id: rule.id,
        name: rule.name,
        enabled,
        matchLogic: rule.matchLogic,
        matchers: rule.matchers,
        action: rule.action,
        targetProfileId: rule.targetProfileId,
        captureProfile: rule.captureProfile,
        captureProfileId: rule.captureProfileId,
        modelOverride: rule.modelOverride
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.rules }),
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新状态失败')
  });

  const reorderMutation = useMutation({
    mutationFn: (orderedIds: string[]) => window.desktop.rules.reorder(orderedIds),
    onSuccess: (next) => queryClient.setQueryData(desktopQueryKeys.rules, next),
    onError: (err) => toast.error(err instanceof Error ? err.message : '排序失败')
  });

  const resetBuiltInMutation = useMutation({
    mutationFn: (id: string) => window.desktop.rules.resetBuiltIn(id),
    onSuccess: (restored) => {
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.rules });
      toast.success(`已将「${restored.name}」恢复为内置默认配置`);
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '恢复失败')
  });

  const deleteRuleMutation = useMutation({
    mutationFn: (id: string) => window.desktop.rules.delete(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.rules });
      setDeleteRuleTarget(null);
      toast.success('规则已删除');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除规则失败')
  });

  const dismissDiscoveredMutation = useMutation({
    mutationFn: (id: string) => window.desktop.rules.dismissDiscovered(id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.discovered })
  });

  const toggleStrictModeMutation = useMutation({
    mutationFn: (strictBlockUnknownClients: boolean) =>
      window.desktop.settings.update({ strictBlockUnknownClients }),
    onSuccess: (next) => {
      queryClient.setQueryData(desktopQueryKeys.settings, next);
      toast.success(
        next.strictBlockUnknownClients
          ? '已开启严格拦截模式：未命中规则的客户端将返回 HTTP 403'
          : '已关闭严格拦截模式：未命中规则的客户端默认透传'
      );
    }
  });

  const runRuleTestMutation = useMutation({
    mutationFn: () =>
      window.desktop.rules.test({
        originator: testOriginator,
        userAgent: testUserAgent,
        version: '',
        customHeaders: {},
        method: 'POST',
        path: testPath,
        model: testModel
      }),
    onSuccess: (res) => setTestResult(res),
    onError: (err) => toast.error(err instanceof Error ? err.message : '测试失败')
  });

  const saveProfileMutation = useMutation({
    mutationFn: (input: ImpersonationProfileSave) => window.desktop.profiles.save(input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.profiles });
      setNewProfileOpen(false);
      toast.success('伪装档案已保存');
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存档案失败')
  });

  const resetLearnedMutation = useMutation({
    mutationFn: (id: string) => window.desktop.profiles.resetLearned(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.profiles });
      toast.success('已清除该档案的自动学习缓存，回退至内置默认值');
    }
  });

  const deleteProfileMutation = useMutation({
    mutationFn: (id: string) => window.desktop.profiles.delete(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: desktopQueryKeys.profiles });
      setDeleteProfileTarget(null);
      toast.success('已删除自定义档案');
    },
    onError: (err) => {
      setDeleteProfileTarget(null);
      toast.error(err instanceof Error ? err.message : '删除档案失败');
    }
  });

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = rules.findIndex((r) => r.id === active.id);
    const newIndex = rules.findIndex((r) => r.id === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const reordered = arrayMove(rules, oldIndex, newIndex);
    queryClient.setQueryData(desktopQueryKeys.rules, reordered);
    reorderMutation.mutate(reordered.map((r) => r.id));
  };

  const handleMoveRule = (index: number, delta: -1 | 1) => {
    const nextIdx = index + delta;
    if (nextIdx < 0 || nextIdx >= rules.length) return;
    const reordered = arrayMove(rules, index, nextIdx);
    queryClient.setQueryData(desktopQueryKeys.rules, reordered);
    reorderMutation.mutate(reordered.map((r) => r.id));
  };

  const applyProfileTemplate = (preset: 'codex_cli_rs' | 'codex_vscode' | 'blank') => {
    if (preset === 'codex_cli_rs') {
      setNewProfileName('Codex CLI (codex_cli_rs)');
      setNewProfileOriginator('codex_cli_rs');
      setNewProfileVersion('0.171.0');
      setNewProfileClientVer('0.171.0');
    } else if (preset === 'codex_vscode') {
      setNewProfileName('Codex VSCode');
      setNewProfileOriginator('codex_vscode');
      setNewProfileVersion('0.171.0');
      setNewProfileClientVer('0.171.0');
    } else {
      setNewProfileName('');
      setNewProfileOriginator('');
      setNewProfileVersion('0.171.0');
      setNewProfileClientVer('1.0.0');
    }
  };

  return (
    <div className='flex-1 overflow-y-auto p-4 md:p-5'>
      <div className='mx-auto flex max-w-[1400px] flex-col gap-4'>
        <Tabs
          value={activeTab}
          onValueChange={(v) => setActiveTab(v as 'rules' | 'profiles')}
          className='gap-4'
        >
          <div className='flex flex-wrap items-center justify-between gap-3'>
            <TabsList>
              <TabsTrigger value='rules' className='gap-1.5 px-3 text-xs'>
                <IconShieldCode className='size-3.5' />
                App 规则列表
                <SentryBadge tone='neutral' className='ml-0.5'>
                  {rules.length}
                </SentryBadge>
              </TabsTrigger>
              <TabsTrigger value='profiles' className='gap-1.5 px-3 text-xs'>
                <IconSparkles className='size-3.5' />
                伪装档案（Profiles）
                <SentryBadge tone='neutral' className='ml-0.5'>
                  {profiles.length}
                </SentryBadge>
              </TabsTrigger>
            </TabsList>

            {activeTab === 'rules' ? (
              <div className='flex flex-wrap items-center gap-2'>
                <div className='flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1 text-xs'>
                  <span className='text-muted-foreground'>严格拦截模式 (403)</span>
                  <Switch
                    size='sm'
                    checked={Boolean(settings?.strictBlockUnknownClients)}
                    onCheckedChange={(checked) => toggleStrictModeMutation.mutate(checked)}
                  />
                </div>
                <Button
                  size='sm'
                  variant='outline'
                  onClick={() => {
                    setTesterOpen(true);
                    runRuleTestMutation.mutate();
                  }}
                >
                  <IconFlask className='size-3.5' />
                  规则测试器
                </Button>
                <Button size='sm' onClick={openNewRuleDialog}>
                  <IconPlus className='size-3.5' />
                  新建规则
                </Button>
              </div>
            ) : (
              <Button
                size='sm'
                onClick={() => {
                  applyProfileTemplate('blank');
                  setNewProfileOpen(true);
                }}
              >
                <IconPlus className='size-3.5' />
                新建自定义档案
              </Button>
            )}
          </div>

          {/* Tab 1: Rules & Discovered Clients */}
          <TabsContent value='rules' className='space-y-4'>
            <section className='rounded-lg border border-border bg-card p-3'>
              <div className='mb-2.5 flex items-center justify-between px-1 text-[11px] text-muted-foreground'>
                <span>按优先级从上到下依次匹配，命中第一条已启用规则即停止。支持拖拽排序。</span>
                <span>
                  未命中时行为：
                  <strong className='ml-1 text-foreground'>
                    {settings?.strictBlockUnknownClients ? '返回 HTTP 403 拦截' : '原样透传'}
                  </strong>
                </span>
              </div>

              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext items={rules.map((r) => r.id)} strategy={verticalListSortingStrategy}>
                  <div className='space-y-2'>
                    {rules.map((rule, index) => (
                      <SortableRuleRow
                        key={rule.id}
                        rule={rule}
                        index={index}
                        total={rules.length}
                        profileName={
                          profiles.find((p) => p.id === rule.targetProfileId)?.name ?? null
                        }
                        onToggle={(enabled) => toggleRuleMutation.mutate({ rule, enabled })}
                        onMove={(delta) => handleMoveRule(index, delta)}
                        onEdit={() => openEditRuleDialog(rule)}
                        onResetBuiltIn={() => resetBuiltInMutation.mutate(rule.id)}
                        onDelete={() => setDeleteRuleTarget(rule)}
                      />
                    ))}
                  </div>
                </SortableContext>
              </DndContext>
            </section>

            {/* Discovered Unknown Clients */}
            <section className='overflow-hidden rounded-lg border border-border bg-card'>
              <div className='flex items-center justify-between border-b border-border px-4 py-2.5'>
                <div className='flex items-center gap-2'>
                  <IconRadar className='size-4 text-promotion-strong' />
                  <h3 className='text-xs font-semibold text-foreground'>
                    已发现的未知客户端指纹（最近 50 条）
                  </h3>
                  <SentryBadge tone='promotion'>{discovered.length}</SentryBadge>
                </div>
                <span className='text-[11px] text-muted-foreground'>
                  未命中任何已有规则的请求会自动汇总于此，可一键转为正式规则
                </span>
              </div>

              {discovered.length === 0 ? (
                <div className='px-4 py-8 text-center text-xs text-muted-foreground'>
                  暂未发现未知客户端指纹。当其他 IDE 插件或第三方工具经过本地代理时会自动出现在这里。
                </div>
              ) : (
                <div className='divide-y divide-border/70'>
                  {discovered.map((item: DiscoveredClient) => (
                    <div
                      key={item.id}
                      className='flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-accent/40'
                    >
                      <div className='min-w-0 flex-1 space-y-1'>
                        <div className='flex flex-wrap items-center gap-2'>
                          <span className='font-mono-tabular font-semibold text-foreground'>
                            {item.originator || '（无 originator）'}
                          </span>
                          <SentryBadge tone='neutral' className='font-mono-tabular'>
                            命中 {item.hitCount} 次
                          </SentryBadge>
                          {item.lastStatusCode !== null && (
                            <StatusCodeBadge code={item.lastStatusCode} />
                          )}
                          <span className='font-mono-tabular text-[11px] text-muted-foreground'>
                            {item.lastPath}
                          </span>
                        </div>
                        <div className='truncate font-mono-tabular text-[11px] text-muted-foreground'>
                          UA: {item.userAgent || '—'}
                        </div>
                      </div>
                      <div className='flex shrink-0 items-center gap-1.5'>
                        <Button
                          size='xs'
                          onClick={() =>
                            openCreateRuleFromFingerprint(item.originator, item.userAgent)
                          }
                        >
                          转为代理规则
                        </Button>
                        <Button
                          size='xs'
                          variant='ghost'
                          onClick={() => dismissDiscoveredMutation.mutate(item.id)}
                        >
                          忽略
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </TabsContent>

          {/* Tab 2: Impersonation Profiles */}
          <TabsContent value='profiles' className='space-y-4'>
            {profiles.map((profile) => (
              <ProfileCard
                key={`${profile.id}-${profile.updatedAt}`}
                profile={profile}
                onSave={(input) => saveProfileMutation.mutate(input)}
                onResetLearned={() => resetLearnedMutation.mutate(profile.id)}
                onDelete={() => setDeleteProfileTarget(profile)}
              />
            ))}
          </TabsContent>
        </Tabs>
      </div>

      {/* Create / Edit Rule Dialog */}
      <Dialog open={ruleDialogOpen} onOpenChange={setRuleDialogOpen}>
        <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-2xl'>
          <DialogHeader>
            <DialogTitle>{editingRule ? `编辑规则：${editingRule.name}` : '新建客户端规则'}</DialogTitle>
            <DialogDescription>
              按入站请求头匹配客户端，指定执行伪装改写、原样透传（可选自动学习）或拒绝返回 403。
            </DialogDescription>
          </DialogHeader>

          <div className='space-y-4 py-1 text-xs'>
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-12'>
              <div className='space-y-1.5 sm:col-span-8'>
                <Label className='text-xs'>规则名称</Label>
                <Input
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder='例如：Cursor Codex / JetBrains IDE'
                  className='sentry-debossed h-8 text-xs'
                />
              </div>
              <div className='flex items-end justify-between rounded-md border border-border bg-card px-3 py-2 sm:col-span-4'>
                <Label className='text-xs'>启用规则</Label>
                <Switch checked={ruleEnabled} onCheckedChange={setRuleEnabled} size='sm' />
              </div>
            </div>

            {/* Matchers */}
            <div className='space-y-2 rounded-md border border-border bg-card p-3'>
              <div className='flex items-center justify-between'>
                <div className='flex items-center gap-2'>
                  <span className='font-semibold text-foreground'>匹配条件</span>
                  <Select
                    value={ruleLogic}
                    onValueChange={(v) => v && setRuleLogic(v as RuleMatchLogic)}
                  >
                    <SelectTrigger size='sm' className='h-6 w-28 text-[11px]'>
                      <SelectValue>{ruleLogic === 'any' ? '满足任一条件' : '满足全部条件'}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value='any' className='text-xs'>
                        满足任一条件
                      </SelectItem>
                      <SelectItem value='all' className='text-xs'>
                        满足全部条件
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  size='xs'
                  variant='outline'
                  onClick={() => setRuleMatchers((prev) => [...prev, newMatcher()])}
                >
                  <IconPlus className='size-3' />
                  添加条件
                </Button>
              </div>

              <div className='space-y-2'>
                {ruleMatchers.map((m, idx) => (
                  <div key={m.id} className='grid grid-cols-12 items-center gap-2'>
                    <Input
                      value={m.field}
                      onChange={(e) =>
                        setRuleMatchers((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, field: e.target.value } : item))
                        )
                      }
                      placeholder='originator / user-agent'
                      className='sentry-debossed col-span-3 h-7 font-mono-tabular text-[11px]'
                    />
                    <div className='col-span-3'>
                      <Select
                        value={m.operator}
                        onValueChange={(v) =>
                          v &&
                          setRuleMatchers((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, operator: v as RuleMatcherOperator } : item
                            )
                          )
                        }
                      >
                        <SelectTrigger size='sm' className='h-7 w-full text-[11px]'>
                          <SelectValue>{OPERATOR_LABELS[m.operator]}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {(['contains', 'startsWith', 'equals', 'regex'] as const).map((op) => (
                            <SelectItem key={op} value={op} className='text-xs'>
                              {OPERATOR_LABELS[op]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Input
                      value={m.value}
                      onChange={(e) =>
                        setRuleMatchers((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                        )
                      }
                      placeholder='匹配内容或正则'
                      className='sentry-debossed col-span-5 h-7 font-mono-tabular text-[11px]'
                    />
                    <Button
                      size='icon-xs'
                      variant='ghost'
                      className='col-span-1'
                      disabled={ruleMatchers.length <= 1}
                      onClick={() => setRuleMatchers((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <IconX className='size-3.5' />
                    </Button>
                  </div>
                ))}
              </div>
            </div>

            {/* Action & Target Profile */}
            <div className='grid grid-cols-1 gap-3 sm:grid-cols-2'>
              <div className='space-y-1.5'>
                <Label className='text-xs'>执行动作</Label>
                <Select
                  value={ruleAction}
                  onValueChange={(v) => v && setRuleAction(v as RuleAction)}
                >
                  <SelectTrigger className='sentry-debossed h-8 w-full text-xs'>
                    <SelectValue>
                      {ruleAction === 'rewrite'
                        ? '改写伪装头（Rewrite）'
                        : ruleAction === 'passthrough'
                          ? '原样透传（Passthrough）'
                          : '拒绝转发（Block 403）'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='rewrite' className='text-xs'>
                      改写伪装头（Rewrite）
                    </SelectItem>
                    <SelectItem value='passthrough' className='text-xs'>
                      原样透传（Passthrough）
                    </SelectItem>
                    <SelectItem value='block' className='text-xs'>
                      拒绝转发（Block 403）
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {ruleAction === 'rewrite' && (
                <div className='space-y-1.5'>
                  <Label className='text-xs'>目标伪装档案</Label>
                  <Select
                    value={ruleTargetProfileId || defaultProfileId}
                    onValueChange={(v) => v && setRuleTargetProfileId(v)}
                  >
                    <SelectTrigger className='sentry-debossed h-8 w-full text-xs'>
                      <SelectValue>
                        {profiles.find((p) => p.id === (ruleTargetProfileId || defaultProfileId))
                          ?.name ?? 'Codex Desktop'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {profiles.map((p) => (
                        <SelectItem key={p.id} value={p.id} className='text-xs'>
                          {p.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {ruleAction === 'passthrough' && (
                <div className='flex items-end'>
                  <div className='flex w-full items-center justify-between rounded-md border border-border bg-card px-3 py-2'>
                    <Label className='text-xs'>自动学习该客户端请求头</Label>
                    <Switch
                      size='sm'
                      checked={ruleCaptureProfile}
                      onCheckedChange={setRuleCaptureProfile}
                    />
                  </div>
                </div>
              )}
            </div>

            {ruleAction !== 'block' && (
              <div className='space-y-1.5'>
                <Label className='text-xs'>独立模型覆盖（可选，留空不改写）</Label>
                <Input
                  value={ruleModelOverride}
                  onChange={(e) => setRuleModelOverride(e.target.value)}
                  placeholder='例如：gpt-5-codex（仅对非压缩 JSON POST /responses 与 /responses/compact 生效）'
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant='outline' size='sm' onClick={() => setRuleDialogOpen(false)}>
              取消
            </Button>
            <Button
              size='sm'
              onClick={() => saveRuleMutation.mutate()}
              disabled={saveRuleMutation.isPending || !ruleName.trim()}
            >
              保存规则
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rule Tester Modal (Q10) */}
      <Dialog open={testerOpen} onOpenChange={setTesterOpen}>
        <DialogContent className='max-h-[85vh] overflow-y-auto sm:max-w-2xl'>
          <DialogHeader>
            <DialogTitle className='flex items-center gap-2'>
              <IconFlask className='size-4 text-primary' />
              本地规则命中测试器
            </DialogTitle>
            <DialogDescription>
              模拟入站请求头与路径，即时验证当前优先级规则命中结果与伪装改写效果（不会发出真实网络请求）。
            </DialogDescription>
          </DialogHeader>

          <div className='space-y-3 text-xs'>
            <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-2'>
              <div className='space-y-1'>
                <Label className='text-[11px]'>originator</Label>
                <Input
                  value={testOriginator}
                  onChange={(e) => setTestOriginator(e.target.value)}
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-[11px]'>请求路径</Label>
                <Input
                  value={testPath}
                  onChange={(e) => setTestPath(e.target.value)}
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
            </div>
            <div className='grid grid-cols-1 gap-2.5 sm:grid-cols-3'>
              <div className='space-y-1 sm:col-span-2'>
                <Label className='text-[11px]'>user-agent</Label>
                <Input
                  value={testUserAgent}
                  onChange={(e) => setTestUserAgent(e.target.value)}
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-[11px]'>请求体 model（可选）</Label>
                <Input
                  value={testModel}
                  onChange={(e) => setTestModel(e.target.value)}
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
            </div>

            <div className='flex justify-end'>
              <Button size='sm' onClick={() => runRuleTestMutation.mutate()}>
                执行模拟匹配
              </Button>
            </div>

            {testResult && (
              <div className='space-y-2.5 rounded-md border border-border bg-card p-3'>
                <div className='flex flex-wrap items-center gap-2'>
                  <span className='font-semibold text-foreground'>命中结果：</span>
                  {testResult.matched ? (
                    <SentryBadge tone='accent'>{testResult.ruleName}</SentryBadge>
                  ) : (
                    <SentryBadge tone={testResult.blockedByStrictMode ? 'danger' : 'neutral'}>
                      未命中规则（{testResult.blockedByStrictMode ? '严格模式 403 拦截' : '默认透传'}）
                    </SentryBadge>
                  )}
                  {testResult.targetProfileName && (
                    <SentryBadge tone='promotion'>目标档案：{testResult.targetProfileName}</SentryBadge>
                  )}
                  {testResult.willCaptureProfile && (
                    <SentryBadge tone='success'>将触发自动学习</SentryBadge>
                  )}
                  {testResult.modelBefore && testResult.modelAfter && testResult.modelBefore !== testResult.modelAfter && (
                    <SentryBadge tone='promotion' className='font-mono-tabular'>
                      Model: {testResult.modelBefore} → {testResult.modelAfter}
                    </SentryBadge>
                  )}
                </div>

                <div className='space-y-1 rounded border border-border bg-background/80 p-2 font-mono-tabular text-[11px]'>
                  {testResult.headerChanges.map((item) => (
                    <div key={item.name} className='flex flex-col gap-0.5 border-b border-border/50 py-1 last:border-b-0'>
                      <div className='flex items-center gap-2'>
                        <span className='font-semibold text-foreground'>{item.name}</span>
                        <SentryBadge
                          tone={
                            item.status === 'modified'
                              ? 'accent'
                              : item.status === 'added'
                                ? 'success'
                                : item.status === 'removed'
                                  ? 'danger'
                                  : 'neutral'
                          }
                        >
                          {item.status}
                        </SentryBadge>
                      </div>
                      {item.status === 'modified' ? (
                        <div className='space-y-0.5 pl-2'>
                          <div className='text-danger-content line-through'>- {item.before}</div>
                          <div className='text-success-content'>+ {item.after}</div>
                        </div>
                      ) : (
                        <div className='pl-2 text-muted-foreground'>{item.after ?? item.before}</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* New Custom Profile Modal */}
      <Dialog open={newProfileOpen} onOpenChange={setNewProfileOpen}>
        <DialogContent className='sm:max-w-md'>
          <DialogHeader>
            <DialogTitle>新建自定义伪装档案</DialogTitle>
            <DialogDescription>
              可从常用官方客户端预设快速填充，或自定义一套独立的请求头伪装模板。
            </DialogDescription>
          </DialogHeader>
          <div className='space-y-3 py-1 text-xs'>
            <div className='flex flex-wrap items-center gap-1.5'>
              <span className='text-[11px] text-muted-foreground'>快速模板：</span>
              <Button size='xs' variant='outline' onClick={() => applyProfileTemplate('codex_cli_rs')}>
                codex_cli_rs
              </Button>
              <Button size='xs' variant='outline' onClick={() => applyProfileTemplate('codex_vscode')}>
                codex_vscode
              </Button>
              <Button size='xs' variant='ghost' onClick={() => applyProfileTemplate('blank')}>
                清空
              </Button>
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>档案名称</Label>
              <Input
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
                placeholder='例如：Codex CLI'
                className='sentry-debossed h-8 text-xs'
              />
            </div>
            <div className='space-y-1'>
              <Label className='text-xs'>默认 originator</Label>
              <Input
                value={newProfileOriginator}
                onChange={(e) => setNewProfileOriginator(e.target.value)}
                placeholder='例如：codex_cli_rs'
                className='sentry-debossed h-8 font-mono-tabular text-xs'
              />
            </div>
            <div className='grid grid-cols-2 gap-2.5'>
              <div className='space-y-1'>
                <Label className='text-xs'>默认 version</Label>
                <Input
                  value={newProfileVersion}
                  onChange={(e) => setNewProfileVersion(e.target.value)}
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
              <div className='space-y-1'>
                <Label className='text-xs'>默认 clientVersion</Label>
                <Input
                  value={newProfileClientVer}
                  onChange={(e) => setNewProfileClientVer(e.target.value)}
                  className='sentry-debossed h-8 font-mono-tabular text-xs'
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant='outline' size='sm' onClick={() => setNewProfileOpen(false)}>
              取消
            </Button>
            <Button
              size='sm'
              disabled={!newProfileName.trim() || !newProfileOriginator.trim()}
              onClick={() =>
                saveProfileMutation.mutate({
                  name: newProfileName.trim(),
                  defaultOriginator: newProfileOriginator.trim(),
                  defaultVersion: newProfileVersion.trim() || '0.171.0',
                  defaultClientVersion: newProfileClientVer.trim() || '1.0.0',
                  autoLearnEnabled: true,
                  overrides: {}
                })
              }
            >
              创建档案
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Rule Confirm */}
      <AlertDialog
        open={Boolean(deleteRuleTarget)}
        onOpenChange={(o) => !o && setDeleteRuleTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除客户端规则？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除规则「{deleteRuleTarget?.name}」，删除后即时生效。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant='destructive'
              onClick={() => deleteRuleTarget && deleteRuleMutation.mutate(deleteRuleTarget.id)}
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Profile Confirm */}
      <AlertDialog
        open={Boolean(deleteProfileTarget)}
        onOpenChange={(o) => !o && setDeleteProfileTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除伪装档案？</AlertDialogTitle>
            <AlertDialogDescription>
              将删除档案「{deleteProfileTarget?.name}」。若仍有规则引用该档案，系统将提示先解除绑定。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant='destructive'
              onClick={() =>
                deleteProfileTarget && deleteProfileMutation.mutate(deleteProfileTarget.id)
              }
            >
              确认删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
