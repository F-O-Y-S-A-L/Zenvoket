import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  BarChart3,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  FileText,
  Key,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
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
import {
  BrandMark,
  Button,
  FieldLabel,
  formatRelativeTime,
  inputBaseClass,
  Modal,
  ToastStack,
  type ToastMessage,
} from './components/UiPrimitives';
import type { NotificationItem, RouteId, User, Workspace } from './types';

const DashboardOverviewView = lazy(() =>
  import('./views/CoreWorkspaceViews').then((m) => ({ default: m.DashboardOverviewView }))
);
const ProfileView = lazy(() =>
  import('./views/CoreWorkspaceViews').then((m) => ({ default: m.ProfileView }))
);
const SecuritySessionsView = lazy(() =>
  import('./views/CoreWorkspaceViews').then((m) => ({ default: m.SecuritySessionsView }))
);
const WorkspaceMembersView = lazy(() =>
  import('./views/CoreWorkspaceViews').then((m) => ({ default: m.WorkspaceMembersView }))
);
const WorkspaceSettingsView = lazy(() =>
  import('./views/CoreWorkspaceViews').then((m) => ({ default: m.WorkspaceSettingsView }))
);
const DeadLetterQueueView = lazy(() =>
  import('./views/EventsDeliveriesViews').then((m) => ({ default: m.DeadLetterQueueView }))
);
const DeliveriesListView = lazy(() =>
  import('./views/EventsDeliveriesViews').then((m) => ({ default: m.DeliveriesListView }))
);
const DeliveryDetailAndAttemptsView = lazy(() =>
  import('./views/EventsDeliveriesViews').then((m) => ({ default: m.DeliveryDetailAndAttemptsView }))
);
const EventDetailView = lazy(() =>
  import('./views/EventsDeliveriesViews').then((m) => ({ default: m.EventDetailView }))
);
const EventsExplorerView = lazy(() =>
  import('./views/EventsDeliveriesViews').then((m) => ({ default: m.EventsExplorerView }))
);
const ApiKeysView = lazy(() =>
  import('./views/KeysAndEndpointsViews').then((m) => ({ default: m.ApiKeysView }))
);
const CreateEndpointView = lazy(() =>
  import('./views/KeysAndEndpointsViews').then((m) => ({ default: m.CreateEndpointView }))
);
const EndpointDetailAndHistoryView = lazy(() =>
  import('./views/KeysAndEndpointsViews').then((m) => ({ default: m.EndpointDetailAndHistoryView }))
);
const EndpointsListView = lazy(() =>
  import('./views/KeysAndEndpointsViews').then((m) => ({ default: m.EndpointsListView }))
);
const AuthPages = lazy(() =>
  import('./views/LandingAndAuth').then((m) => ({ default: m.AuthPages }))
);
const LandingPage = lazy(() =>
  import('./views/LandingAndAuth').then((m) => ({ default: m.LandingPage }))
);
const NotificationsCenterView = lazy(() =>
  import('./views/NotificationsView').then((m) => ({ default: m.NotificationsCenterView }))
);
const AnalyticsView = lazy(() =>
  import('./views/ObservabilityAndDocsViews').then((m) => ({ default: m.AnalyticsView }))
);
const ApiDocumentationView = lazy(() =>
  import('./views/ObservabilityAndDocsViews').then((m) => ({ default: m.ApiDocumentationView }))
);
const AuditLogsView = lazy(() =>
  import('./views/ObservabilityAndDocsViews').then((m) => ({ default: m.AuditLogsView }))
);
const TestReceiverInspectorView = lazy(() =>
  import('./views/ObservabilityAndDocsViews').then((m) => ({ default: m.TestReceiverInspectorView }))
);

function ViewFallback() {
  return (
    <div className="flex items-center justify-center py-24">
      <div className="w-5 h-5 rounded-full border-2 border-[#E4E4E7] dark:border-[#27272A] border-t-[#09090B] dark:border-t-[#FAFAFA] animate-spin" />
    </div>
  );
}

const PUBLIC_ROUTES = new Set<RouteId>([
  'landing',
  'register',
  'verify-otp',
  'login',
  'verify-email',
  'forgot-password',
  'reset-password',
]);

interface RouteParams {
  endpointId?: string | null;
  eventId?: string | null;
  deliveryId?: string | null;
}

