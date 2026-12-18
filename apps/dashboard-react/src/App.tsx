import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  BarChart3,
  Bell,
  BookOpen,
  ChevronDown,
  ChevronRight,
  FileText,
  Key,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Radio,
  Send,
  Settings,
  Shield,
  Sun,
  User as UserIcon,
  Users,
  Webhook,
  X,
} from 'lucide-react';
import {
  apiRequest,
  restoreSessionOnBoot,
  setActiveWorkspaceId,
  setAuthTokens,
  subscribeWorkspaceStream,
} from './api';
import { ToastStack, type ToastMessage } from './components/UiPrimitives';
import type { DeliveryItem, NotificationItem, RouteId, User, Workspace } from './types';
import {
  DashboardOverviewView,
  ProfileView,
  SecuritySessionsView,
  WorkspaceMembersView,
  WorkspaceSettingsView,
} from './views/CoreWorkspaceViews';
import {
  DeadLetterQueueView,
  DeliveriesListView,
  DeliveryDetailAndAttemptsView,
  EventDetailView,
  EventsExplorerView,
} from './views/EventsDeliveriesViews';
import {
  ApiKeysView,
  CreateEndpointView,
  EndpointDetailAndHistoryView,
  EndpointsListView,
} from './views/KeysAndEndpointsViews';
import { AuthPages, LandingPage } from './views/LandingAndAuth';
import { NotificationsCenterView } from './views/NotificationsView';
import {
  AnalyticsView,
  ApiDocumentationView,
  AuditLogsView,
  TestReceiverInspectorView,
} from './views/ObservabilityAndDocsViews';

