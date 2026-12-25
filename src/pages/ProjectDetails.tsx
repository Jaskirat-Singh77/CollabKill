import React, { useState, useEffect, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useProject } from '../contexts/ProjectContext';
import { useToast } from '../contexts/ToastContext';
import { api } from '../services/api';
import { ActivityEntry, ProjectInsight, Task } from '../types';
import AIAssistantButton from '../components/AIAssistantButton';
import {
  ArrowLeft,
  Users,
  Calendar,
  Target,
  Plus,
  CheckCircle,
  Clock,
  AlertCircle,
  MessageSquare,
  BarChart3,
  Zap,
  Trash2,
  Edit3,
  X,
  UserPlus,
  Send,
  Archive,
  Check,
  Loader,
} from 'lucide-react';

const ProjectDetails = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { projects, updateProject, deleteProject, addTask, updateTask, deleteTask, addMember, removeMember } =
    useProject();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<'overview' | 'tasks' | 'team' | 'ai-insights'>('overview');
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [insights, setInsights] = useState<ProjectInsight | null>(null);
  const [isLoadingInsights, setIsLoadingInsights] = useState(false);

  // Filters
  const [taskSearch, setTaskSearch] = useState('');
  const [taskAssigneeFilter, setTaskAssigneeFilter] = useState('all');

  // Task Modal
  const [showTaskModal, setShowTaskModal] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [taskForm, setTaskForm] = useState({
    title: '',
    description: '',
    assignedTo: '',
    status: 'todo' as Task['status'],
    priority: 'medium' as Task['priority'],
    deadline: '',
    hoursLogged: 0,
    tagsInput: '',
  });

  // Member Modal
  const [showMemberModal, setShowMemberModal] = useState(false);
  const [memberForm, setMemberForm] = useState({ name: '', email: '', role: 'Developer' });

  const project = projects.find((p) => p.id === id);

  const fetchActivity = useCallback(async () => {
    if (!id) return;
    try {
      const { activity: entries } = await api.listActivity(id);
      setActivity(entries);
    } catch {
      // ignore background error
    }
  }, [id]);

  const fetchInsights = useCallback(async () => {
    if (!id) return;
    setIsLoadingInsights(true);
    try {
      const { insights: computed } = await api.getInsights(id);
      setInsights(computed);
    } catch {
      // ignore
    } finally {
      setIsLoadingInsights(false);
    }
  }, [id]);

  useEffect(() => {
    if (project) {
      fetchActivity();
      fetchInsights();
    }
  }, [project?.id, project?.tasks.length, project?.currentPhase, project?.status, fetchActivity, fetchInsights]);

  if (!project) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50 flex items-center justify-center p-4">
        <div className="text-center bg-white p-8 rounded-2xl shadow-lg">
          <h2 className="text-2xl font-bold text-gray-800 mb-3">Project not found</h2>
          <Link to="/dashboard" className="text-blue-600 font-medium hover:underline">
            Back to Dashboard
          </Link>
        </div>
      </div>
    );
  }

  const completedTasks = project.tasks.filter((t) => t.status === 'completed').length;
  const totalTasks = project.tasks.length;
  const progressPercentage = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
  const daysLeft = Math.ceil((new Date(project.deadline).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  const perms = project.permissions;
  const canEditProject = Boolean(perms?.canUpdateProject);
  const canDeleteProject = Boolean(perms?.canDeleteProject);
  const canManageMembers = Boolean(perms?.canManageMembers);
  const canDeleteTask = Boolean(perms?.canDeleteTask);
  const canSendNudge = Boolean(perms?.canSendNudge);
  const roleLabel =
    project.projectRole === 'professor'
      ? 'Professor'
      : project.projectRole === 'owner'
      ? 'Project Owner'
      : 'Member';

  const openCreateTask = () => {
    const defaultDate = new Date();
    defaultDate.setDate(defaultDate.getDate() + 7);
    setEditingTask(null);
    setTaskForm({
      title: '',
      description: '',
      assignedTo: project.members[0]?.id || '',
      status: 'todo',
      priority: 'medium',
      deadline: defaultDate.toISOString().split('T')[0],
      hoursLogged: 0,
      tagsInput: '',
    });
    setShowTaskModal(true);
  };

  const openEditTask = (task: Task) => {
    setEditingTask(task);
    setTaskForm({
      title: task.title,
      description: task.description,
      assignedTo: task.assignedTo,
      status: task.status,
      priority: task.priority,
      deadline: new Date(task.deadline).toISOString().split('T')[0],
      hoursLogged: task.hoursLogged,
      tagsInput: task.tags.join(', '),
    });
    setShowTaskModal(true);
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskForm.title.trim()) return;
    const tags = taskForm.tagsInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    try {
      if (editingTask) {
        await updateTask(project.id, editingTask.id, {
          title: taskForm.title.trim(),
          description: taskForm.description.trim(),
          assignedTo: taskForm.assignedTo,
          status: taskForm.status,
          priority: taskForm.priority,
          deadline: taskForm.deadline,
          hoursLogged: Number(taskForm.hoursLogged) || 0,
          tags,
        });
        showToast('Task updated & contributions recalculated', 'success');
      } else {
        await addTask(project.id, {
          title: taskForm.title.trim(),
          description: taskForm.description.trim(),
          assignedTo: taskForm.assignedTo,
          status: taskForm.status,
          priority: taskForm.priority,
          deadline: taskForm.deadline,
          hoursLogged: Number(taskForm.hoursLogged) || 0,
          tags,
        });
        showToast('Task created', 'success');
      }
      setShowTaskModal(false);
      fetchActivity();
      fetchInsights();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save task', 'error');
    }
  };

  const handleTaskStatusChange = async (taskId: string, newStatus: Task['status']) => {
    try {
      await updateTask(project.id, taskId, { status: newStatus });
      showToast(`Task moved to ${newStatus.replace('-', ' ')}`, 'success');
      fetchActivity();
      fetchInsights();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update status', 'error');
    }
  };

  const handleDeleteTask = async (taskId: string) => {
    try {
      await deleteTask(project.id, taskId);
      showToast('Task deleted', 'info');
      fetchActivity();
      fetchInsights();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete task', 'error');
    }
  };

  const handlePhaseChange = async (phase: string) => {
    if (phase === project.currentPhase) return;
    try {
      await updateProject(project.id, { currentPhase: phase });
      showToast(`Moved project to ${phase} phase`, 'success');
      fetchActivity();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update phase', 'error');
    }
  };

  const handleStatusToggle = async (nextStatus: 'active' | 'completed' | 'archived') => {
    try {
      await updateProject(project.id, { status: nextStatus });
      showToast(`Project marked as ${nextStatus}`, 'success');
      fetchActivity();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update status', 'error');
    }
  };

  const handleDeleteProject = async () => {
    if (!window.confirm(`Permanently delete "${project.title}" and all its data?`)) return;
    try {
      await deleteProject(project.id);
      showToast('Project deleted', 'info');
      navigate('/dashboard');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete project', 'error');
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await addMember(project.id, memberForm);
      showToast(`${memberForm.name} added to team`, 'success');
      setMemberForm({ name: '', email: '', role: 'Developer' });
      setShowMemberModal(false);
      fetchActivity();
      fetchInsights();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add member', 'error');
    }
  };

  const handleRemoveMember = async (memberId: string, name: string) => {
    if (!window.confirm(`Remove ${name} from this project?`)) return;
    try {
      await removeMember(project.id, memberId);
      showToast(`${name} removed`, 'info');
      fetchActivity();
      fetchInsights();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to remove member', 'error');
    }
  };

  const handleSendNudge = async (
    targetMemberName: string,
    targetMemberId?: string,
    nudgeType: 'reminder' | 'motivation' | 'workload_balance' = 'reminder'
  ) => {
    try {
      await api.createNudge(project.id, {
        targetMemberId: targetMemberId || null,
        targetMemberName,
        nudgeType,
      });
      showToast(`AI nudge sent to ${targetMemberName} (saved in Collaborate → Nudges)`, 'success');
      fetchActivity();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send nudge', 'error');
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'high':
        return 'bg-red-100 text-red-700';
      case 'medium':
        return 'bg-amber-100 text-amber-700';
      default:
        return 'bg-slate-100 text-slate-600';
    }
  };

  const filteredTasks = project.tasks.filter((t) => {
    const q = taskSearch.trim().toLowerCase();
    const matchesSearch = !q || t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q);
    const matchesAssignee = taskAssigneeFilter === 'all' || t.assignedTo === taskAssigneeFilter;
    return matchesSearch && matchesAssignee;
  });

  const renderTaskCard = (task: Task) => {
    const assignee = project.members.find((m) => m.id === task.assignedTo);
    const isOverdue = task.status !== 'completed' && new Date(task.deadline) < new Date();
    const cardStyle =
      task.status === 'completed'
        ? 'border-emerald-200 bg-emerald-50/70'
        : task.status === 'in-progress'
        ? 'border-blue-200 bg-blue-50/60'
        : 'border-slate-200 bg-white';

    return (
      <div key={task.id} className={`p-4 border rounded-xl transition-all hover:shadow-md ${cardStyle}`}>
        <div className="flex items-start justify-between gap-2 mb-1.5">
          <h5 className="font-semibold text-sm text-gray-800 leading-snug">{task.title}</h5>
          <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${getPriorityColor(task.priority)}`}>
            {task.priority}
          </span>
        </div>

        {task.description && <p className="text-xs text-gray-600 mb-3 line-clamp-2">{task.description}</p>}

        {task.tags.length > 0 && (
          <div className="flex flex-wrap gap-1 mb-3">
            {task.tags.map((tag) => (
              <span key={tag} className="text-[10px] font-medium px-2 py-0.5 bg-white/80 border border-slate-200 rounded-md text-slate-600">
                {tag}
              </span>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between text-xs text-gray-500 mb-3">
          <div className="flex items-center gap-1.5 min-w-0">
            {assignee ? (
              <>
                <img src={assignee.avatar} alt={assignee.name} className="h-5 w-5 rounded-full" />
                <span className="truncate font-medium text-gray-700">{assignee.name.split(' ')[0]}</span>
              </>
            ) : (
              <span className="italic">Unassigned</span>
            )}
          </div>
          <span className={`shrink-0 ${isOverdue ? 'text-red-600 font-semibold' : ''}`}>
            {task.hoursLogged}h • {isOverdue ? 'Overdue' : new Date(task.deadline).toLocaleDateString()}
          </span>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-black/5">
          <div className="flex items-center gap-1">
            <button
              onClick={() => openEditTask(task)}
              title="Edit / Log Hours"
              className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-white rounded-md transition-colors"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
            {canDeleteTask && (
              <button
                onClick={() => handleDeleteTask(task.id)}
                title="Delete task"
                className="p-1.5 text-slate-500 hover:text-red-600 hover:bg-white rounded-md transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {task.status === 'todo' && (
            <button
              onClick={() => handleTaskStatusChange(task.id, 'in-progress')}
              className="text-blue-600 hover:text-blue-800 text-xs font-semibold"
            >
              Start →
            </button>
          )}
          {task.status === 'in-progress' && (
            <button
              onClick={() => handleTaskStatusChange(task.id, 'completed')}
              className="text-emerald-600 hover:text-emerald-800 text-xs font-semibold"
            >
              Complete ✓
            </button>
          )}
          {task.status === 'completed' && (
            <button
              onClick={() => handleTaskStatusChange(task.id, 'in-progress')}
              className="text-slate-500 hover:text-slate-700 text-xs font-medium"
            >
              Reopen
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50">
      {/* Header */}
      <header className="bg-white/80 backdrop-blur-sm shadow-sm sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <Link to="/dashboard" className="text-gray-600 hover:text-gray-900 p-1.5 rounded-lg hover:bg-gray-100">
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-xl sm:text-2xl font-bold text-gray-800">{project.title}</h1>
                <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-semibold capitalize">
                  {project.status}
                </span>
                <span className="text-xs px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 font-semibold">
                  {roleLabel}
                </span>
              </div>
              <p className="text-xs text-gray-500">{project.currentPhase} Phase</p>
            </div>
          </div>

          <div className="flex items-center flex-wrap gap-2">
            <Link
              to={`/collaborate/${project.id}`}
              className="bg-gradient-to-r from-purple-600 to-pink-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:from-purple-700 hover:to-pink-700 transition-all flex items-center gap-1.5 shadow"
            >
              <MessageSquare className="h-4 w-4" />
              Collaborate
            </Link>
            <Link
              to={`/reports/${project.id}`}
              className="bg-gradient-to-r from-blue-600 to-emerald-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:from-blue-700 hover:to-emerald-700 transition-all flex items-center gap-1.5 shadow"
            >
              <BarChart3 className="h-4 w-4" />
              Reports
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Metrics Bar */}
        <div className="bg-white rounded-2xl shadow-md p-6 mb-6 border border-slate-100 grid grid-cols-2 md:grid-cols-4 gap-6">
          <div className="text-center">
            <div className="bg-blue-50 p-2.5 rounded-xl w-fit mx-auto mb-2">
              <Target className="h-6 w-6 text-blue-600" />
            </div>
            <p className="text-xs text-gray-500 font-medium">Progress</p>
            <p className="text-2xl font-bold text-blue-600">{progressPercentage}%</p>
          </div>
          <div className="text-center">
            <div className="bg-purple-50 p-2.5 rounded-xl w-fit mx-auto mb-2">
              <Users className="h-6 w-6 text-purple-600" />
            </div>
            <p className="text-xs text-gray-500 font-medium">Team Size</p>
            <p className="text-2xl font-bold text-purple-600">{project.members.length}</p>
          </div>
          <div className="text-center">
            <div className="bg-orange-50 p-2.5 rounded-xl w-fit mx-auto mb-2">
              <Calendar className="h-6 w-6 text-orange-600" />
            </div>
            <p className="text-xs text-gray-500 font-medium">Timeline</p>
            <p className={`text-2xl font-bold ${daysLeft < 0 ? 'text-red-600' : 'text-orange-600'}`}>
              {daysLeft < 0 ? `${Math.abs(daysLeft)}d past` : `${daysLeft}d left`}
            </p>
          </div>
          <div className="text-center">
            <div className="bg-emerald-50 p-2.5 rounded-xl w-fit mx-auto mb-2">
              <CheckCircle className="h-6 w-6 text-emerald-600" />
            </div>
            <p className="text-xs text-gray-500 font-medium">Health Score</p>
            <p className="text-2xl font-bold text-emerald-600">{insights ? `${insights.healthScore}/100` : '—'}</p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1.5 mb-6 bg-white p-1.5 rounded-xl border border-slate-200 shadow-sm w-fit">
          {(
            [
              { id: 'overview', label: 'Overview', icon: <Target className="h-4 w-4" /> },
              { id: 'tasks', label: `Tasks (${project.tasks.length})`, icon: <CheckCircle className="h-4 w-4" /> },
              { id: 'team', label: `Team (${project.members.length})`, icon: <Users className="h-4 w-4" /> },
              { id: 'ai-insights', label: 'AI Insights', icon: <Zap className="h-4 w-4" /> },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                activeTab === tab.id
                  ? 'bg-gradient-to-r from-blue-600 to-emerald-600 text-white shadow'
                  : 'text-gray-600 hover:bg-slate-100'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab Content */}
        <motion.div key={activeTab} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white rounded-2xl shadow-md p-6 border border-slate-100 space-y-6">
                <div>
                  <h3 className="text-lg font-bold text-gray-800 mb-2">Project Description</h3>
                  <p className="text-sm text-gray-600 leading-relaxed">
                    {project.description || 'No description added yet.'}
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h4 className="text-base font-bold text-gray-800">Project Phases</h4>
                    <span className="text-xs text-gray-500">
                      {canEditProject ? 'Click any phase to switch active milestone' : 'Managed by project owner or professor'}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {project.phases.map((phase, idx) => {
                      const activeIdx = project.phases.indexOf(project.currentPhase);
                      const isCurrent = phase === project.currentPhase;
                      const isDone = idx < activeIdx;
                      return (
                        <button
                          key={phase}
                          disabled={!canEditProject}
                          onClick={() => canEditProject && handlePhaseChange(phase)}
                          className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-center justify-between ${
                            isCurrent
                              ? 'bg-blue-50 border-blue-300 text-blue-800 shadow-sm'
                              : isDone
                              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                          } ${canEditProject ? 'hover:bg-slate-100 cursor-pointer' : 'cursor-default'}`}
                        >
                          <div className="flex items-center gap-3">
                            <span
                              className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center ${
                                isCurrent
                                  ? 'bg-blue-600 text-white'
                                  : isDone
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-200 text-slate-600'
                              }`}
                            >
                              {isDone ? <Check className="h-3.5 w-3.5" /> : idx + 1}
                            </span>
                            <span className="font-medium text-sm">{phase}</span>
                          </div>
                          {isCurrent && (
                            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-blue-600 text-white">
                              Current
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Project Lifecycle Controls (RBAC: owner or professor only) */}
                {(canEditProject || canDeleteProject) && (
                  <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap gap-2">
                      {canEditProject && project.status !== 'completed' && (
                        <button
                          onClick={() => handleStatusToggle('completed')}
                          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5"
                        >
                          <CheckCircle className="h-3.5 w-3.5" /> Mark Completed
                        </button>
                      )}
                      {canEditProject && project.status !== 'active' && (
                        <button
                          onClick={() => handleStatusToggle('active')}
                          className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold"
                        >
                          Reopen as Active
                        </button>
                      )}
                      {canEditProject && project.status !== 'archived' && (
                        <button
                          onClick={() => handleStatusToggle('archived')}
                          className="px-3.5 py-2 border border-slate-300 text-slate-700 hover:bg-slate-50 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                        >
                          <Archive className="h-3.5 w-3.5" /> Archive
                        </button>
                      )}
                    </div>
                    {canDeleteProject && (
                      <button
                        onClick={handleDeleteProject}
                        className="px-3.5 py-2 text-red-600 hover:bg-red-50 rounded-lg text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete Project
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Activity Feed */}
              <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100">
                <h3 className="text-lg font-bold text-gray-800 mb-4">Recent Activity</h3>
                {activity.length === 0 ? (
                  <p className="text-sm text-gray-500">No activity recorded yet.</p>
                ) : (
                  <div className="space-y-4">
                    {activity.slice(0, 8).map((item) => (
                      <div key={item.id} className="flex items-start gap-3">
                        <div className="p-1.5 rounded-full bg-blue-50 text-blue-600 shrink-0 mt-0.5">
                          <Clock className="h-3.5 w-3.5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm text-gray-800">
                            <span className="font-semibold">{item.userName}</span> {item.action.toLowerCase()}
                          </p>
                          {item.details && <p className="text-xs text-gray-500 truncate">{item.details}</p>}
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            {new Date(item.createdAt).toLocaleString()}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'tasks' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={taskSearch}
                    onChange={(e) => setTaskSearch(e.target.value)}
                    placeholder="Filter tasks..."
                    className="px-3.5 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
                  />
                  <select
                    value={taskAssigneeFilter}
                    onChange={(e) => setTaskAssigneeFilter(e.target.value)}
                    className="px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="all">All Members</option>
                    {project.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  onClick={openCreateTask}
                  className="bg-gradient-to-r from-blue-600 to-emerald-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:from-blue-700 hover:to-emerald-700 transition-all flex items-center gap-1.5 shadow w-fit"
                >
                  <Plus className="h-4 w-4" /> Add Task
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {(['todo', 'in-progress', 'completed'] as const).map((col) => {
                  const colTasks = filteredTasks.filter((t) => t.status === col);
                  const dot = col === 'completed' ? 'bg-emerald-500' : col === 'in-progress' ? 'bg-blue-500' : 'bg-slate-400';
                  const title = col === 'completed' ? 'Completed' : col === 'in-progress' ? 'In Progress' : 'To Do';
                  return (
                    <div key={col} className="bg-white rounded-2xl shadow-md p-5 border border-slate-100">
                      <h4 className="text-sm font-bold text-gray-800 mb-4 flex items-center gap-2 uppercase tracking-wide">
                        <span className={`w-2.5 h-2.5 rounded-full ${dot}`} />
                        {title} ({colTasks.length})
                      </h4>
                      <div className="space-y-3">
                        {colTasks.length === 0 ? (
                          <p className="text-xs text-slate-400 text-center py-6 border border-dashed border-slate-200 rounded-xl">
                            No tasks here
                          </p>
                        ) : (
                          colTasks.map(renderTaskCard)
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'team' && (
            <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h3 className="text-lg font-bold text-gray-800">Team Members & Fair Contribution</h3>
                  <p className="text-xs text-gray-500">
                    Automatically computed from hours logged and tasks completed in PostgreSQL
                  </p>
                </div>
                {canManageMembers && (
                  <button
                    onClick={() => setShowMemberModal(true)}
                    className="bg-gradient-to-r from-blue-600 to-emerald-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:from-blue-700 hover:to-emerald-700 flex items-center gap-1.5"
                  >
                    <UserPlus className="h-4 w-4" /> Add Member
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                {project.members.map((member) => {
                  const ideal = project.members.length > 0 ? 100 / project.members.length : 100;
                  const badge =
                    member.contributionPercentage < ideal * 0.6
                      ? { label: 'Needs Support', cls: 'bg-red-100 text-red-700' }
                      : member.contributionPercentage > ideal * 1.4
                      ? { label: 'High Load', cls: 'bg-amber-100 text-amber-700' }
                      : { label: 'Balanced', cls: 'bg-emerald-100 text-emerald-700' };

                  return (
                    <div key={member.id} className="border border-slate-200 rounded-xl p-5 hover:shadow-md transition-shadow">
                      <div className="flex items-start justify-between mb-4">
                        <div className="flex items-center gap-3">
                          <img src={member.avatar} alt={member.name} className="h-11 w-11 rounded-full bg-slate-100" />
                          <div>
                            <h4 className="font-semibold text-gray-800 text-sm">{member.name}</h4>
                            <p className="text-xs text-gray-500">{member.role}</p>
                          </div>
                        </div>
                        {canManageMembers && (
                          <button
                            onClick={() => handleRemoveMember(member.id, member.name)}
                            title="Remove member"
                            className="text-slate-400 hover:text-red-500 p-1"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>

                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-gray-500">Contribution Share</span>
                          <span className={`px-2 py-0.5 rounded-full font-semibold ${badge.cls}`}>{badge.label}</span>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-2">
                          <div
                            className="bg-gradient-to-r from-blue-500 to-emerald-500 h-2 rounded-full transition-all"
                            style={{ width: `${member.contributionPercentage}%` }}
                          />
                        </div>
                        <div className="grid grid-cols-3 text-center pt-2 border-t border-slate-100">
                          <div>
                            <p className="text-base font-bold text-gray-800">{member.contributionPercentage}%</p>
                            <p className="text-[11px] text-gray-500">Share</p>
                          </div>
                          <div>
                            <p className="text-base font-bold text-gray-800">{member.tasksCompleted}</p>
                            <p className="text-[11px] text-gray-500">Done</p>
                          </div>
                          <div>
                            <p className="text-base font-bold text-gray-800">{member.hoursLogged}h</p>
                            <p className="text-[11px] text-gray-500">Hours</p>
                          </div>
                        </div>
                        {canSendNudge && (
                          <button
                            onClick={() =>
                              handleSendNudge(
                                member.name,
                                member.id,
                                member.contributionPercentage < ideal * 0.6 ? 'reminder' : 'motivation'
                              )
                            }
                            className="w-full mt-2 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Send className="h-3 w-3" /> Send AI Nudge
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'ai-insights' && (
            <div className="space-y-6">
              <div className="bg-gradient-to-r from-purple-600 to-pink-600 text-white rounded-2xl shadow-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2.5 mb-2">
                    <Zap className="h-7 w-7" />
                    <h3 className="text-xl font-bold">Live Collaboration Insights</h3>
                  </div>
                  <p className="text-purple-100 text-sm">
                    Calculated dynamically from real tasks, deadlines, hours logged, and team balance in PostgreSQL.
                  </p>
                </div>
                {insights && (
                  <div className="bg-white/15 backdrop-blur-sm px-5 py-3 rounded-xl text-center shrink-0">
                    <p className="text-xs uppercase tracking-wider text-purple-100">Health Score</p>
                    <p className="text-3xl font-extrabold">{insights.healthScore}</p>
                    <p className="text-xs capitalize text-purple-100">{insights.balanceStatus}</p>
                  </div>
                )}
              </div>

              {isLoadingInsights || !insights ? (
                <div className="py-12 flex justify-center">
                  <Loader className="h-7 w-7 animate-spin text-purple-600" />
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {/* Alerts */}
                    <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100 space-y-4">
                      <h4 className="text-base font-bold text-gray-800 flex items-center gap-2">
                        <AlertCircle className="h-5 w-5 text-orange-500" />
                        Attention & Workload Alerts
                      </h4>
                      {insights.alerts.length === 0 ? (
                        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl text-sm text-emerald-800">
                          Everything looks healthy — no overdue tasks or major workload imbalances detected!
                        </div>
                      ) : (
                        insights.alerts.map((alert, i) => (
                          <div
                            key={i}
                            className={`p-4 rounded-xl border ${
                              alert.type === 'danger'
                                ? 'bg-red-50 border-red-200 text-red-900'
                                : alert.type === 'warning'
                                ? 'bg-orange-50 border-orange-200 text-orange-900'
                                : 'bg-blue-50 border-blue-200 text-blue-900'
                            }`}
                          >
                            <p className="font-semibold text-sm mb-1">{alert.title}</p>
                            <p className="text-xs leading-relaxed mb-2.5">{alert.message}</p>
                            {canSendNudge && alert.targetMemberName && (
                              <button
                                onClick={() =>
                                  handleSendNudge(
                                    alert.targetMemberName!,
                                    alert.targetMemberId,
                                    alert.recommendedNudgeType || 'reminder'
                                  )
                                }
                                className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 bg-white rounded-lg border border-current/20 hover:shadow-sm transition-all"
                              >
                                <Send className="h-3 w-3" /> Send AI Nudge to {alert.targetMemberName.split(' ')[0]}
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>

                    {/* Strengths */}
                    <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100 space-y-4">
                      <h4 className="text-base font-bold text-gray-800 flex items-center gap-2">
                        <CheckCircle className="h-5 w-5 text-emerald-600" />
                        Team Strengths
                      </h4>
                      {insights.strengths.map((s, i) => (
                        <div key={i} className="p-4 bg-emerald-50 border border-emerald-200 rounded-xl">
                          <p className="font-semibold text-sm text-emerald-900 mb-1">{s.title}</p>
                          <p className="text-xs text-emerald-800">{s.message}</p>
                        </div>
                      ))}

                      <div className="pt-3 border-t border-slate-100">
                        <h5 className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">
                          Recommended Next Steps
                        </h5>
                        <ul className="space-y-1.5 text-sm text-gray-700">
                          {insights.recommendations.map((rec, i) => (
                            <li key={i} className="flex items-start gap-2">
                              <span className="text-purple-600 font-bold">•</span>
                              <span>{rec}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </motion.div>
      </main>

      {/* Task Create/Edit Modal */}
      <AnimatePresence>
        {showTaskModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            onClick={() => setShowTaskModal(false)}
          >
            <motion.form
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleSaveTask}
              className="bg-white rounded-2xl shadow-2xl w-full max-w-lg p-6 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <h3 className="text-lg font-bold text-gray-800">{editingTask ? 'Edit Task & Log Hours' : 'New Task'}</h3>
                <button type="button" onClick={() => setShowTaskModal(false)} className="text-gray-400 hover:text-gray-700">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Task Title *</label>
                <input
                  type="text"
                  required
                  value={taskForm.title}
                  onChange={(e) => setTaskForm((f) => ({ ...f, title: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
                  placeholder="Implement user profile endpoint"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={taskForm.description}
                  onChange={(e) => setTaskForm((f) => ({ ...f, description: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Assignee</label>
                  <select
                    value={taskForm.assignedTo}
                    onChange={(e) => setTaskForm((f) => ({ ...f, assignedTo: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                  >
                    <option value="">Unassigned</option>
                    {project.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Status</label>
                  <select
                    value={taskForm.status}
                    onChange={(e) => setTaskForm((f) => ({ ...f, status: e.target.value as Task['status'] }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                  >
                    <option value="todo">To Do</option>
                    <option value="in-progress">In Progress</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Priority</label>
                  <select
                    value={taskForm.priority}
                    onChange={(e) => setTaskForm((f) => ({ ...f, priority: e.target.value as Task['priority'] }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Hours Logged</label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    value={taskForm.hoursLogged}
                    onChange={(e) => setTaskForm((f) => ({ ...f, hoursLogged: Number(e.target.value) }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Deadline</label>
                  <input
                    type="date"
                    value={taskForm.deadline}
                    onChange={(e) => setTaskForm((f) => ({ ...f, deadline: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Tags (comma-separated)</label>
                <input
                  type="text"
                  value={taskForm.tagsInput}
                  onChange={(e) => setTaskForm((f) => ({ ...f, tagsInput: e.target.value }))}
                  placeholder="Backend, API, Security"
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowTaskModal(false)}
                  className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-gradient-to-r from-blue-600 to-emerald-600 text-white rounded-lg text-sm font-semibold hover:from-blue-700 hover:to-emerald-700"
                >
                  {editingTask ? 'Save Changes' : 'Create Task'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Add Member Modal */}
      <AnimatePresence>
        {showMemberModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            onClick={() => setShowMemberModal(false)}
          >
            <motion.form
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              onSubmit={handleAddMember}
              className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                <h3 className="text-lg font-bold text-gray-800">Add Team Member</h3>
                <button type="button" onClick={() => setShowMemberModal(false)} className="text-gray-400 hover:text-gray-700">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={memberForm.name}
                  onChange={(e) => setMemberForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Email Address *</label>
                <input
                  type="email"
                  required
                  value={memberForm.email}
                  onChange={(e) => setMemberForm((f) => ({ ...f, email: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Role</label>
                <input
                  type="text"
                  value={memberForm.role}
                  onChange={(e) => setMemberForm((f) => ({ ...f, role: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowMemberModal(false)}
                  className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium text-gray-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-gradient-to-r from-blue-600 to-emerald-600 text-white rounded-lg text-sm font-semibold"
                >
                  Add Member
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* AI Assistant Button */}
      <AIAssistantButton context="project" projectData={project} />
    </div>
  );
};

export default ProjectDetails;