function routeToPath(route: RouteId, params: RouteParams = {}): string {
  switch (route) {
    case 'landing':
      return '/';
    case 'register':
      return '/register';
    case 'verify-otp':
      return '/verify-otp';
    case 'login':
      return '/login';
    case 'verify-email':
      return '/verify-email';
    case 'forgot-password':
      return '/forgot-password';
    case 'reset-password':
      return '/reset-password';
    case 'dashboard':
      return '/overview';
    case 'events':
      return '/events';
    case 'event-detail':
      return params.eventId ? `/events/${encodeURIComponent(params.eventId)}` : '/events';
    case 'endpoints':
      return '/endpoints';
    case 'endpoint-create':
      return '/endpoints/new';
    case 'endpoint-detail':
      return params.endpointId ? `/endpoints/${encodeURIComponent(params.endpointId)}` : '/endpoints';
    case 'endpoint-history':
      return params.endpointId
        ? `/endpoints/${encodeURIComponent(params.endpointId)}/history`
        : '/endpoints';
    case 'deliveries':
      return '/deliveries';
    case 'delivery-detail':
      return params.deliveryId ? `/deliveries/${encodeURIComponent(params.deliveryId)}` : '/deliveries';
    case 'delivery-attempts':
      return params.deliveryId
        ? `/deliveries/${encodeURIComponent(params.deliveryId)}/attempts`
        : '/deliveries';
    case 'dlq':
      return '/dlq';
    case 'analytics':
      return '/analytics';
    case 'notifications':
      return '/alerts';
    case 'api-keys':
      return '/api-keys';
    case 'test-receiver':
      return '/test-receiver';
    case 'docs':
      return '/docs';
    case 'workspace-members':
      return '/members';
    case 'audit-logs':
      return '/audit-logs';
    case 'workspace-settings':
      return '/settings';
    case 'profile':
      return '/profile';
    case 'security':
      return '/security';
  }
}