const PUBLIC_ROUTES = new Set<RouteId>([
  'landing',
  'register',
  'verify-otp',
  'login',
  'verify-email',
  'forgot-password',
  'reset-password',
]);

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function App() {
  const [darkMode, setDarkMode] = useState(true);
  const [route, setRoute] = useState<RouteId>('landing');
  const [user, setUser] = useState<User | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [activeWorkspaceId, setLocalWorkspaceId] = useState<string | null>(null);
  const [selectedEndpointId, setSelectedEndpointId] = useState<string | null>(null);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [selectedDeliveryId, setSelectedDeliveryId] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);
  const [dlqCount, setDlqCount] = useState<number>(0);
  const [unreadNotificationsCount, setUnreadNotificationsCount] = useState<number>(0);
  const [recentNotifications, setRecentNotifications] = useState<NotificationItem[]>([]);
  const [pendingVerification, setPendingVerification] = useState<{
    email: string;
    expiresAt: string;
    resendAvailableAt: string;
  } | null>(null);
  const [initialResetToken, setInitialResetToken] = useState<string>('');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const userMenuRef = useRef<HTMLDivElement | null>(null);
  const notifMenuRef = useRef<HTMLDivElement | null>(null);

  const notify = useCallback((kind: ToastMessage['kind'], title: string, detail?: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, kind, title, detail }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
      if (notifMenuRef.current && !notifMenuRef.current.contains(e.target as Node)) {
        setNotifPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUserMenuOpen(false);
        setNotifPopoverOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const loadUserAndWorkspaces = useCallback(async () => {
    const [meRes, wsRes] = await Promise.all([
      apiRequest<{ user: User }>('/auth/me'),
      apiRequest<{ items: Workspace[] }>('/workspaces'),
    ]);
    setUser(meRes.user);
    setWorkspaces(wsRes.items);
    const chosenId =
      (activeWorkspaceId && wsRes.items.some((w) => w.id === activeWorkspaceId)
        ? activeWorkspaceId
        : wsRes.items[0]?.id) || null;
    setLocalWorkspaceId(chosenId);
    setActiveWorkspaceId(chosenId);
  }, [activeWorkspaceId]);

  useEffect(() => {
    void (async () => {
      const normalizedPath = window.location.pathname.replace(/\/+$/, '') || '/';
      const searchParams = new URLSearchParams(window.location.search);
      const urlResetToken = (searchParams.get('token') || searchParams.get('reset_token') || '').trim();

      if (normalizedPath === '/reset-password' || Boolean(urlResetToken)) {
        if (urlResetToken) {
          setInitialResetToken(urlResetToken);
        }
        window.history.replaceState({}, '', '/reset-password');
        setRoute('reset-password');
        setBooting(false);
        return;
      }

      if (normalizedPath === '/forgot-password') {
        setRoute('forgot-password');
        setBooting(false);
        return;
      }

      try {
        const restored = await restoreSessionOnBoot();
        if (restored) {
          await loadUserAndWorkspaces();
          const hasReauthParam =
            Boolean(searchParams.get('oauth_reauth_code')) ||
            (Boolean(searchParams.get('oauth_error')) && normalizedPath === '/profile');
          setRoute(hasReauthParam ? 'profile' : 'dashboard');
        }
      } catch {
        // remain on landing
      } finally {
        setBooting(false);
      }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null;

  useEffect(() => {
    if (!user || !activeWorkspace || PUBLIC_ROUTES.has(route)) {
      setDlqCount(0);
      setUnreadNotificationsCount(0);
      setRecentNotifications([]);
      return;
    }
    let cancelled = false;
    void Promise.all([
      apiRequest<{ items: DeliveryItem[] }>('/dlq'),
      apiRequest<{ items: NotificationItem[]; unreadCount: number }>('/notifications?limit=6'),
    ])
      .then(([dlqRes, notifRes]) => {
        if (!cancelled) {
          setDlqCount(dlqRes.items.length);
          setUnreadNotificationsCount(notifRes.unreadCount);
          setRecentNotifications(notifRes.items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setDlqCount(0);
          setUnreadNotificationsCount(0);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user, activeWorkspace?.id, route]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!user || !activeWorkspace || PUBLIC_ROUTES.has(route)) return;
    return subscribeWorkspaceStream({
      workspaceId: activeWorkspace.id,
      onMessage: (msg) => {
        if (msg.kind === 'notification.created') {
          setUnreadNotificationsCount((c) => c + 1);
          setRecentNotifications((prev) =>
            prev.some((n) => n.id === msg.notification.id)
              ? prev
              : [msg.notification, ...prev].slice(0, 6)
          );
        } else if (msg.kind === 'delivery.updated') {
          void apiRequest<{ items: DeliveryItem[] }>('/dlq')
            .then((res) => setDlqCount(res.items.length))
            .catch(() => undefined);
        }
      },
    });
  }, [user, activeWorkspace?.id, route]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleNavigate = (next: RouteId) => {
    setMobileMenuOpen(false);
    setUserMenuOpen(false);
    setNotifPopoverOpen(false);
    if (next !== 'reset-password') {
      setInitialResetToken('');
    }
    if (window.location.pathname !== '/') {
      window.history.replaceState({}, '', '/');
    }
    if (!PUBLIC_ROUTES.has(next) && !user) {
      setRoute('login');
      return;
    }
    setRoute(next);
  };

  const handleAuthSuccess = async (authedUser: User, initialWorkspaces?: Workspace[]) => {
    setPendingVerification(null);
    setUser(authedUser);
    const validWorkspaces = (initialWorkspaces || []).filter((w): w is Workspace => Boolean(w && w.id));
    if (validWorkspaces.length > 0) {
      setWorkspaces(validWorkspaces);
      setLocalWorkspaceId(validWorkspaces[0].id);
      setActiveWorkspaceId(validWorkspaces[0].id);
    } else {
      await loadUserAndWorkspaces();
    }
    setRoute('dashboard');
  };

  const handleSignOut = async () => {
    setUserMenuOpen(false);
    await apiRequest('/auth/logout', { method: 'POST' }).catch(() => undefined);
    setAuthTokens(null, null);
    setActiveWorkspaceId(null);
    setUser(null);
    setWorkspaces([]);
    setLocalWorkspaceId(null);
    setDlqCount(0);
    setUnreadNotificationsCount(0);
    setRecentNotifications([]);
    setRoute('landing');
    notify('info', 'Signed out');
  };

  const switchWorkspace = (wsId: string) => {
    setLocalWorkspaceId(wsId);
    setActiveWorkspaceId(wsId);
    setSelectedEndpointId(null);
    setSelectedEventId(null);
    setSelectedDeliveryId(null);
    notify('info', 'Workspace switched');
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm font-mono text-[#71717A] dark:text-[#A1A1AA]">
          <span className="w-2 h-2 rounded-xs bg-[#8B5CF6]" />
          <span>Loading Zenvoket...</span>
        </div>
      </div>
    );
  }

  const renderContent = () => {
    if (route === 'landing') {
      return (
        <LandingPage
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          onNavigate={handleNavigate}
          isAuthenticated={Boolean(user)}
        />
      );
    }
    if (
      route === 'register' ||
      route === 'verify-otp' ||
      route === 'login' ||
      route === 'verify-email' ||
      route === 'forgot-password' ||
      route === 'reset-password'
    ) {
      return (
        <AuthPages
          mode={route}
          pendingVerification={pendingVerification}
          initialResetToken={initialResetToken}
          onClearResetToken={() => setInitialResetToken('')}
          onPendingVerification={(pending) => {
            setPendingVerification(pending);
            setRoute('verify-otp');
          }}
          onNavigate={handleNavigate}
          onAuthSuccess={handleAuthSuccess}
          onNotify={notify}
        />
      );
    }

    if (!user || !activeWorkspace) {
      return (
        <AuthPages
          mode="login"
          onNavigate={handleNavigate}
          onAuthSuccess={handleAuthSuccess}
          onNotify={notify}
        />
      );
    }

    const navGroups: Array<{
      label: string;
      items: Array<{
        id: RouteId;
        label: string;
        icon: React.ComponentType<{ className?: string }>;
        count?: number;
      }>;
    }> = [
      {
        label: 'Main',
        items: [
          { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
          { id: 'events', label: 'Events', icon: Send },
          { id: 'endpoints', label: 'Endpoints', icon: Webhook },
          { id: 'deliveries', label: 'Deliveries', icon: Activity },
          { id: 'dlq', label: 'Dead Letter Queue', icon: AlertOctagon, count: dlqCount > 0 ? dlqCount : undefined },
          { id: 'analytics', label: 'Analytics', icon: BarChart3 },
          {
            id: 'notifications',
            label: 'Alerts & Inbox',
            icon: Bell,
            count: unreadNotificationsCount > 0 ? unreadNotificationsCount : undefined,
          },
        ],
      },
      {
        label: 'Developer',
        items: [
          { id: 'api-keys', label: 'API Keys', icon: Key },
          { id: 'test-receiver', label: 'Test Receiver', icon: Radio },
          { id: 'docs', label: 'Documentation', icon: BookOpen },
        ],
      },
      {
        label: 'Management',
        items: [
          { id: 'workspace-members', label: 'Members', icon: Users },
          { id: 'audit-logs', label: 'Audit Logs', icon: FileText },
          { id: 'workspace-settings', label: 'Settings', icon: Settings },
        ],
      },
    ];

    const breadcrumbMap: Record<RouteId, { section: string; page: string; subpage?: string }> = {
      landing: { section: 'Home', page: 'Landing' },
      register: { section: 'Auth', page: 'Register' },
      'verify-otp': { section: 'Auth', page: 'Verify Email OTP' },
      login: { section: 'Auth', page: 'Login' },
      'verify-email': { section: 'Auth', page: 'Verify Email' },
      'forgot-password': { section: 'Auth', page: 'Forgot Password' },
      'reset-password': { section: 'Auth', page: 'Reset Password' },
      dashboard: { section: 'Main', page: 'Overview' },
      events: { section: 'Main', page: 'Events' },
      'event-detail': { section: 'Main', page: 'Events', subpage: 'Event Detail' },
      endpoints: { section: 'Main', page: 'Endpoints' },
      'endpoint-create': { section: 'Main', page: 'Endpoints', subpage: 'Create Endpoint' },
      'endpoint-detail': { section: 'Main', page: 'Endpoints', subpage: 'Configuration' },
      'endpoint-history': { section: 'Main', page: 'Endpoints', subpage: 'Delivery History' },
      deliveries: { section: 'Main', page: 'Deliveries' },
      'delivery-detail': { section: 'Main', page: 'Deliveries', subpage: 'Summary' },
      'delivery-attempts': { section: 'Main', page: 'Deliveries', subpage: 'Attempt History' },
      dlq: { section: 'Main', page: 'Dead Letter Queue' },
      analytics: { section: 'Main', page: 'Analytics' },
      notifications: { section: 'Main', page: 'Alert & Notification Center' },
      'api-keys': { section: 'Developer', page: 'API Keys' },
      'test-receiver': { section: 'Developer', page: 'Test Receiver' },
      docs: { section: 'Developer', page: 'Documentation' },
      'workspace-members': { section: 'Management', page: 'Members' },
      'audit-logs': { section: 'Management', page: 'Audit Logs' },
      'workspace-settings': { section: 'Management', page: 'Workspace Settings' },
      profile: { section: 'Account', page: 'Profile' },
      security: { section: 'Account', page: 'Security & Sessions' },
    };

    const crumb = breadcrumbMap[route];

    const isItemActive = (id: RouteId) => {
      if (route === id) return true;
      if (
        id === 'endpoints' &&
        (route === 'endpoint-create' || route === 'endpoint-detail' || route === 'endpoint-history')
      ) {
        return true;
      }
      if (id === 'events' && route === 'event-detail') return true;
      if (id === 'deliveries' && (route === 'delivery-detail' || route === 'delivery-attempts')) {
        return true;
      }
      if (
        id === 'workspace-settings' &&
        (route === 'profile' || route === 'security')
      ) {
        return false;
      }
      return false;
    };

    return (
      <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] text-[#09090B] dark:text-[#FAFAFA] flex">
        {/* Mobile Backdrop */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/60 backdrop-blur-xs lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-40 border-r border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5] dark:bg-[#101014] flex flex-col transition-[transform,width] duration-150 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 shrink-0 ${
            mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
          } ${sidebarCollapsed ? 'lg:w-16 w-60' : 'w-60'}`}
        >
          {/* Brand + Collapse Control */}
          <div
            className={`h-14 px-3.5 border-b border-[#E4E4E7] dark:border-[#27272A] flex items-center ${
              sidebarCollapsed ? 'lg:justify-center justify-between' : 'justify-between'
            } shrink-0`}
          >
            <button
              type="button"
              onClick={() => handleNavigate('dashboard')}
              className={`flex items-center gap-2 text-left cursor-pointer ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
            >
              <span className="w-6 h-6 rounded-md bg-[#8B5CF6] text-white flex items-center justify-center text-xs font-mono font-semibold shrink-0">
                ZV
              </span>
              <span className="text-sm font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA] font-display">
                Zenvoket
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="hidden lg:inline-flex items-center justify-center p-1.5 rounded-md text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#E4E4E7]/60 dark:hover:bg-[#1C1C22] transition-colors cursor-pointer"
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1.5 rounded-md text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA]"
              aria-label="Close sidebar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Workspace Selector */}
          <div className="px-3 py-3 border-b border-[#E4E4E7] dark:border-[#27272A]">
            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                title={`Workspace: ${activeWorkspace.name} (${activeWorkspace.role})`}
                className="hidden lg:flex w-9 h-9 mx-auto rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] items-center justify-center text-xs font-mono font-semibold text-[#09090B] dark:text-[#FAFAFA] cursor-pointer hover:border-[#8B5CF6]"
              >
                {activeWorkspace.name.slice(0, 2).toUpperCase()}
              </button>
            ) : null}

            <div className={sidebarCollapsed ? 'lg:hidden' : ''}>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[11px] font-medium text-[#71717A] dark:text-[#71717A]">
                  Workspace
                </span>
                <button
                  type="button"
                  onClick={() => handleNavigate('workspace-settings')}
                  className="text-[11px] font-mono text-[#71717A] hover:text-[#8B5CF6] transition-colors cursor-pointer"
                >
                  {activeWorkspace.role}
                </button>
              </div>
              <select
                value={activeWorkspace.id}
                onChange={(e) => switchWorkspace(e.target.value)}
                aria-label="Active workspace"
                className="w-full rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] px-2.5 py-1.5 text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] focus:outline-none focus:border-[#8B5CF6]"
              >
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.role})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Nav Groups */}
          <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
            {navGroups.map((group) => (
              <div key={group.label}>
                <p
                  className={`px-2.5 text-[11px] font-medium text-[#71717A] mb-1.5 ${
                    sidebarCollapsed ? 'lg:hidden' : ''
                  }`}
                >
                  {group.label}
                </p>
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = isItemActive(item.id);
                    return (
                      <div key={item.id} className="relative group">
                        <button
                          type="button"
                          onClick={() => handleNavigate(item.id)}
                          title={sidebarCollapsed ? item.label : undefined}
                          aria-label={item.label}
                          className={`w-full flex items-center ${
                            sidebarCollapsed ? 'lg:justify-center lg:px-0 px-2.5' : 'px-2.5'
                          } py-2 gap-2.5 text-xs font-medium rounded-lg transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-[#8B5CF6]/15 text-[#7C3AED] dark:text-[#FAFAFA] border border-[#8B5CF6]/30'
                              : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#E4E4E7]/60 dark:hover:bg-[#1C1C22] border border-transparent'
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              active ? 'text-[#8B5CF6]' : ''
                            }`}
                          />
                          <span
                            className={`truncate flex-1 text-left ${
                              sidebarCollapsed ? 'lg:hidden' : ''
                            }`}
                          >
                            {item.label}
                          </span>
                          {item.count !== undefined && (
                            <span
                              className={`text-[11px] font-mono tabular-nums text-[#EF4444] ${
                                sidebarCollapsed ? 'lg:hidden' : ''
                              }`}
                            >
                              {item.count}
                            </span>
                          )}
                        </button>

                        {sidebarCollapsed && (
                          <div
                            role="tooltip"
                            className="hidden lg:block pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-full top-1/2 -translate-y-1/2 ml-2.5 z-50 px-2.5 py-1 rounded-md border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#1C1C22] text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap shadow-md"
                          >
                            {item.label}
                            {item.count !== undefined ? ` (${item.count})` : ''}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          {/* Bottom User & System Actions */}
          <div className="p-2.5 border-t border-[#E4E4E7] dark:border-[#27272A] space-y-1.5">
            <button
              type="button"
              onClick={() => handleNavigate('profile')}
              title={sidebarCollapsed ? `${user.name} (${user.email})` : undefined}
              className={`w-full flex items-center ${
                sidebarCollapsed ? 'lg:justify-center lg:px-0 px-2.5' : 'px-2.5'
              } py-2 gap-2.5 rounded-lg hover:bg-[#E4E4E7]/60 dark:hover:bg-[#1C1C22] transition-colors text-left cursor-pointer`}
            >
              <span className="w-7 h-7 rounded-md bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 text-[#8B5CF6] flex items-center justify-center text-[11px] font-mono font-semibold shrink-0">
                {getInitials(user.name)}
              </span>
              <div className={`min-w-0 flex-1 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                <p className="text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] truncate">
                  {user.name}
                </p>
                <p className="text-[11px] text-[#71717A] truncate">{user.email}</p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              title={sidebarCollapsed ? 'Sign Out' : undefined}
              className={`w-full flex items-center ${
                sidebarCollapsed ? 'lg:justify-center lg:px-0 px-2.5' : 'px-2.5'
              } py-2 gap-2 text-xs font-medium rounded-lg text-[#71717A] hover:text-[#EF4444] hover:bg-[#E4E4E7]/60 dark:hover:bg-[#1C1C22] transition-colors whitespace-nowrap cursor-pointer`}
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span className={sidebarCollapsed ? 'lg:hidden' : ''}>Sign Out</span>
            </button>
          </div>
        </aside>

        {/* Main Viewport */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="sticky top-0 z-20 h-14 border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA]/90 dark:bg-[#09090B]/90 backdrop-blur-xs px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-1.5 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] text-[#52525B] dark:text-[#A1A1AA]"
                aria-label="Open menu"
              >
                <Menu className="w-4 h-4" />
              </button>

              <nav
                aria-label="Breadcrumb"
                className="flex items-center gap-1.5 text-xs text-[#71717A] dark:text-[#A1A1AA] min-w-0 truncate"
              >
                <button
                  type="button"
                  onClick={() => handleNavigate('dashboard')}
                  className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors truncate cursor-pointer"
                >
                  {activeWorkspace.name}
                </button>
                <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[#71717A]" />
                <span className="hidden sm:inline truncate">{crumb.section}</span>
                <ChevronRight className="w-3.5 h-3.5 hidden sm:inline shrink-0 text-[#71717A]" />
                <span
                  className={`truncate ${
                    crumb.subpage
                      ? 'text-[#71717A] dark:text-[#A1A1AA]'
                      : 'font-medium text-[#09090B] dark:text-[#FAFAFA]'
                  }`}
                >
                  {crumb.page}
                </span>
                {crumb.subpage && (
                  <>
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[#71717A]" />
                    <span className="font-medium text-[#09090B] dark:text-[#FAFAFA] truncate">
                      {crumb.subpage}
                    </span>
                  </>
                )}
              </nav>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {/* Notification Bell Popover */}
              <div className="relative" ref={notifMenuRef}>
                <button
                  type="button"
                  onClick={() => setNotifPopoverOpen((o) => !o)}
                  aria-label="Notifications"
                  aria-expanded={notifPopoverOpen}
                  className="relative inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
                  title="Alert & Notification Center"
                >
                  <Bell className="w-4 h-4" />
                  {unreadNotificationsCount > 0 && (
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-[#8B5CF6]">
                      {unreadNotificationsCount}
                    </span>
                  )}
                </button>

                {notifPopoverOpen && (
                  <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] shadow-xl z-40 overflow-hidden">
                    <div className="px-4 py-3 border-b border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                        Workspace Alerts ({unreadNotificationsCount} unread)
                      </span>
                      <button
                        type="button"
                        onClick={() => handleNavigate('notifications')}
                        className="text-xs font-medium text-[#8B5CF6] hover:underline cursor-pointer"
                      >
                        Open Center
                      </button>
                    </div>
                    {recentNotifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#71717A]">
                        No notifications recorded yet.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] max-h-72 overflow-y-auto">
                        {recentNotifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => handleNavigate('notifications')}
                            className={`w-full text-left px-4 py-2.5 hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] transition-colors cursor-pointer ${
                              !n.readAt ? 'bg-[#8B5CF6]/[0.04]' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] truncate">
                                {n.title}
                              </span>
                              {!n.readAt && (
                                <span className="w-1.5 h-1.5 rounded-xs bg-[#8B5CF6] shrink-0" />
                              )}
                            </div>
                            <p className="text-[11px] text-[#71717A] truncate mt-0.5">{n.message}</p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setDarkMode((d) => !d)}
                className="p-2 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors cursor-pointer"
                aria-label="Toggle theme"
                title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              {/* Account Dropdown */}
              <div className="relative" ref={userMenuRef}>
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((o) => !o)}
                  aria-expanded={userMenuOpen}
                  aria-haspopup="menu"
                  className="inline-flex items-center gap-2 h-9 px-2.5 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span className="w-5 h-5 rounded bg-[#8B5CF6]/15 text-[#8B5CF6] flex items-center justify-center text-[10px] font-mono font-semibold">
                    {getInitials(user.name)}
                  </span>
                  <span className="hidden sm:inline max-w-[130px] truncate">{user.name}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#71717A]" />
                </button>

                {userMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-56 rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#15151A] shadow-xl py-1.5 z-40"
                  >
                    <div className="px-3.5 py-2 border-b border-[#E4E4E7] dark:border-[#27272A]">
                      <p className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA] truncate">
                        {user.name}
                      </p>
                      <p className="text-[11px] text-[#71717A] truncate">{user.email}</p>
                    </div>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleNavigate('profile')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] cursor-pointer"
                    >
                      <UserIcon className="w-3.5 h-3.5" />
                      Profile
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleNavigate('security')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] cursor-pointer"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      Security &amp; Sessions
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => handleNavigate('workspace-settings')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] cursor-pointer"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      Workspace Settings
                    </button>
                    <div className="my-1 border-t border-[#E4E4E7] dark:border-[#27272A]" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleSignOut()}
                      className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs text-[#EF4444] hover:bg-[#F4F4F5] dark:hover:bg-[#1C1C22] cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          <main className="flex-1 p-5 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
            {route === 'dashboard' && (
              <DashboardOverviewView
                workspace={activeWorkspace}
                userName={user.name}
                onNavigate={handleNavigate}
                onSelectEvent={(id) => {
                  setSelectedEventId(id);
                  setRoute('event-detail');
                }}
                onSelectDelivery={(id) => {
                  setSelectedDeliveryId(id);
                  setRoute('delivery-detail');
                }}
                onSelectEndpoint={(id) => {
                  setSelectedEndpointId(id);
                  setRoute('endpoint-detail');
                }}
              />
            )}
            {route === 'workspace-settings' && (
              <WorkspaceSettingsView
                workspace={activeWorkspace}
                onNavigate={handleNavigate}
                onWorkspaceUpdated={loadUserAndWorkspaces}
                onWorkspaceDeleted={async () => {
                  setLocalWorkspaceId(null);
                  await loadUserAndWorkspaces();
                  setRoute('dashboard');
                }}
                onWorkspaceCreated={(ws) => {
                  setWorkspaces((prev) => [...prev, ws]);
                  switchWorkspace(ws.id);
                  setRoute('dashboard');
                }}
                onNotify={notify}
              />
            )}
            {route === 'workspace-members' && (
              <WorkspaceMembersView
                workspace={activeWorkspace}
                currentUser={user}
                onNavigate={handleNavigate}
                onWorkspaceRefresh={loadUserAndWorkspaces}
                onNotify={notify}
              />
            )}
            {route === 'api-keys' && (
              <ApiKeysView
                workspace={activeWorkspace}
                onNavigate={handleNavigate}
                onNotify={notify}
              />
            )}
            {route === 'endpoints' && (
              <EndpointsListView
                workspace={activeWorkspace}
                onNavigate={handleNavigate}
                onSelectEndpoint={(id, subView) => {
                  setSelectedEndpointId(id);
                  setRoute(subView || 'endpoint-detail');
                }}
                onNotify={notify}
              />
            )}
            {route === 'endpoint-create' && (
              <CreateEndpointView
                onBack={() => setRoute('endpoints')}
                onCreated={(id) => {
                  setSelectedEndpointId(id);
                  setRoute('endpoint-detail');
                }}
                onOpenTestReceiver={() => setRoute('test-receiver')}
                onNotify={notify}
              />
            )}
            {(route === 'endpoint-detail' || route === 'endpoint-history') && selectedEndpointId && (
              <EndpointDetailAndHistoryView
                endpointId={selectedEndpointId}
                mode={route}
                workspace={activeWorkspace}
                onBack={() => setRoute('endpoints')}
                onSwitchMode={(m) => setRoute(m)}
                onSelectDelivery={(delId) => {
                  setSelectedDeliveryId(delId);
                  setRoute('delivery-detail');
                }}
                onNotify={notify}
              />
            )}
            {route === 'events' && (
              <EventsExplorerView
                workspace={activeWorkspace}
                onSelectEvent={(id) => {
                  setSelectedEventId(id);
                  setRoute('event-detail');
                }}
                onSelectDelivery={(delId) => {
                  setSelectedDeliveryId(delId);
                  setRoute('delivery-detail');
                }}
                onNotify={notify}
              />
            )}
            {route === 'event-detail' && selectedEventId && (
              <EventDetailView
                eventId={selectedEventId}
                onBack={() => setRoute('events')}
                onSelectDelivery={(delId) => {
                  setSelectedDeliveryId(delId);
                  setRoute('delivery-detail');
                }}
              />
            )}
            {route === 'deliveries' && (
              <DeliveriesListView
                workspace={activeWorkspace}
                onSelectDelivery={(id, subView) => {
                  setSelectedDeliveryId(id);
                  setRoute(subView || 'delivery-detail');
                }}
                onNotify={notify}
              />
            )}
            {(route === 'delivery-detail' || route === 'delivery-attempts') && selectedDeliveryId && (
              <DeliveryDetailAndAttemptsView
                deliveryId={selectedDeliveryId}
                mode={route}
                onBack={() => setRoute('deliveries')}
                onSwitchMode={(m) => setRoute(m)}
                onNotify={notify}
              />
            )}
            {route === 'dlq' && (
              <DeadLetterQueueView
                workspace={activeWorkspace}
                onSelectDelivery={(id) => {
                  setSelectedDeliveryId(id);
                  setRoute('delivery-detail');
                }}
                onNotify={notify}
              />
            )}
            {route === 'analytics' && (
              <AnalyticsView
                workspace={activeWorkspace}
                onSelectEndpoint={(id) => {
                  setSelectedEndpointId(id);
                  setRoute('endpoint-detail');
                }}
              />
            )}
            {route === 'notifications' && (
              <NotificationsCenterView
                workspace={activeWorkspace}
                onSelectDelivery={(id) => {
                  setSelectedDeliveryId(id);
                  setRoute('delivery-detail');
                }}
                onSelectEndpoint={(id) => {
                  setSelectedEndpointId(id);
                  setRoute('endpoint-detail');
                }}
                onUnreadCountChange={setUnreadNotificationsCount}
                onNotify={notify}
              />
            )}
            {route === 'audit-logs' && <AuditLogsView workspace={activeWorkspace} />}
            {route === 'profile' && (
              <ProfileView
                user={user}
                onNavigate={handleNavigate}
                onSwitchWorkspaceRoute={(wsId, targetRoute) => {
                  setLocalWorkspaceId(wsId);
                  setActiveWorkspaceId(wsId);
                  setSelectedEndpointId(null);
                  setSelectedEventId(null);
                  setSelectedDeliveryId(null);
                  setRoute(targetRoute);
                }}
                onUserUpdated={setUser}
                onAccountDeleted={() => {
                  setAuthTokens(null, null);
                  setActiveWorkspaceId(null);
                  setUser(null);
                  setWorkspaces([]);
                  setLocalWorkspaceId(null);
                  setDlqCount(0);
                  setSelectedEndpointId(null);
                  setSelectedEventId(null);
                  setSelectedDeliveryId(null);
                  setRoute('login');
                }}
                onNotify={notify}
              />
            )}
            {route === 'security' && (
              <SecuritySessionsView
                onNavigate={handleNavigate}
                onLoggedOutAll={() => {
                  setAuthTokens(null, null);
                  setUser(null);
                  setRoute('login');
                }}
                onNotify={notify}
              />
            )}
            {route === 'docs' && (
              <ApiDocumentationView
                workspace={activeWorkspace}
                onNavigate={handleNavigate}
                onNotify={notify}
              />
            )}
            {route === 'test-receiver' && (
              <TestReceiverInspectorView workspace={activeWorkspace} onNotify={notify} />
            )}
          </main>
        </div>
      </div>
    );
  };

  return (
    <>
      {renderContent()}
      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </>
  );
}
