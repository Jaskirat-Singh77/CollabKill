import { useState, useMemo, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useProject } from '../contexts/ProjectContext';
import { useToast } from '../contexts/ToastContext';
import { api } from '../services/api';
import { AdminOverview } from '../types';
import AIAssistantButton from '../components/AIAssistantButton';
import {
  Plus,
  Users,
  Calendar,
  BarChart3,
  Clock,
  Target,
  TrendingUp,
  CheckCircle,
  LogOut,
  Search,
  Database,
  X,
  MessageSquare,
  AlertCircle,
  Loader,
  ShieldCheck,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';

const PIE_COLORS = ['#3B82F6', '#10B981', '#94A3B8'];

const Dashboard = () => {
  const { user, logout } = useAuth();
  const { projects, isLoading, error, loadProjects } = useProject();
  const { showToast } = useToast();

  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'completed' | 'archived'>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [adminOverview, setAdminOverview] = useState<AdminOverview | null>(null);

  useEffect(() => {
    if (user?.role !== 'professor') {
      setAdminOverview(null);
      return;
    }
    api.adminOverview().then(setAdminOverview).catch(() => setAdminOverview(null));
  }, [user?.role, projects.length]);

  const activeProjects = projects.filter((p) => p.status === 'active');
  const completedProjects = projects.filter((p) => p.status === 'completed');
  const archivedProjects = projects.filter((p) => p.status === 'archived');

  const filteredProjects = useMemo(() => {
    return projects.filter((p) => {
      const matchesStatus = statusFilter === 'all' || p.status === statusFilter;
      const q = searchQuery.trim().toLowerCase();
      const matchesQuery =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.currentPhase.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [projects, statusFilter, searchQuery]);

  const stats = useMemo(() => {
    const uniqueMembers = new Set<string>();
    let totalHours = 0;
    for (const p of projects) {
      for (const m of p.members) uniqueMembers.add(m.email.toLowerCase());
      for (const t of p.tasks) totalHours += t.hoursLogged;
    }
    return [
      {
        title: 'Active Projects',
        value: activeProjects.length,
        icon: <Target className="h-6 w-6 text-blue-600" />,
        bgColor: 'from-blue-50 to-blue-100',
      },
      {
        title: 'Completed Projects',
        value: completedProjects.length,
        icon: <CheckCircle className="h-6 w-6 text-emerald-600" />,
        bgColor: 'from-emerald-50 to-emerald-100',
      },
      {
        title: 'Collaborators',
        value: uniqueMembers.size,
        icon: <Users className="h-6 w-6 text-purple-600" />,
        bgColor: 'from-purple-50 to-purple-100',
      },
      {
        title: 'Total Hours Logged',
        value: Math.round(totalHours * 10) / 10,
        icon: <Clock className="h-6 w-6 text-orange-600" />,
        bgColor: 'from-orange-50 to-orange-100',
      },
    ];
  }, [projects, activeProjects.length, completedProjects.length]);

  const analyticsData = useMemo(() => {
    const projectProgress = projects.map((p) => {
      const total = p.tasks.length;
      const done = p.tasks.filter((t) => t.status === 'completed').length;
      return {
        name: p.title.length > 18 ? `${p.title.slice(0, 18)}…` : p.title,
        progress: total > 0 ? Math.round((done / total) * 100) : 0,
        hours: Math.round(p.tasks.reduce((a, t) => a + t.hoursLogged, 0)),
      };
    });

    const statusPie = [
      { name: 'Active', value: activeProjects.length },
      { name: 'Completed', value: completedProjects.length },
      { name: 'Archived', value: archivedProjects.length },
    ].filter((s) => s.value > 0);

    return { projectProgress, statusPie };
  }, [projects, activeProjects.length, completedProjects.length, archivedProjects.length]);

  const handleLogout = async () => {
    await logout();
    showToast('Signed out successfully', 'info');
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50">
      {/* Header */}
      <header className="bg-white/80 backdrop-blur-sm shadow-sm sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center py-4">
            <Link to="/dashboard" className="flex items-center space-x-2">
              <div className="bg-gradient-to-r from-blue-600 to-emerald-600 p-2 rounded-lg">
                <Target className="h-7 w-7 text-white" />
              </div>
              <span className="text-2xl font-bold bg-gradient-to-r from-blue-600 to-emerald-600 bg-clip-text text-transparent">
                CollabKill
              </span>
            </Link>

            <div className="flex items-center space-x-4">
              <div className="hidden md:flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                <Database className="h-3.5 w-3.5" />
                PostgreSQL Connected
              </div>
              <div className="flex items-center space-x-3">
                <img src={user?.avatar} alt={user?.name} className="h-9 w-9 rounded-full border border-slate-200" />
                <div className="hidden sm:block">
                  <p className="text-sm font-semibold text-gray-800">{user?.name}</p>
                  <p className="text-xs text-gray-500 capitalize">{user?.role}</p>
                </div>
              </div>
              <button
                onClick={handleLogout}
                title="Sign out"
                className="text-gray-500 hover:text-red-600 p-2 rounded-lg hover:bg-red-50 transition-colors"
              >
                <LogOut className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Welcome */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="mb-8 flex flex-col md:flex-row md:items-end justify-between gap-4"
        >
          <div>
            <h1 className="text-3xl sm:text-4xl font-bold text-gray-800 mb-1.5">
              Welcome back, {user?.name?.split(' ')[0]}!
            </h1>
            <p className="text-gray-600">
              {user?.role === 'professor'
                ? 'Monitor all student group projects, equity scores, and collaboration health.'
                : 'Manage your group projects, log hours, and track fair team contributions.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={() => setShowAnalytics(true)}
              className="border border-blue-200 bg-white text-blue-700 px-5 py-2.5 rounded-lg font-semibold text-sm hover:bg-blue-50 transition-all shadow-sm flex items-center gap-2"
            >
              <BarChart3 className="h-4 w-4" />
              View Analytics
            </button>
            <Link
              to="/project/new"
              className="bg-gradient-to-r from-blue-600 to-emerald-600 text-white px-5 py-2.5 rounded-lg font-semibold text-sm hover:from-blue-700 hover:to-emerald-700 transition-all shadow-lg flex items-center gap-2"
            >
              <Plus className="h-4 w-4" />
              Create New Project
            </Link>
          </div>
        </motion.div>

        {/* Stats Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mb-8">
          {stats.map((stat, index) => (
            <motion.div
              key={stat.title}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.06 }}
              className="bg-white rounded-xl shadow-md p-5 border border-slate-100"
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">{stat.title}</p>
                  <p className="text-3xl font-bold text-gray-800">{stat.value}</p>
                </div>
                <div className={`bg-gradient-to-r ${stat.bgColor} p-3 rounded-xl`}>{stat.icon}</div>
              </div>
            </motion.div>
          ))}
        </div>

        {/* Professor-Only RBAC Oversight Summary */}
        {user?.role === 'professor' && adminOverview && (
          <div className="mb-8 bg-gradient-to-r from-slate-900 to-emerald-950 text-white rounded-2xl shadow-lg p-5 border border-emerald-800/40">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="bg-emerald-500/20 p-2.5 rounded-xl border border-emerald-400/30">
                  <ShieldCheck className="h-5 w-5 text-emerald-300" />
                </div>
                <div>
                  <h2 className="text-sm font-bold tracking-wide uppercase text-emerald-200">Faculty Oversight (RBAC)</h2>
                  <p className="text-xs text-slate-300">Platform-wide metrics visible exclusively to professor accounts</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-6 text-center">
                <div>
                  <p className="text-xl font-bold">{adminOverview.stats.students}</p>
                  <p className="text-[11px] text-slate-300">Students</p>
                </div>
                <div>
                  <p className="text-xl font-bold">{adminOverview.stats.totalProjects}</p>
                  <p className="text-[11px] text-slate-300">Total Projects</p>
                </div>
                <div>
                  <p className="text-xl font-bold text-amber-300">{adminOverview.stats.overdueTasks}</p>
                  <p className="text-[11px] text-slate-300">Overdue Tasks</p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Filter & Search Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-slate-200 shadow-sm w-fit">
            {(
              [
                { id: 'active', label: `Active (${activeProjects.length})` },
                { id: 'completed', label: `Completed (${completedProjects.length})` },
                { id: 'archived', label: `Archived (${archivedProjects.length})` },
                { id: 'all', label: `All (${projects.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3.5 py-1.5 rounded-lg text-sm font-medium transition-all ${
                  statusFilter === tab.id
                    ? 'bg-gradient-to-r from-blue-600 to-emerald-600 text-white shadow'
                    : 'text-gray-600 hover:bg-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search projects or phase..."
              className="w-full pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent shadow-sm"
            />
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-xl flex items-center justify-between gap-4 text-red-700">
            <div className="flex items-center gap-2 text-sm">
              <AlertCircle className="h-5 w-5 shrink-0" />
              <span>{error}</span>
            </div>
            <button onClick={loadProjects} className="text-xs font-semibold underline hover:text-red-900">
              Retry
            </button>
          </div>
        )}

        {/* Projects Grid */}
        {isLoading ? (
          <div className="py-16 flex flex-col items-center justify-center text-gray-500 gap-3">
            <Loader className="h-8 w-8 animate-spin text-blue-600" />
            <p className="text-sm">Loading projects from PostgreSQL...</p>
          </div>
        ) : filteredProjects.length > 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
            {filteredProjects.map((project, index) => {
              const total = project.tasks.length;
              const completed = project.tasks.filter((t) => t.status === 'completed').length;
              const progress = total > 0 ? Math.round((completed / total) * 100) : 0;
              const statusBadge =
                project.status === 'completed'
                  ? 'bg-emerald-100 text-emerald-700'
                  : project.status === 'archived'
                  ? 'bg-slate-200 text-slate-700'
                  : 'bg-blue-100 text-blue-700';

              return (
                <motion.div
                  key={project.id}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: index * 0.05 }}
                  className="bg-white rounded-2xl shadow-md p-6 border border-slate-100 hover:shadow-xl transition-all flex flex-col"
                >
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <h3 className="text-lg font-bold text-gray-800 leading-snug">{project.title}</h3>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-semibold capitalize shrink-0 ${statusBadge}`}>
                      {project.status}
                    </span>
                  </div>

                  <p className="text-sm text-gray-600 mb-4 line-clamp-2 flex-1">
                    {project.description || 'No description provided yet.'}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-xs text-gray-600 mb-4">
                    <div className="flex items-center gap-1.5">
                      <Users className="h-3.5 w-3.5 text-purple-500" />
                      {project.members.length} members
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 text-orange-500" />
                      Due {new Date(project.deadline).toLocaleDateString()}
                    </div>
                    <div className="flex items-center gap-1.5 col-span-2">
                      <TrendingUp className="h-3.5 w-3.5 text-blue-500" />
                      <span>{project.currentPhase} phase</span>
                    </div>
                  </div>

                  {/* Member Avatars */}
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex -space-x-2">
                      {project.members.slice(0, 5).map((m) => (
                        <img
                          key={m.id}
                          src={m.avatar}
                          alt={m.name}
                          title={`${m.name} (${m.contributionPercentage}%)`}
                          className="h-7 w-7 rounded-full border-2 border-white bg-slate-100"
                        />
                      ))}
                    </div>
                    <span className="text-xs font-semibold text-gray-700">
                      {completed}/{total} tasks done
                    </span>
                  </div>

                  {/* Progress Bar */}
                  <div className="mb-5">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-medium text-gray-500">Progress</span>
                      <span className="text-xs font-bold text-gray-700">{progress}%</span>
                    </div>
                    <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                      <div
                        className="bg-gradient-to-r from-blue-500 to-emerald-500 h-2 rounded-full transition-all duration-300"
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <Link
                      to={`/project/${project.id}`}
                      className="flex-1 bg-gradient-to-r from-blue-600 to-emerald-600 text-white px-3.5 py-2 rounded-lg text-sm font-medium text-center hover:from-blue-700 hover:to-emerald-700 transition-all"
                    >
                      Open
                    </Link>
                    <Link
                      to={`/collaborate/${project.id}`}
                      title="Collaborate"
                      className="p-2 border border-slate-200 text-purple-600 rounded-lg hover:bg-purple-50 transition-colors"
                    >
                      <MessageSquare className="h-4 w-4" />
                    </Link>
                    <Link
                      to={`/reports/${project.id}`}
                      className="px-3.5 py-2 border border-slate-200 text-gray-700 rounded-lg text-sm font-medium hover:bg-slate-50 transition-colors"
                    >
                      Reports
                    </Link>
                  </div>
                </motion.div>
              );
            })}
          </div>
        ) : (
          <div className="text-center py-14 bg-white rounded-2xl shadow-md border border-slate-100">
            <div className="bg-gradient-to-r from-blue-100 to-emerald-100 p-4 rounded-full w-16 h-16 mx-auto mb-4 flex items-center justify-center">
              <Target className="h-8 w-8 text-blue-600" />
            </div>
            <h3 className="text-xl font-semibold text-gray-800 mb-2">No matching projects</h3>
            <p className="text-gray-500 mb-5 text-sm">
              {searchQuery
                ? 'Try clearing your search query or switching status tabs.'
                : 'Create your first project to start tracking fair collaboration.'}
            </p>
            <Link
              to="/project/new"
              className="bg-gradient-to-r from-blue-600 to-emerald-600 text-white px-6 py-2.5 rounded-lg font-semibold text-sm hover:from-blue-700 hover:to-emerald-700 transition-all shadow-lg inline-flex items-center gap-2"
            >
              <Plus className="h-4 w-4" />
              Create Project
            </Link>
          </div>
        )}
      </main>

      {/* Portfolio Analytics Modal */}
      <AnimatePresence>
        {showAnalytics && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
            onClick={() => setShowAnalytics(false)}
          >
            <motion.div
              initial={{ scale: 0.94, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.94, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[85vh] overflow-y-auto p-6"
            >
              <div className="flex items-center justify-between mb-6 pb-4 border-b border-gray-100">
                <div>
                  <h2 className="text-xl font-bold text-gray-800">Portfolio Analytics</h2>
                  <p className="text-sm text-gray-500">Live comparison across all {projects.length} projects in PostgreSQL</p>
                </div>
                <button
                  onClick={() => setShowAnalytics(false)}
                  className="text-gray-400 hover:text-gray-700 p-1.5 rounded-lg hover:bg-gray-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 bg-slate-50 rounded-xl p-4 border border-slate-100">
                  <h3 className="text-sm font-semibold text-gray-700 mb-3">Project Progress (%)</h3>
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={analyticsData.projectProgress}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                      <YAxis domain={[0, 100]} />
                      <Tooltip />
                      <Bar dataKey="progress" fill="#3B82F6" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="bg-slate-50 rounded-xl p-4 border border-slate-100">
                  <h3 className="text-sm font-semibold text-gray-700 mb-3">Status Split</h3>
                  {analyticsData.statusPie.length > 0 ? (
                    <ResponsiveContainer width="100%" height={260}>
                      <PieChart>
                        <Pie
                          data={analyticsData.statusPie}
                          dataKey="value"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          outerRadius={78}
                          label={({ name, value }) => `${name} (${value})`}
                        >
                          {analyticsData.statusPie.map((entry, idx) => (
                            <Cell key={entry.name} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <p className="text-sm text-gray-500 text-center pt-16">No projects yet</p>
                  )}
                </div>
              </div>

              <div className="mt-6 bg-slate-50 rounded-xl p-4 border border-slate-100">
                <h3 className="text-sm font-semibold text-gray-700 mb-3">Total Hours Logged per Project</h3>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={analyticsData.projectProgress}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="hours" fill="#10B981" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* AI Assistant Button */}
      <AIAssistantButton context="dashboard" />
    </div>
  );
};

export default Dashboard;
