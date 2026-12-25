export interface User {
  id: string;
  email: string;
  name: string;
  role: 'student' | 'professor';
  avatar: string;
}

export interface Task {
  id: string;
  projectId?: string;
  title: string;
  description: string;
  assignedTo: string;
  status: 'todo' | 'in-progress' | 'completed';
  tags: string[];
  deadline: string;
  hoursLogged: number;
  priority: 'low' | 'medium' | 'high';
  createdAt?: string;
}

export interface ProjectMember {
  id: string;
  userId?: string | null;
  name: string;
  email: string;
  role: string;
  avatar: string;
  contributionPercentage: number;
  tasksCompleted: number;
  hoursLogged: number;
}

export type ProjectRole = 'professor' | 'owner' | 'member';

export interface ProjectPermissions {
  canViewProject: boolean;
  canUpdateProject: boolean;
  canDeleteProject: boolean;
  canManageMembers: boolean;
  canCreateTask: boolean;
  canUpdateTask: boolean;
  canDeleteTask: boolean;
  canSendNudge: boolean;
  canManageCollaboration: boolean;
  canSubmitFeedback: boolean;
  canGenerateReport: boolean;
  canViewAdminOverview: boolean;
}

export interface Project {
  id: string;
  title: string;
  description: string;
  createdBy: string;
  members: ProjectMember[];
  tasks: Task[];
  phases: string[];
  currentPhase: string;
  deadline: string;
  status: 'active' | 'completed' | 'archived';
  createdAt: string;
  updatedAt?: string;
  projectRole?: ProjectRole;
  permissions?: ProjectPermissions;
}

export interface StickyNote {
  id: string;
  projectId: string;
  x: number;
  y: number;
  content: string;
  color: 'yellow' | 'blue' | 'green' | 'pink';
  author: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  projectId: string;
  userId?: string | null;
  userName: string;
  userAvatar: string;
  message: string;
  createdAt: string;
}

export interface ProjectDocument {
  projectId: string;
  title: string;
  content: string;
  updatedBy: string;
  updatedAt: string;
}

export interface AnonymousFeedback {
  id: string;
  projectId: string;
  targetMemberName: string;
  category: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface AINudge {
  id: string;
  projectId: string;
  targetMemberId?: string | null;
  targetMemberName: string;
  nudgeType: 'reminder' | 'motivation' | 'workload_balance';
  message: string;
  status: 'sent' | 'acknowledged';
  createdAt: string;
}

export interface VoiceNote {
  id: string;
  projectId: string;
  userId?: string | null;
  authorName: string;
  title: string;
  transcript: string;
  durationSeconds: number;
  audioData?: string | null;
  createdAt: string;
}

export interface AdminOverview {
  stats: {
    students: number;
    totalProjects: number;
    activeProjects: number;
    overdueTasks: number;
  };
  recentActivity: Array<{
    id: string;
    projectId: string;
    projectTitle: string;
    userName: string;
    action: string;
    details: string;
    createdAt: string;
  }>;
}

export interface ActivityEntry {
  id: string;
  projectId: string;
  userName: string;
  action: string;
  details: string;
  createdAt: string;
}

export interface ProjectInsight {
  healthScore: number;
  balanceStatus: 'balanced' | 'moderate' | 'imbalanced';
  progressPercentage: number;
  overdueTasks: Array<{
    id: string;
    title: string;
    deadline: string;
    assigneeName: string;
  }>;
  alerts: Array<{
    type: 'warning' | 'danger' | 'info';
    title: string;
    message: string;
    targetMemberId?: string;
    targetMemberName?: string;
    recommendedNudgeType?: 'reminder' | 'motivation' | 'workload_balance';
  }>;
  strengths: Array<{
    title: string;
    message: string;
  }>;
  recommendations: string[];
}

export interface ReportSummarySlide {
  title: string;
  subtitle: string;
  bullets: string[];
  accent: string;
}

export interface ReportSnapshot {
  id: string;
  projectId: string;
  mode: 'tavus' | 'interactive';
  videoUrl?: string | null;
  script: string;
  summary: {
    projectTitle: string;
    progressPercentage: number;
    completedTasks: number;
    totalTasks: number;
    totalHours: number;
    healthScore: number;
    slides: ReportSummarySlide[];
  };
  createdAt: string;
}
