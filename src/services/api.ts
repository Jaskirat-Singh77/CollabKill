import {
  ActivityEntry,
  AINudge,
  AnonymousFeedback,
  ChatMessage,
  Project,
  ProjectDocument,
  ProjectInsight,
  ReportSnapshot,
  StickyNote,
  Task,
  User,
  VoiceNote,
} from '../types';

const TOKEN_KEY = 'collabkill_auth_token';

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null) {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`/api${path}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      // ignore non-JSON error
    }
    throw new Error(message);
  }

  return res.json() as Promise<T>;
}

export const api = {
  // Health
  health: () => request<{ ok: boolean; database: string; users: number; projects: number }>('/health'),

  // Auth
  login: (email: string, password: string) =>
    request<{ token: string; user: User }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  signup: (email: string, password: string, name: string, role: 'student' | 'professor') =>
    request<{ token: string; user: User }>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name, role }),
    }),
  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  me: () => request<{ user: User }>('/auth/me'),

  // Projects
  listProjects: () => request<{ projects: Project[] }>('/projects'),
  getProject: (id: string) => request<{ project: Project }>(`/projects/${id}`),
  createProject: (payload: {
    title: string;
    description: string;
    deadline: string;
    phases: string[];
    currentPhase?: string;
    members: Array<{ name: string; email: string; role: string }>;
  }) =>
    request<{ project: Project }>('/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProject: (
    id: string,
    updates: Partial<Pick<Project, 'title' | 'description' | 'phases' | 'currentPhase' | 'deadline' | 'status'>>
  ) =>
    request<{ project: Project }>(`/projects/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }),
  deleteProject: (id: string) => request<{ ok: boolean }>(`/projects/${id}`, { method: 'DELETE' }),

  // Members
  addMember: (projectId: string, payload: { name: string; email: string; role: string }) =>
    request<{ project: Project }>(`/projects/${projectId}/members`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  removeMember: (projectId: string, memberId: string) =>
    request<{ project: Project }>(`/projects/${projectId}/members/${memberId}`, {
      method: 'DELETE',
    }),

  // Tasks
  addTask: (projectId: string, payload: Omit<Task, 'id'>) =>
    request<{ project: Project }>(`/projects/${projectId}/tasks`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateTask: (projectId: string, taskId: string, updates: Partial<Task>) =>
    request<{ project: Project }>(`/projects/${projectId}/tasks/${taskId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }),
  deleteTask: (projectId: string, taskId: string) =>
    request<{ project: Project }>(`/projects/${projectId}/tasks/${taskId}`, {
      method: 'DELETE',
    }),

  // Whiteboard
  listNotes: (projectId: string) => request<{ notes: StickyNote[] }>(`/projects/${projectId}/notes`),
  createNote: (projectId: string, payload: { x: number; y: number; content: string; color: StickyNote['color'] }) =>
    request<{ note: StickyNote }>(`/projects/${projectId}/notes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateNote: (
    projectId: string,
    noteId: string,
    updates: Partial<Pick<StickyNote, 'x' | 'y' | 'content' | 'color'>>
  ) =>
    request<{ note: StickyNote }>(`/projects/${projectId}/notes/${noteId}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }),
  deleteNote: (projectId: string, noteId: string) =>
    request<{ ok: boolean }>(`/projects/${projectId}/notes/${noteId}`, { method: 'DELETE' }),

  // Chat
  listChat: (projectId: string) => request<{ messages: ChatMessage[] }>(`/projects/${projectId}/chat`),
  sendChat: (projectId: string, message: string) =>
    request<{ message: ChatMessage }>(`/projects/${projectId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ message }),
    }),

  // Document
  getDocument: (projectId: string) => request<{ document: ProjectDocument }>(`/projects/${projectId}/document`),
  saveDocument: (projectId: string, payload: { title: string; content: string }) =>
    request<{ document: ProjectDocument }>(`/projects/${projectId}/document`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  // Feedback
  listFeedback: (projectId: string) => request<{ feedback: AnonymousFeedback[] }>(`/projects/${projectId}/feedback`),
  submitFeedback: (
    projectId: string,
    payload: { targetMemberName: string; category: string; rating: number; comment: string }
  ) =>
    request<{ feedback: AnonymousFeedback }>(`/projects/${projectId}/feedback`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // AI Nudges
  listNudges: (projectId: string) => request<{ nudges: AINudge[] }>(`/projects/${projectId}/nudges`),
  createNudge: (
    projectId: string,
    payload: {
      targetMemberId?: string | null;
      targetMemberName: string;
      nudgeType: AINudge['nudgeType'];
      message?: string;
    }
  ) =>
    request<{ nudge: AINudge }>(`/projects/${projectId}/nudges`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateNudgeStatus: (projectId: string, nudgeId: string, status: AINudge['status']) =>
    request<{ ok: boolean }>(`/projects/${projectId}/nudges/${nudgeId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    }),

  // Voice Notes
  listVoiceNotes: (projectId: string) => request<{ voiceNotes: VoiceNote[] }>(`/projects/${projectId}/voice-notes`),
  createVoiceNote: (
    projectId: string,
    payload: { title: string; transcript: string; durationSeconds: number; audioData?: string | null }
  ) =>
    request<{ voiceNote: VoiceNote }>(`/projects/${projectId}/voice-notes`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  deleteVoiceNote: (projectId: string, noteId: string) =>
    request<{ ok: boolean }>(`/projects/${projectId}/voice-notes/${noteId}`, { method: 'DELETE' }),

  // Activity & Insights
  listActivity: (projectId: string) => request<{ activity: ActivityEntry[] }>(`/projects/${projectId}/activity`),
  getInsights: (projectId: string) => request<{ insights: ProjectInsight }>(`/projects/${projectId}/insights`),

  // Report summaries
  listSummaries: (projectId: string) =>
    request<{ summaries: ReportSnapshot[] }>(`/projects/${projectId}/reports/summaries`),
  generateSummary: (projectId: string) =>
    request<{ snapshot: ReportSnapshot }>(`/projects/${projectId}/reports/summary`, {
      method: 'POST',
    }),

  // Data-aware AI Assistant
  askAssistant: (message: string, projectId?: string) =>
    request<{ reply: string; projectTitle: string | null }>('/assistant/chat', {
      method: 'POST',
      body: JSON.stringify({ message, projectId }),
    }),
};
