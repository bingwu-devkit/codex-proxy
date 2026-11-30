import {
  IconActivity,
  IconAdjustments,
  IconLayoutDashboard,
  IconShieldCode
} from '@tabler/icons-react';

export interface AppNavItem {
  title: string;
  to: '/overview' | '/clients' | '/logs' | '/settings';
  icon: typeof IconLayoutDashboard;
  description: string;
}

export const APP_NAV_ITEMS: AppNavItem[] = [
  {
    title: '控制台总览',
    to: '/overview',
    icon: IconLayoutDashboard,
    description: '运行状态、base_url 接管与实时流量概览'
  },
  {
    title: '客户端规则',
    to: '/clients',
    icon: IconShieldCode,
    description: '匹配规则、未知客户端发现与核心伪装档案'
  },
  {
    title: '请求日志',
    to: '/logs',
    icon: IconActivity,
    description: '实时转发流、Header Diff、Body 录包与 cURL'
  },
  {
    title: '设置',
    to: '/settings',
    icon: IconAdjustments,
    description: '监听端口、出站代理、Codex 路径快照与托盘策略'
  }
];
