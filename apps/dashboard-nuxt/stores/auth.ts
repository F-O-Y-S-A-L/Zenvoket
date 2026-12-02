import { defineStore } from 'pinia';

export interface WorkspaceSummary {
  id: string;
  name: string;
  slug: string;
  role: string;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  emailVerified?: boolean;
}

export const useAuthStore = defineStore('auth', {
  state: () => ({
    accessToken: null as string | null,
    activeWorkspaceId: null as string | null,
    user: null as AuthUser | null,
    workspaces: [] as WorkspaceSummary[],
    hydrated: false,
  }),
  actions: {
    setSession(token: string, user: AuthUser) {
      this.accessToken = token;
      this.user = user;
      this.hydrated = true;
    },
    setWorkspaces(list: WorkspaceSummary[]) {
      this.workspaces = list;
      if (list.length === 0) {
        this.activeWorkspaceId = null;
        return;
      }
      if (!this.activeWorkspaceId || !list.some((ws) => ws.id === this.activeWorkspaceId)) {
        this.activeWorkspaceId = list[0].id;
      }
    },
    setActiveWorkspace(workspaceId: string) {
      if (this.workspaces.some((ws) => ws.id === workspaceId)) {
        this.activeWorkspaceId = workspaceId;
      }
    },
    clearSession() {
      this.accessToken = null;
      this.user = null;
      this.workspaces = [];
      this.activeWorkspaceId = null;
      this.hydrated = true;
    },
  },
});
