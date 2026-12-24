import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { api } from '../services/api';
import { Project, Task } from '../types';
import { useAuth } from './AuthContext';

interface CreateProjectInput {
  title: string;
  description: string;
  deadline: string;
  phases: string[];
  currentPhase?: string;
  members: Array<{ name: string; email: string; role: string }>;
}

interface ProjectContextType {
  projects: Project[];
  isLoading: boolean;
  error: string | null;
  loadProjects: () => Promise<void>;
  createProject: (input: CreateProjectInput) => Promise<Project>;
  updateProject: (
    id: string,
    updates: Partial<Pick<Project, 'title' | 'description' | 'phases' | 'currentPhase' | 'deadline' | 'status'>>
  ) => Promise<Project>;
  deleteProject: (id: string) => Promise<void>;
  addMember: (projectId: string, member: { name: string; email: string; role: string }) => Promise<Project>;
  removeMember: (projectId: string, memberId: string) => Promise<Project>;
  addTask: (projectId: string, task: Omit<Task, 'id'>) => Promise<Project>;
  updateTask: (projectId: string, taskId: string, updates: Partial<Task>) => Promise<Project>;
  deleteTask: (projectId: string, taskId: string) => Promise<Project>;
}

const ProjectContext = createContext<ProjectContextType | undefined>(undefined);

export const useProject = () => {
  const context = useContext(ProjectContext);
  if (context === undefined) {
    throw new Error('useProject must be used within a ProjectProvider');
  }
  return context;
};

export const ProjectProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { user } = useAuth();

  const replaceProject = (updated: Project) => {
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  };

  const loadProjects = useCallback(async () => {
    if (!user) {
      setProjects([]);
      setError(null);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const { projects: list } = await api.listProjects();
      setProjects(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load projects');
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  const createProject = async (input: CreateProjectInput): Promise<Project> => {
    const { project } = await api.createProject(input);
    setProjects((prev) => [project, ...prev]);
    return project;
  };

  const updateProject = async (
    id: string,
    updates: Partial<Pick<Project, 'title' | 'description' | 'phases' | 'currentPhase' | 'deadline' | 'status'>>
  ): Promise<Project> => {
    const { project } = await api.updateProject(id, updates);
    replaceProject(project);
    return project;
  };

  const deleteProject = async (id: string): Promise<void> => {
    await api.deleteProject(id);
    setProjects((prev) => prev.filter((p) => p.id !== id));
  };

  const addMember = async (
    projectId: string,
    member: { name: string; email: string; role: string }
  ): Promise<Project> => {
    const { project } = await api.addMember(projectId, member);
    replaceProject(project);
    return project;
  };

  const removeMember = async (projectId: string, memberId: string): Promise<Project> => {
    const { project } = await api.removeMember(projectId, memberId);
    replaceProject(project);
    return project;
  };

  const addTask = async (projectId: string, task: Omit<Task, 'id'>): Promise<Project> => {
    const { project } = await api.addTask(projectId, task);
    replaceProject(project);
    return project;
  };

  const updateTask = async (projectId: string, taskId: string, updates: Partial<Task>): Promise<Project> => {
    const { project } = await api.updateTask(projectId, taskId, updates);
    replaceProject(project);
    return project;
  };

  const deleteTask = async (projectId: string, taskId: string): Promise<Project> => {
    const { project } = await api.deleteTask(projectId, taskId);
    replaceProject(project);
    return project;
  };

  return (
    <ProjectContext.Provider
      value={{
        projects,
        isLoading,
        error,
        loadProjects,
        createProject,
        updateProject,
        deleteProject,
        addMember,
        removeMember,
        addTask,
        updateTask,
        deleteTask,
      }}
    >
      {children}
    </ProjectContext.Provider>
  );
};