function pathToRoute(pathname: string): {
  route: RouteId;
  endpointId?: string | null;
  eventId?: string | null;
  deliveryId?: string | null;
} {
  const clean = pathname.replace(/\/+$/, '') || '/';
  const exactMap: Record<string, RouteId> = {
    '/': 'landing',
    '/register': 'register',
    '/verify-otp': 'verify-otp',
    '/login': 'login',
    '/verify-email': 'verify-email',
    '/forgot-password': 'forgot-password',
    '/reset-password': 'reset-password',
    '/overview': 'dashboard',
    '/dashboard': 'dashboard',
    '/events': 'events',
    '/endpoints': 'endpoints',
    '/endpoints/new': 'endpoint-create',
    '/deliveries': 'deliveries',
    '/dlq': 'dlq',
    '/analytics': 'analytics',
    '/alerts': 'notifications',
    '/notifications': 'notifications',
    '/api-keys': 'api-keys',
    '/test-receiver': 'test-receiver',
    '/docs': 'docs',
    '/members': 'workspace-members',
    '/audit-logs': 'audit-logs',
    '/settings': 'workspace-settings',
    '/profile': 'profile',
    '/security': 'security',
  };
  if (exactMap[clean]) return { route: exactMap[clean] };

  const evMatch = clean.match(/^\/events\/([^/]+)$/);
  if (evMatch) return { route: 'event-detail', eventId: decodeURIComponent(evMatch[1]) };

  const epHistMatch = clean.match(/^\/endpoints\/([^/]+)\/history$/);
  if (epHistMatch) {
    return { route: 'endpoint-history', endpointId: decodeURIComponent(epHistMatch[1]) };
  }
  const epMatch = clean.match(/^\/endpoints\/([^/]+)$/);
  if (epMatch) return { route: 'endpoint-detail', endpointId: decodeURIComponent(epMatch[1]) };

  const delAttMatch = clean.match(/^\/deliveries\/([^/]+)\/attempts$/);
  if (delAttMatch) {
    return { route: 'delivery-attempts', deliveryId: decodeURIComponent(delAttMatch[1]) };
  }
  const delMatch = clean.match(/^\/deliveries\/([^/]+)$/);
  if (delMatch) return { route: 'delivery-detail', deliveryId: decodeURIComponent(delMatch[1]) };

  return { route: 'landing' };
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function App() {
  const [darkMode, setDarkMode] = useState(() => {
    if (typeof window === 'undefined') return true;
    const saved = localStorage.getItem('zenvoket_theme');
    return saved ? saved === 'dark' : true;
  });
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
  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);
  const [createWsOpen, setCreateWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [creatingWs, setCreatingWs] = useState(false);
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
  const wsMenuRef = useRef<HTMLDivElement | null>(null);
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
    localStorage.setItem('zenvoket_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
      if (wsMenuRef.current && !wsMenuRef.current.contains(e.target as Node)) {
        setWsMenuOpen(false);
      }
      if (notifMenuRef.current && !notifMenuRef.current.contains(e.target as Node)) {
        setNotifPopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUserMenuOpen(false);
        setWsMenuOpen(false);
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

  const userRef = useRef<User | null>(user);
  userRef.current = user;

  useEffect(() => {
    const onPopState = () => {
      const parsed = pathToRoute(window.location.pathname);
      if (parsed.endpointId !== undefined) setSelectedEndpointId(parsed.endpointId);
      if (parsed.eventId !== undefined) setSelectedEventId(parsed.eventId);
      if (parsed.deliveryId !== undefined) setSelectedDeliveryId(parsed.deliveryId);
      if (!PUBLIC_ROUTES.has(parsed.route) && !userRef.current) {
        setRoute('login');
      } else {
        setRoute(parsed.route);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback(
    (next: RouteId, params: RouteParams = {}, replace = false) => {
      setMobileMenuOpen(false);
      setUserMenuOpen(false);
      setWsMenuOpen(false);
      setNotifPopoverOpen(false);

      if (next !== 'reset-password') {
        setInitialResetToken('');
      }
      if (params.endpointId !== undefined) setSelectedEndpointId(params.endpointId);
      if (params.eventId !== undefined) setSelectedEventId(params.eventId);
      if (params.deliveryId !== undefined) setSelectedDeliveryId(params.deliveryId);

      const resolvedRoute: RouteId = !PUBLIC_ROUTES.has(next) && !userRef.current ? 'login' : next;
      const targetPath = routeToPath(resolvedRoute, {
        endpointId: params.endpointId ?? selectedEndpointId,
        eventId: params.eventId ?? selectedEventId,
        deliveryId: params.deliveryId ?? selectedDeliveryId,
      });

      if (window.location.pathname !== targetPath) {
        if (replace) {
          window.history.replaceState({}, '', targetPath);
        } else {
          window.history.pushState({}, '', targetPath);
        }
      }
      setRoute(resolvedRoute);
    },
    [selectedEndpointId, selectedEventId, selectedDeliveryId]
  );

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
      const urlResetToken = (
        searchParams.get('token') ||
        searchParams.get('reset_token') ||
        ''
      ).trim();

      if (normalizedPath === '/reset-password' || Boolean(urlResetToken)) {
        if (urlResetToken) {
          setInitialResetToken(urlResetToken);
        }
        window.history.replaceState({}, '', '/reset-password');
        setRoute('reset-password');
        setBooting(false);
        return;
      }

      const initialParsed = pathToRoute(normalizedPath);

      try {
        const restored = await restoreSessionOnBoot();
        if (restored) {
          await loadUserAndWorkspaces();
          const hasReauthParam =
            Boolean(searchParams.get('oauth_reauth_code')) ||
            (Boolean(searchParams.get('oauth_error')) && normalizedPath === '/profile');
          if (hasReauthParam) {
            setRoute('profile');
          } else if (initialParsed.route !== 'landing' && !PUBLIC_ROUTES.has(initialParsed.route)) {
            if (initialParsed.endpointId) setSelectedEndpointId(initialParsed.endpointId);
            if (initialParsed.eventId) setSelectedEventId(initialParsed.eventId);
            if (initialParsed.deliveryId) setSelectedDeliveryId(initialParsed.deliveryId);
            setRoute(initialParsed.route);
          } else {
            window.history.replaceState({}, '', '/overview');
            setRoute('dashboard');
          }
        } else if (PUBLIC_ROUTES.has(initialParsed.route)) {
          setRoute(initialParsed.route);
        } else {
          window.history.replaceState({}, '', '/login');
          setRoute('login');
        }
      } catch {
        if (PUBLIC_ROUTES.has(initialParsed.route)) {
          setRoute(initialParsed.route);
        } else {
          setRoute('landing');
        }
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
      apiRequest<{ inDlqCount: number }>('/dlq/summary'),
      apiRequest<{ items: NotificationItem[]; unreadCount: number }>('/notifications?limit=6'),
    ])
      .then(([dlqSummary, notifRes]) => {
        if (!cancelled) {
          setDlqCount(dlqSummary.inDlqCount);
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
    let dlqRefreshTimer: ReturnType<typeof setTimeout> | null = null;
    let unmounted = false;

    const scheduleDlqSummaryRefresh = () => {
      if (dlqRefreshTimer) return;
      dlqRefreshTimer = setTimeout(() => {
        dlqRefreshTimer = null;
        if (unmounted) return;
        void apiRequest<{ inDlqCount: number }>('/dlq/summary')
          .then((res) => {
            if (!unmounted) setDlqCount(res.inDlqCount);
          })
          .catch(() => undefined);
      }, 750);
    };

    const unsubscribe = subscribeWorkspaceStream({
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
          const status = (msg as { delivery?: { status?: string } }).delivery?.status;
          if (!status || status === 'dlq' || status === 'succeeded' || status === 'queued') {
            scheduleDlqSummaryRefresh();
          }
        }
      },
    });
    return () => {
      unmounted = true;
      if (dlqRefreshTimer) clearTimeout(dlqRefreshTimer);
      unsubscribe();
    };
  }, [user, activeWorkspace?.id, route]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleNavigate = (next: RouteId) => {
    navigate(next);
  };

  const handleAuthSuccess = async (authedUser: User, initialWorkspaces?: Workspace[]) => {
    setPendingVerification(null);
    setUser(authedUser);
    userRef.current = authedUser;
    const validWorkspaces = (initialWorkspaces || []).filter((w): w is Workspace => Boolean(w && w.id));
    if (validWorkspaces.length > 0) {
      setWorkspaces(validWorkspaces);
      setLocalWorkspaceId(validWorkspaces[0].id);
      setActiveWorkspaceId(validWorkspaces[0].id);
    } else {
      await loadUserAndWorkspaces();
    }
    window.history.replaceState({}, '', '/overview');
    setRoute('dashboard');
  };

  const handleSignOut = async () => {
    setUserMenuOpen(false);
    await apiRequest('/auth/logout', { method: 'POST' }).catch(() => undefined);
    setAuthTokens(null, null);
    setActiveWorkspaceId(null);
    setUser(null);
    userRef.current = null;
    setWorkspaces([]);
    setLocalWorkspaceId(null);
    setDlqCount(0);
    setUnreadNotificationsCount(0);
    setRecentNotifications([]);
    window.history.replaceState({}, '', '/');
    setRoute('landing');
    notify('info', 'Signed out');
  };

  const switchWorkspace = (wsId: string) => {
    setWsMenuOpen(false);
    setLocalWorkspaceId(wsId);
    setActiveWorkspaceId(wsId);
    setSelectedEndpointId(null);
    setSelectedEventId(null);
    setSelectedDeliveryId(null);
    if (
      route === 'endpoint-detail' ||
      route === 'endpoint-history' ||
      route === 'event-detail' ||
      route === 'delivery-detail' ||
      route === 'delivery-attempts'
    ) {
      navigate('dashboard');
    }
    notify('info', 'Workspace switched');
  };

  const handleCreateWorkspaceModal = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newWsName.trim();
    if (!trimmed) return;
    setCreatingWs(true);
    try {
      const res = await apiRequest<{ workspace: Workspace }>('/workspaces', {
        method: 'POST',
        body: { name: trimmed },
      });
      setWorkspaces((prev) => [...prev, res.workspace]);
      setNewWsName('');
      setCreateWsOpen(false);
      setLocalWorkspaceId(res.workspace.id);
      setActiveWorkspaceId(res.workspace.id);
      setSelectedEndpointId(null);
      setSelectedEventId(null);
      setSelectedDeliveryId(null);
      navigate('dashboard');
      notify('success', 'Workspace created', res.workspace.name);
    } catch (err) {
      notify('error', 'Failed to create workspace', (err as Error).message);
    } finally {
      setCreatingWs(false);
    }
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-[#71717A] dark:text-[#A1A1AA]">
          <BrandMark size="sm" />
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
            window.history.pushState({}, '', '/verify-otp');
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
        label: 'Core',
        items: [
          { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
          { id: 'events', label: 'Events', icon: Send },
          { id: 'deliveries', label: 'Deliveries', icon: Activity },
          {
            id: 'dlq',
            label: 'DLQ',
            icon: AlertOctagon,
            count: dlqCount > 0 ? dlqCount : undefined,
          },
        ],
      },
      {
        label: 'Configure',
        items: [
          { id: 'endpoints', label: 'Endpoints', icon: Webhook },
          { id: 'api-keys', label: 'API Keys', icon: Key },
          {
            id: 'notifications',
            label: 'Alerts',
            icon: Bell,
            count: unreadNotificationsCount > 0 ? unreadNotificationsCount : undefined,
          },
        ],
      },
      {
        label: 'Observe',
        items: [
          { id: 'analytics', label: 'Analytics', icon: BarChart3 },
          { id: 'audit-logs', label: 'Audit Logs', icon: FileText },
        ],
      },
      {
        label: 'Tools',
        items: [
          { id: 'test-receiver', label: 'Test Receiver', icon: Radio },
          { id: 'docs', label: 'Documentation', icon: BookOpen },
        ],
      },
      {
        label: 'Workspace',
        items: [
          { id: 'workspace-members', label: 'Members', icon: Users },
          { id: 'workspace-settings', label: 'Settings', icon: Settings },
        ],
      },
    ];

    const breadcrumbMap: Record<RouteId, { page: string; parent?: RouteId; subpage?: string }> = {
      landing: { page: 'Home' },
      register: { page: 'Register' },
      'verify-otp': { page: 'Verify Email' },
      login: { page: 'Sign In' },
      'verify-email': { page: 'Verify Email' },
      'forgot-password': { page: 'Forgot Password' },
      'reset-password': { page: 'Reset Password' },
      dashboard: { page: 'Overview' },
      events: { page: 'Events' },
      'event-detail': { page: 'Events', parent: 'events', subpage: 'Detail' },
      endpoints: { page: 'Endpoints' },
      'endpoint-create': { page: 'Endpoints', parent: 'endpoints', subpage: 'New' },
      'endpoint-detail': { page: 'Endpoints', parent: 'endpoints', subpage: 'Configuration' },
      'endpoint-history': { page: 'Endpoints', parent: 'endpoints', subpage: 'History' },
      deliveries: { page: 'Deliveries' },
      'delivery-detail': { page: 'Deliveries', parent: 'deliveries', subpage: 'Summary' },
      'delivery-attempts': { page: 'Deliveries', parent: 'deliveries', subpage: 'Attempts' },
      dlq: { page: 'DLQ' },
      analytics: { page: 'Analytics' },
      notifications: { page: 'Alerts' },
      'api-keys': { page: 'API Keys' },
      'test-receiver': { page: 'Test Receiver' },
      docs: { page: 'Documentation' },
      'workspace-members': { page: 'Members' },
      'audit-logs': { page: 'Audit Logs' },
      'workspace-settings': { page: 'Settings' },
      profile: { page: 'Profile' },
      security: { page: 'Security' },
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
      return false;
    };

    return (
      <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] text-[#09090B] dark:text-[#FAFAFA] flex">
        {/* Mobile Backdrop */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/45 lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Sidebar */}
        <aside
          className={`fixed inset-y-0 left-0 z-40 border-r border-[#E4E4E7] dark:border-[#27272A] bg-[#F4F4F5] dark:bg-[#0D0D10] flex flex-col transition-[transform,width] duration-150 lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 shrink-0 ${
            mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
          } ${sidebarCollapsed ? 'lg:w-14 w-60' : 'w-60'}`}
        >
          {/* Brand + Collapse */}
          <div
            className={`h-14 px-3.5 flex items-center ${
              sidebarCollapsed ? 'lg:justify-center justify-between' : 'justify-between'
            } shrink-0`}
          >
            <button
              type="button"
              onClick={() => navigate('dashboard')}
              className={`flex items-center gap-2 text-left cursor-pointer ${
                sidebarCollapsed ? 'lg:hidden' : ''
              }`}
            >
              <BrandMark size="md" />
              <span className="text-sm font-semibold tracking-tight text-[#09090B] dark:text-[#FAFAFA] font-display">
                Zenvoket
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              className="hidden lg:inline-flex items-center justify-center p-1.5 rounded-md text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#E4E4E7]/60 dark:hover:bg-[#18181B] transition-colors cursor-pointer"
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
              className="lg:hidden p-1.5 rounded-md text-[#71717A] hover:text-[#09090B] dark:hover:text-[#FAFAFA] cursor-pointer"
              aria-label="Close sidebar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Workspace Switcher Popover */}
          <div className="px-2.5 pb-2 relative" ref={wsMenuRef}>
            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={() => setSidebarCollapsed(false)}
                title={`${activeWorkspace.name} (${activeWorkspace.role})`}
                className="hidden lg:flex w-9 h-9 mx-auto rounded-lg bg-[#E4E4E7]/70 dark:bg-[#18181B] items-center justify-center text-[11px] font-mono font-semibold text-[#09090B] dark:text-[#FAFAFA] cursor-pointer"
              >
                {activeWorkspace.name.slice(0, 2).toUpperCase()}
              </button>
            ) : null}

            <div className={sidebarCollapsed ? 'lg:hidden' : ''}>
              <button
                type="button"
                onClick={() => setWsMenuOpen((o) => !o)}
                aria-expanded={wsMenuOpen}
                aria-haspopup="listbox"
                aria-label="Active workspace"
                className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] hover:bg-[#FAFAFA] dark:hover:bg-[#18181B] transition-colors cursor-pointer text-left"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] truncate">
                    {activeWorkspace.name}
                  </p>
                  <p className="text-[11px] text-[#71717A] truncate">{activeWorkspace.role}</p>
                </div>
                <ChevronsUpDown className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
              </button>

              {wsMenuOpen && (
                <div
                  role="listbox"
                  className="absolute left-2.5 right-2.5 mt-1.5 rounded-lg border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] shadow-lg py-1 z-50"
                >
                  <div className="max-h-52 overflow-y-auto">
                    {workspaces.map((w) => {
                      const isCurrent = w.id === activeWorkspace.id;
                      return (
                        <button
                          key={w.id}
                          type="button"
                          role="option"
                          aria-selected={isCurrent}
                          onClick={() => switchWorkspace(w.id)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-1.5 text-left hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] truncate">
                              {w.name}
                            </p>
                            <p className="text-[11px] text-[#71717A]">{w.role}</p>
                          </div>
                          {isCurrent && (
                            <Check className="w-3.5 h-3.5 text-[#09090B] dark:text-[#FAFAFA] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="my-1 border-t border-[#E4E4E7] dark:border-[#27272A]" />
                  <button
                    type="button"
                    onClick={() => {
                      setWsMenuOpen(false);
                      setCreateWsOpen(true);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Create workspace
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Nav Groups */}
          <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
            {navGroups.map((group) => (
              <div key={group.label}>
                <p
                  className={`px-2.5 text-[11px] font-medium text-[#71717A] mb-1 ${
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
                          onClick={() => navigate(item.id)}
                          title={sidebarCollapsed ? item.label : undefined}
                          aria-label={item.label}
                          aria-current={active ? 'page' : undefined}
                          className={`w-full flex items-center ${
                            sidebarCollapsed ? 'lg:justify-center lg:px-0 px-2.5' : 'px-2.5'
                          } py-1.5 gap-2.5 text-xs font-medium rounded-md transition-colors duration-150 whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-[#E4E4E7]/80 dark:bg-[#18181B] text-[#09090B] dark:text-[#FAFAFA]'
                              : 'text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#E4E4E7]/50 dark:hover:bg-[#18181B]/60'
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              active
                                ? 'text-[#09090B] dark:text-[#FAFAFA]'
                                : 'text-[#71717A] dark:text-[#71717A]'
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
                              className={`text-[11px] font-mono tabular-nums ${
                                item.id === 'dlq'
                                  ? 'text-[#DC2626] dark:text-[#F87171]'
                                  : 'text-[#71717A] dark:text-[#A1A1AA]'
                              } ${sidebarCollapsed ? 'lg:hidden' : ''}`}
                            >
                              {item.count}
                            </span>
                          )}
                        </button>

                        {sidebarCollapsed && (
                          <div
                            role="tooltip"
                            className="hidden lg:block pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 absolute left-full top-1/2 -translate-y-1/2 ml-2.5 z-50 px-2 py-1 rounded-md border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] whitespace-nowrap shadow-sm"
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
        </aside>

        {/* Main Viewport */}
        <div className="flex-1 flex flex-col min-w-0">
          <header className="sticky top-0 z-20 h-14 border-b border-[#E4E4E7] dark:border-[#27272A] bg-[#FAFAFA]/90 dark:bg-[#09090B]/90 backdrop-blur-xs px-4 sm:px-6 flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-1.5 rounded-md text-[#52525B] dark:text-[#A1A1AA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] cursor-pointer"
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
                  onClick={() => navigate('dashboard')}
                  className="hidden sm:inline hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors truncate cursor-pointer"
                >
                  {activeWorkspace.name}
                </button>
                <ChevronRight className="w-3.5 h-3.5 hidden sm:inline shrink-0 text-[#A1A1AA] dark:text-[#52525B]" />
                {crumb.parent ? (
                  <button
                    type="button"
                    onClick={() => navigate(crumb.parent!)}
                    className="hover:text-[#09090B] dark:hover:text-[#FAFAFA] transition-colors truncate cursor-pointer"
                  >
                    {crumb.page}
                  </button>
                ) : (
                  <span className="font-medium text-[#09090B] dark:text-[#FAFAFA] truncate">
                    {crumb.page}
                  </span>
                )}
                {crumb.subpage && (
                  <>
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[#A1A1AA] dark:text-[#52525B]" />
                    <span className="font-medium text-[#09090B] dark:text-[#FAFAFA] truncate">
                      {crumb.subpage}
                    </span>
                  </>
                )}
              </nav>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {/* Notification Bell */}
              <div className="relative" ref={notifMenuRef}>
                <button
                  type="button"
                  onClick={() => setNotifPopoverOpen((o) => !o)}
                  aria-label="Notifications"
                  aria-expanded={notifPopoverOpen}
                  className="relative inline-flex items-center gap-1 h-8 px-2 rounded-md text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] transition-colors cursor-pointer"
                  title="Alerts"
                >
                  <Bell className="w-4 h-4" />
                  {unreadNotificationsCount > 0 && (
                    <span className="font-mono text-[11px] font-medium tabular-nums text-[#09090B] dark:text-[#FAFAFA]">
                      {unreadNotificationsCount}
                    </span>
                  )}
                </button>

                {notifPopoverOpen && (
                  <div className="absolute right-0 mt-1.5 w-80 sm:w-96 rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] shadow-lg z-40 overflow-hidden">
                    <div className="px-4 py-2.5 border-b border-[#E4E4E7] dark:border-[#27272A] flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA]">
                        Alerts {unreadNotificationsCount > 0 ? `(${unreadNotificationsCount})` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => navigate('notifications')}
                        className="text-xs text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:underline cursor-pointer"
                      >
                        View all
                      </button>
                    </div>
                    {recentNotifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#71717A]">
                        No notifications yet.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#E4E4E7] dark:divide-[#27272A] max-h-72 overflow-y-auto">
                        {recentNotifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => navigate('notifications')}
                            className="w-full text-left px-4 py-2.5 hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] transition-colors cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-xs truncate ${
                                  !n.readAt
                                    ? 'font-semibold text-[#09090B] dark:text-[#FAFAFA]'
                                    : 'font-medium text-[#52525B] dark:text-[#A1A1AA]'
                                }`}
                              >
                                {n.title}
                              </span>
                              <span className="text-[11px] text-[#71717A] shrink-0 tabular-nums">
                                {formatRelativeTime(n.createdAt)}
                              </span>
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
                className="inline-flex items-center justify-center w-8 h-8 rounded-md text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] transition-colors cursor-pointer"
                aria-label="Toggle theme"
                title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              {/* Account Dropdown */}
              <div className="relative ml-1" ref={userMenuRef}>
                <button
                  type="button"
                  onClick={() => setUserMenuOpen((o) => !o)}
                  aria-expanded={userMenuOpen}
                  aria-haspopup="menu"
                  className="inline-flex items-center gap-2 h-8 px-2 rounded-md text-xs font-medium text-[#09090B] dark:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span className="w-5 h-5 rounded bg-[#E4E4E7] dark:bg-[#27272A] text-[#09090B] dark:text-[#FAFAFA] flex items-center justify-center text-[10px] font-mono font-semibold">
                    {getInitials(user.name)}
                  </span>
                  <span className="hidden sm:inline max-w-[120px] truncate">{user.name}</span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#71717A]" />
                </button>

                {userMenuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 mt-1.5 w-56 rounded-xl border border-[#E4E4E7] dark:border-[#27272A] bg-white dark:bg-[#111114] shadow-lg py-1.5 z-40"
                  >
                    <div className="px-3.5 py-2 border-b border-[#E4E4E7] dark:border-[#27272A]">
                      <p className="text-xs font-semibold text-[#09090B] dark:text-[#FAFAFA] truncate">
                        {user.name}
                      </p>
                      <p className="text-[11px] text-[#71717A] truncate">{user.email}</p>
                    </div>
                    <p className="px-3.5 pt-2 pb-1 text-[10px] font-medium text-[#71717A]">
                      Account
                    </p>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => navigate('profile')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-1.5 text-xs text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] cursor-pointer"
                    >
                      <UserIcon className="w-3.5 h-3.5" />
                      Profile
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => navigate('security')}
                      className="w-full flex items-center gap-2.5 px-3.5 py-1.5 text-xs text-[#52525B] dark:text-[#A1A1AA] hover:text-[#09090B] dark:hover:text-[#FAFAFA] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] cursor-pointer"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      Security &amp; Sessions
                    </button>
                    <div className="my-1 border-t border-[#E4E4E7] dark:border-[#27272A]" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void handleSignOut()}
                      className="w-full flex items-center gap-2.5 px-3.5 py-1.5 text-xs text-[#DC2626] dark:text-[#F87171] hover:bg-[#F4F4F5] dark:hover:bg-[#18181B] cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign Out
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          <main className="flex-1 p-5 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
            {route === 'dashboard' && (
              <DashboardOverviewView
                workspace={activeWorkspace}
                userName={user.name}
                onNavigate={handleNavigate}
                onSelectEvent={(id) => navigate('event-detail', { eventId: id })}
                onSelectDelivery={(id) => navigate('delivery-detail', { deliveryId: id })}
                onSelectEndpoint={(id) => navigate('endpoint-detail', { endpointId: id })}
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
                  navigate('dashboard', {}, true);
                }}
                onWorkspaceCreated={(ws) => {
                  setWorkspaces((prev) => [...prev, ws]);
                  switchWorkspace(ws.id);
                  navigate('dashboard');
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
                onNotify={notify}
              />
            )}
            {route === 'endpoints' && (
              <EndpointsListView
                workspace={activeWorkspace}
                onNavigate={handleNavigate}
                onSelectEndpoint={(id, subView) =>
                  navigate(subView || 'endpoint-detail', { endpointId: id })
                }
                onNotify={notify}
              />
            )}
            {route === 'endpoint-create' && (
              <CreateEndpointView
                onBack={() => navigate('endpoints')}
                onCreated={(id) => navigate('endpoint-detail', { endpointId: id })}
                onOpenTestReceiver={() => navigate('test-receiver')}
                onNotify={notify}
              />
            )}
            {(route === 'endpoint-detail' || route === 'endpoint-history') && selectedEndpointId && (
              <EndpointDetailAndHistoryView
                endpointId={selectedEndpointId}
                mode={route}
                workspace={activeWorkspace}
                onBack={() => navigate('endpoints')}
                onSwitchMode={(m) => navigate(m, { endpointId: selectedEndpointId }, true)}
                onSelectDelivery={(delId) => navigate('delivery-detail', { deliveryId: delId })}
                onNotify={notify}
              />
            )}
            {route === 'events' && (
              <EventsExplorerView
                workspace={activeWorkspace}
                onSelectEvent={(id) => navigate('event-detail', { eventId: id })}
                onSelectDelivery={(delId) => navigate('delivery-detail', { deliveryId: delId })}
                onNotify={notify}
              />
            )}
            {route === 'event-detail' && selectedEventId && (
              <EventDetailView
                eventId={selectedEventId}
                onBack={() => navigate('events')}
                onSelectDelivery={(delId) => navigate('delivery-detail', { deliveryId: delId })}
              />
            )}
            {route === 'deliveries' && (
              <DeliveriesListView
                workspace={activeWorkspace}
                onSelectDelivery={(id, subView) =>
                  navigate(subView || 'delivery-detail', { deliveryId: id })
                }
                onNotify={notify}
              />
            )}
            {(route === 'delivery-detail' || route === 'delivery-attempts') && selectedDeliveryId && (
              <DeliveryDetailAndAttemptsView
                deliveryId={selectedDeliveryId}
                mode={route}
                onBack={() => navigate('deliveries')}
                onSwitchMode={(m) => navigate(m, { deliveryId: selectedDeliveryId }, true)}
                onNotify={notify}
              />
            )}
            {route === 'dlq' && (
              <DeadLetterQueueView
                workspace={activeWorkspace}
                onSelectDelivery={(id) => navigate('delivery-detail', { deliveryId: id })}
                onNotify={notify}
              />
            )}
            {route === 'analytics' && (
              <AnalyticsView
                workspace={activeWorkspace}
                onSelectEndpoint={(id) => navigate('endpoint-detail', { endpointId: id })}
              />
            )}
            {route === 'notifications' && (
              <NotificationsCenterView
                workspace={activeWorkspace}
                onSelectDelivery={(id) => navigate('delivery-detail', { deliveryId: id })}
                onSelectEndpoint={(id) => navigate('endpoint-detail', { endpointId: id })}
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
                  navigate(targetRoute);
                }}
                onUserUpdated={setUser}
                onAccountDeleted={() => {
                  setAuthTokens(null, null);
                  setActiveWorkspaceId(null);
                  setUser(null);
                  userRef.current = null;
                  setWorkspaces([]);
                  setLocalWorkspaceId(null);
                  setDlqCount(0);
                  setSelectedEndpointId(null);
                  setSelectedEventId(null);
                  setSelectedDeliveryId(null);
                  navigate('login', {}, true);
                }}
                onNotify={notify}
              />
            )}
            {route === 'security' && (
              <SecuritySessionsView
                hasPassword={user.hasPassword !== false}
                onNavigate={handleNavigate}
                onLoggedOutAll={() => {
                  setAuthTokens(null, null);
                  setUser(null);
                  userRef.current = null;
                  navigate('login', {}, true);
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

        <Modal
          open={createWsOpen}
          title="Create workspace"
          description="Isolate endpoints, API keys, events, and team members in a separate environment."
          maxWidthClass="max-w-md"
          onClose={() => {
            if (!creatingWs) setCreateWsOpen(false);
          }}
        >
          <form onSubmit={handleCreateWorkspaceModal} className="space-y-4">
            <div>
              <FieldLabel htmlFor="modal-ws-name">Workspace name</FieldLabel>
              <input
                id="modal-ws-name"
                type="text"
                required
                autoFocus
                value={newWsName}
                onChange={(e) => setNewWsName(e.target.value)}
                placeholder="Production"
                className={inputBaseClass}
              />
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCreateWsOpen(false)}
                disabled={creatingWs}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={creatingWs || !newWsName.trim()}>
                {creatingWs ? 'Creating...' : 'Create workspace'}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    );
  };

  return (
    <>
      <Suspense fallback={<ViewFallback />}>{renderContent()}</Suspense>
      <ToastStack
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </>
  );
}
