import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import html2pdf from 'html2pdf.js';
import { useProject } from '../contexts/ProjectContext';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { api } from '../services/api';
import { speakText, stopSpeaking } from '../services/speechSynthesisService';
import { AnonymousFeedback, ReportSnapshot } from '../types';
import {
  ArrowLeft,
  Download,
  BarChart3,
  Clock,
  Users,
  Calendar,
  TrendingUp,
  Star,
  MessageCircle,
  Video,
  FileText,
  Play,
  Square,
  Loader,
  ChevronLeft,
  ChevronRight,
  Volume2,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart as RechartsPieChart,
  Pie,
  Cell,
} from 'recharts';

const RAMP_COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6', '#14B8A6'];

const Reports = () => {
  const { id } = useParams();
  const { projects } = useProject();
  const { user } = useAuth();
  const { showToast } = useToast();

  const [activeReport, setActiveReport] = useState<'team' | 'personal' | 'feedback' | 'timeline' | 'video'>('team');
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');
  const [feedbackList, setFeedbackList] = useState<AnonymousFeedback[]>([]);
  const [summaries, setSummaries] = useState<ReportSnapshot[]>([]);
  const [activeSnapshot, setActiveSnapshot] = useState<ReportSnapshot | null>(null);
  const [currentSlide, setCurrentSlide] = useState(0);
  const [isPlayingSlides, setIsPlayingSlides] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // Anonymous feedback submission form
  const [feedbackForm, setFeedbackForm] = useState({
    targetMemberName: 'Team',
    category: 'Collaboration',
    rating: 5,
    comment: '',
  });
  const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);

  const reportContentRef = useRef<HTMLDivElement>(null);
  const slideTimerRef = useRef<number | null>(null);

  const project = projects.find((p) => p.id === id);

  const loadReportExtras = useCallback(async () => {
    if (!id) return;
    try {
      const [fbRes, sumRes] = await Promise.all([api.listFeedback(id), api.listSummaries(id)]);
      setFeedbackList(fbRes.feedback);
      setSummaries(sumRes.summaries);
      if (sumRes.summaries.length > 0 && !activeSnapshot) {
        setActiveSnapshot(sumRes.summaries[0]);
      }
    } catch {
      // ignore initial error
    }
  }, [id]);

  useEffect(() => {
    loadReportExtras();
  }, [loadReportExtras]);

  useEffect(() => {
    if (!project) return;
    if (!selectedMemberId) {
      const mine = project.members.find((m) => m.email.toLowerCase() === user?.email.toLowerCase());
      setSelectedMemberId(mine?.id || project.members[0]?.id || '');
    }
  }, [project, user, selectedMemberId]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      if (slideTimerRef.current) window.clearInterval(slideTimerRef.current);
    };
  }, []);

  const contributionData = useMemo(() => {
    if (!project) return [];
    return project.members.map((m) => ({
      name: m.name.split(' ')[0],
      fullName: m.name,
      contribution: m.contributionPercentage,
      tasks: m.tasksCompleted,
      hours: m.hoursLogged,
    }));
  }, [project]);

  const taskStatusData = useMemo(() => {
    if (!project) return [];
    return [
      { status: 'To Do', count: project.tasks.filter((t) => t.status === 'todo').length },
      { status: 'In Progress', count: project.tasks.filter((t) => t.status === 'in-progress').length },
      { status: 'Completed', count: project.tasks.filter((t) => t.status === 'completed').length },
    ];
  }, [project]);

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

  const selectedMember = project.members.find((m) => m.id === selectedMemberId) || project.members[0];
  const selectedMemberTasks = project.tasks.filter((t) => t.assignedTo === selectedMember?.id);
  const totalHours = Math.round(project.members.reduce((acc, m) => acc + m.hoursLogged, 0) * 10) / 10;
  const completedCount = project.tasks.filter((t) => t.status === 'completed').length;
  const avgContribution = project.members.length
    ? Math.round(project.members.reduce((acc, m) => acc + m.contributionPercentage, 0) / project.members.length)
    : 0;
  const avgRating = feedbackList.length
    ? (feedbackList.reduce((acc, f) => acc + f.rating, 0) / feedbackList.length).toFixed(1)
    : '—';

  const handleExportPdf = async () => {
    if (!reportContentRef.current) return;
    setIsExportingPdf(true);
    try {
      await html2pdf()
        .set({
          margin: [0.4, 0.4, 0.4, 0.4],
          filename: `${project.title.replace(/\s+/g, '-')}-report-${new Date().toISOString().split('T')[0]}.pdf`,
          image: { type: 'jpeg', quality: 0.96 },
          html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff' },
          jsPDF: { unit: 'in', format: 'a4', orientation: 'portrait' },
        })
        .from(reportContentRef.current)
        .save();
      showToast('PDF report downloaded!', 'success');
    } catch {
      showToast('Failed to export PDF', 'error');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleGenerateSummary = async () => {
    setIsGenerating(true);
    try {
      const { snapshot } = await api.generateSummary(project.id);
      setActiveSnapshot(snapshot);
      setSummaries((prev) => [snapshot, ...prev]);
      setCurrentSlide(0);
      setActiveReport('video');
      showToast(
        snapshot.mode === 'tavus' ? 'Tavus AI video generated!' : 'Interactive summary presentation ready!',
        'success'
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to generate summary', 'error');
    } finally {
      setIsGenerating(false);
    }
  };

  const togglePlayPresentation = () => {
    if (!activeSnapshot || !activeSnapshot.summary.slides?.length) return;
    if (isPlayingSlides) {
      stopSpeaking();
      if (slideTimerRef.current) window.clearInterval(slideTimerRef.current);
      setIsPlayingSlides(false);
      return;
    }

    setIsPlayingSlides(true);
    setCurrentSlide(0);
    speakText(activeSnapshot.script, {
      rate: 1.0,
      onEnd: () => {
        setIsPlayingSlides(false);
        if (slideTimerRef.current) window.clearInterval(slideTimerRef.current);
      },
    });

    slideTimerRef.current = window.setInterval(() => {
      setCurrentSlide((prev) => {
        const total = activeSnapshot.summary.slides.length;
        return prev + 1 < total ? prev + 1 : 0;
      });
    }, 5500);
  };

  const handleSubmitFeedback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackForm.comment.trim()) return;
    setIsSubmittingFeedback(true);
    try {
      const { feedback } = await api.submitFeedback(project.id, feedbackForm);
      setFeedbackList((prev) => [feedback, ...prev]);
      setFeedbackForm({ targetMemberName: 'Team', category: 'Collaboration', rating: 5, comment: '' });
      showToast('Anonymous feedback submitted — sender identity is never stored.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to submit feedback', 'error');
    } finally {
      setIsSubmittingFeedback(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50">
      {/* Header */}
      <header className="bg-white/80 backdrop-blur-sm shadow-sm sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <Link
              to={`/project/${project.id}`}
              className="text-gray-600 hover:text-gray-900 p-1.5 rounded-lg hover:bg-gray-100"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-gray-800">Project Reports</h1>
              <p className="text-xs text-gray-500">{project.title}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleExportPdf}
              disabled={isExportingPdf}
              className="bg-gradient-to-r from-blue-600 to-emerald-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:from-blue-700 hover:to-emerald-700 flex items-center gap-1.5 shadow disabled:opacity-50"
            >
              {isExportingPdf ? <Loader className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              {isExportingPdf ? 'Exporting...' : 'Export PDF'}
            </button>
            <button
              onClick={handleGenerateSummary}
              disabled={isGenerating}
              className="bg-gradient-to-r from-purple-600 to-pink-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:from-purple-700 hover:to-pink-700 flex items-center gap-1.5 shadow disabled:opacity-50"
            >
              {isGenerating ? <Loader className="h-4 w-4 animate-spin" /> : <Video className="h-4 w-4" />}
              {isGenerating ? 'Generating...' : 'Generate Summary'}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Report Tabs */}
        <div className="flex flex-wrap gap-1.5 mb-6 bg-white p-1.5 rounded-xl border border-slate-200 shadow-sm w-fit">
          {(
            [
              { id: 'team', label: 'Team Report', icon: <Users className="h-4 w-4" /> },
              { id: 'personal', label: 'Member Report', icon: <FileText className="h-4 w-4" /> },
              { id: 'feedback', label: `Feedback (${feedbackList.length})`, icon: <MessageCircle className="h-4 w-4" /> },
              { id: 'timeline', label: 'Timeline', icon: <Calendar className="h-4 w-4" /> },
              { id: 'video', label: 'Video Summary', icon: <Video className="h-4 w-4" /> },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveReport(tab.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                activeReport === tab.id
                  ? 'bg-gradient-to-r from-blue-600 to-emerald-600 text-white shadow'
                  : 'text-gray-600 hover:bg-slate-100'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        {/* Captured PDF area */}
        <div ref={reportContentRef} className="pdf-content">
          <motion.div key={activeReport} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
            {activeReport === 'team' && (
              <div className="space-y-6">
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-5">
                  {[
                    { title: 'Total Hours', value: `${totalHours}h`, icon: <Clock className="h-5 w-5" />, color: 'from-blue-500 to-blue-600' },
                    { title: 'Tasks Completed', value: `${completedCount}/${project.tasks.length}`, icon: <BarChart3 className="h-5 w-5" />, color: 'from-emerald-500 to-emerald-600' },
                    { title: 'Avg. Rating', value: avgRating, icon: <Star className="h-5 w-5" />, color: 'from-purple-500 to-purple-600' },
                    { title: 'Avg. Share', value: `${avgContribution}%`, icon: <TrendingUp className="h-5 w-5" />, color: 'from-orange-500 to-orange-600' },
                  ].map((s) => (
                    <div key={s.title} className="bg-white rounded-2xl shadow-md p-5 border border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-xs font-medium text-gray-500 mb-1">{s.title}</p>
                        <p className="text-2xl font-bold text-gray-800">{s.value}</p>
                      </div>
                      <div className={`bg-gradient-to-r ${s.color} p-2.5 rounded-xl text-white`}>{s.icon}</div>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100">
                    <h3 className="text-base font-bold text-gray-800 mb-4">Contribution Share (%)</h3>
                    <ResponsiveContainer width="100%" height={280}>
                      <BarChart data={contributionData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" />
                        <YAxis domain={[0, 100]} />
                        <Tooltip />
                        <Bar dataKey="contribution" fill="#3B82F6" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100">
                    <h3 className="text-base font-bold text-gray-800 mb-4">Hours Distribution</h3>
                    <ResponsiveContainer width="100%" height={280}>
                      <RechartsPieChart>
                        <Pie
                          dataKey="hours"
                          data={contributionData}
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          outerRadius={88}
                          label={({ name, percent }) => `${name} ${Math.round((percent || 0) * 100)}%`}
                        >
                          {contributionData.map((entry, index) => (
                            <Cell key={entry.fullName} fill={RAMP_COLORS[index % RAMP_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </RechartsPieChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100">
                  <h3 className="text-base font-bold text-gray-800 mb-4">Individual Grading Breakdown</h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {project.members.map((member) => (
                      <div key={member.id} className="border border-slate-200 rounded-xl p-4">
                        <div className="flex items-center gap-3 mb-3">
                          <img src={member.avatar} alt={member.name} className="h-11 w-11 rounded-full bg-slate-100" />
                          <div className="flex-1 min-w-0">
                            <h4 className="font-semibold text-sm text-gray-800 truncate">{member.name}</h4>
                            <p className="text-xs text-gray-500">{member.role}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-xl font-bold text-blue-600">{member.contributionPercentage}%</p>
                            <p className="text-[11px] text-gray-500">share</p>
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-center pt-2 border-t border-slate-100 text-xs">
                          <div>
                            <p className="font-bold text-gray-800">{member.tasksCompleted}</p>
                            <p className="text-gray-500">Done</p>
                          </div>
                          <div>
                            <p className="font-bold text-gray-800">{member.hoursLogged}h</p>
                            <p className="text-gray-500">Hours</p>
                          </div>
                          <div>
                            <p className="font-bold text-gray-800">
                              {member.hoursLogged > 0 ? (member.tasksCompleted / member.hoursLogged * 10).toFixed(1) : '0.0'}
                            </p>
                            <p className="text-gray-500">Output Index</p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {activeReport === 'personal' && selectedMember && (
              <div className="space-y-6">
                <div className="bg-gradient-to-r from-blue-600 to-emerald-600 text-white rounded-2xl shadow-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-center gap-4">
                    <img
                      src={selectedMember.avatar}
                      alt={selectedMember.name}
                      className="h-14 w-14 rounded-full border-2 border-white/60 bg-white"
                    />
                    <div>
                      <h3 className="text-xl font-bold">{selectedMember.name}</h3>
                      <p className="text-blue-100 text-sm">{selectedMember.role}</p>
                    </div>
                  </div>
                  <select
                    value={selectedMember.id}
                    onChange={(e) => setSelectedMemberId(e.target.value)}
                    className="px-3.5 py-2 rounded-lg text-sm font-medium text-gray-800 bg-white shadow"
                  >
                    {project.members.map((m) => (
                      <option key={m.id} value={m.id}>
                        View: {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
                  <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100 text-center">
                    <p className="text-3xl font-bold text-blue-600">{selectedMember.contributionPercentage}%</p>
                    <p className="text-xs text-gray-500 mt-1">Contribution Share</p>
                  </div>
                  <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100 text-center">
                    <p className="text-3xl font-bold text-emerald-600">{selectedMember.tasksCompleted}</p>
                    <p className="text-xs text-gray-500 mt-1">Tasks Completed</p>
                  </div>
                  <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100 text-center">
                    <p className="text-3xl font-bold text-purple-600">{selectedMember.hoursLogged}h</p>
                    <p className="text-xs text-gray-500 mt-1">Hours Logged</p>
                  </div>
                </div>

                <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100">
                  <h4 className="text-base font-bold text-gray-800 mb-4">
                    Assigned Tasks ({selectedMemberTasks.length})
                  </h4>
                  {selectedMemberTasks.length === 0 ? (
                    <p className="text-sm text-gray-500">No tasks currently assigned to this member.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {selectedMemberTasks.map((t) => (
                        <div key={t.id} className="flex items-center justify-between p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                          <div>
                            <p className="text-sm font-semibold text-gray-800">{t.title}</p>
                            <p className="text-xs text-gray-500">
                              Due {new Date(t.deadline).toLocaleDateString()} • {t.hoursLogged}h logged
                            </p>
                          </div>
                          <span
                            className={`text-xs font-semibold px-2.5 py-1 rounded-full capitalize ${
                              t.status === 'completed'
                                ? 'bg-emerald-100 text-emerald-700'
                                : t.status === 'in-progress'
                                ? 'bg-blue-100 text-blue-700'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {t.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeReport === 'feedback' && (
              <div className="space-y-6">
                <div className="bg-gradient-to-r from-purple-600 to-pink-600 text-white rounded-2xl shadow-lg p-6">
                  <h3 className="text-xl font-bold mb-1">Anonymous Peer Feedback</h3>
                  <p className="text-purple-100 text-sm">
                    Submissions intentionally omit sender identity so teammates can share candid, constructive feedback.
                  </p>
                </div>

                {/* Submit Form */}
                <form
                  onSubmit={handleSubmitFeedback}
                  className="bg-white rounded-2xl shadow-md p-6 border border-slate-100 space-y-4"
                >
                  <h4 className="text-base font-bold text-gray-800">Submit Anonymous Feedback</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">About</label>
                      <select
                        value={feedbackForm.targetMemberName}
                        onChange={(e) => setFeedbackForm((f) => ({ ...f, targetMemberName: e.target.value }))}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                      >
                        <option value="Team">Whole Team</option>
                        {project.members.map((m) => (
                          <option key={m.id} value={m.name}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">Category</label>
                      <select
                        value={feedbackForm.category}
                        onChange={(e) => setFeedbackForm((f) => ({ ...f, category: e.target.value }))}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm"
                      >
                        <option>Collaboration</option>
                        <option>Leadership</option>
                        <option>Technical Skills</option>
                        <option>Communication</option>
                        <option>Initiative</option>
                        <option>Creativity</option>
                        <option>Reliability</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">Rating</label>
                      <div className="flex items-center gap-1 pt-1.5">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <button
                            key={star}
                            type="button"
                            onClick={() => setFeedbackForm((f) => ({ ...f, rating: star }))}
                            className="p-0.5"
                          >
                            <Star
                              className={`h-6 w-6 transition-colors ${
                                star <= feedbackForm.rating ? 'text-yellow-400 fill-yellow-400' : 'text-gray-300'
                              }`}
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                  <textarea
                    required
                    rows={2}
                    value={feedbackForm.comment}
                    onChange={(e) => setFeedbackForm((f) => ({ ...f, comment: e.target.value }))}
                    placeholder="Share specific, constructive feedback (stored anonymously)..."
                    className="w-full px-3.5 py-2.5 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-purple-500"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={isSubmittingFeedback}
                      className="px-5 py-2 bg-gradient-to-r from-purple-600 to-pink-600 text-white rounded-lg text-sm font-semibold hover:from-purple-700 hover:to-pink-700 flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Send className="h-4 w-4" />
                      {isSubmittingFeedback ? 'Submitting...' : 'Submit Anonymously'}
                    </button>
                  </div>
                </form>

                {/* Feedback Cards */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {feedbackList.length === 0 ? (
                    <div className="col-span-2 bg-white rounded-2xl p-10 text-center text-gray-500 border border-slate-100">
                      No feedback submitted yet. Be the first to share anonymous feedback above!
                    </div>
                  ) : (
                    feedbackList.map((fb) => (
                      <div key={fb.id} className="bg-white rounded-2xl shadow-md p-5 border border-slate-100">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-700">
                              {fb.category}
                            </span>
                            <span className="text-xs text-gray-500">for {fb.targetMemberName}</span>
                          </div>
                          <div className="flex items-center gap-0.5">
                            {[...Array(5)].map((_, i) => (
                              <Star
                                key={i}
                                className={`h-4 w-4 ${i < fb.rating ? 'text-yellow-400 fill-yellow-400' : 'text-gray-200'}`}
                              />
                            ))}
                          </div>
                        </div>
                        <p className="text-sm text-gray-700 leading-relaxed">{fb.comment}</p>
                        <p className="text-[11px] text-gray-400 mt-3 pt-2 border-t border-slate-100">
                          Anonymous • {new Date(fb.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {activeReport === 'timeline' && (
              <div className="space-y-6">
                <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100">
                  <h4 className="text-base font-bold text-gray-800 mb-4">Task Pipeline Overview</h4>
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={taskStatusData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="status" />
                      <YAxis allowDecimals={false} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#8B5CF6" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100">
                  <h4 className="text-base font-bold text-gray-800 mb-4">Phase Progression</h4>
                  <div className="space-y-3">
                    {project.phases.map((phase, idx) => {
                      const activeIdx = project.phases.indexOf(project.currentPhase);
                      const status = idx < activeIdx ? 'completed' : idx === activeIdx ? 'in-progress' : 'upcoming';
                      return (
                        <div key={phase} className="flex items-center gap-4 p-4 border border-slate-200 rounded-xl">
                          <div
                            className={`w-3.5 h-3.5 rounded-full shrink-0 ${
                              status === 'completed'
                                ? 'bg-emerald-500'
                                : status === 'in-progress'
                                ? 'bg-blue-500 animate-pulse'
                                : 'bg-slate-300'
                            }`}
                          />
                          <div className="flex-1">
                            <h5 className="font-semibold text-sm text-gray-800">{phase}</h5>
                            <p className="text-xs text-gray-500 capitalize">{status.replace('-', ' ')}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {activeReport === 'video' && (
              <div className="space-y-6">
                {activeSnapshot ? (
                  <div className="bg-white rounded-2xl shadow-lg overflow-hidden border border-slate-100">
                    {activeSnapshot.mode === 'tavus' && activeSnapshot.videoUrl ? (
                      <div className="aspect-video bg-black">
                        <iframe
                          src={activeSnapshot.videoUrl}
                          className="w-full h-full"
                          allow="autoplay; fullscreen"
                          title="Tavus AI Project Summary"
                        />
                      </div>
                    ) : (
                      /* Interactive Animated Summary Presentation Player */
                      <div className="relative">
                        <AnimatePresence mode="wait">
                          {activeSnapshot.summary.slides?.[currentSlide] && (
                            <motion.div
                              key={currentSlide}
                              initial={{ opacity: 0, x: 24 }}
                              animate={{ opacity: 1, x: 0 }}
                              exit={{ opacity: 0, x: -24 }}
                              transition={{ duration: 0.35 }}
                              className={`bg-gradient-to-br ${activeSnapshot.summary.slides[currentSlide].accent} text-white p-8 sm:p-12 min-h-[320px] flex flex-col justify-center`}
                            >
                              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-white/80 mb-3">
                                <Sparkles className="h-4 w-4" />
                                Slide {currentSlide + 1} of {activeSnapshot.summary.slides.length}
                              </div>
                              <h3 className="text-3xl font-extrabold mb-2">
                                {activeSnapshot.summary.slides[currentSlide].title}
                              </h3>
                              <p className="text-white/85 text-base mb-6">
                                {activeSnapshot.summary.slides[currentSlide].subtitle}
                              </p>
                              <ul className="space-y-2.5 text-sm sm:text-base">
                                {activeSnapshot.summary.slides[currentSlide].bullets.map((b, i) => (
                                  <li key={i} className="flex items-start gap-2.5 bg-white/10 px-4 py-2 rounded-lg backdrop-blur-sm">
                                    <span className="font-bold">•</span>
                                    <span>{b}</span>
                                  </li>
                                ))}
                              </ul>
                            </motion.div>
                          )}
                        </AnimatePresence>

                        {/* Player Controls */}
                        <div className="p-4 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={togglePlayPresentation}
                              className="px-4 py-2 bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 rounded-lg text-sm font-semibold flex items-center gap-1.5"
                            >
                              {isPlayingSlides ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                              {isPlayingSlides ? 'Stop Narration' : 'Play with AI Voice'}
                            </button>
                            <span className="text-xs text-slate-400 flex items-center gap-1">
                              <Volume2 className="h-3.5 w-3.5" /> Web Speech Narration
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() =>
                                setCurrentSlide((s) =>
                                  s > 0 ? s - 1 : activeSnapshot.summary.slides.length - 1
                                )
                              }
                              className="p-2 hover:bg-white/10 rounded-lg"
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </button>
                            <span className="text-xs text-slate-300">
                              {currentSlide + 1} / {activeSnapshot.summary.slides?.length || 1}
                            </span>
                            <button
                              onClick={() =>
                                setCurrentSlide((s) =>
                                  s + 1 < activeSnapshot.summary.slides.length ? s + 1 : 0
                                )
                              }
                              className="p-2 hover:bg-white/10 rounded-lg"
                            >
                              <ChevronRight className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="p-6 bg-slate-50 border-t border-slate-200">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                        Generated Narration Script
                      </h4>
                      <p className="text-sm text-slate-700 leading-relaxed">{activeSnapshot.script}</p>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white rounded-2xl shadow-md p-10 text-center border border-slate-100">
                    <div className="bg-gradient-to-r from-purple-100 to-pink-100 p-4 rounded-full w-16 h-16 mx-auto mb-4 flex items-center justify-center">
                      <Video className="h-8 w-8 text-purple-600" />
                    </div>
                    <h3 className="text-xl font-bold text-gray-800 mb-2">Generate AI Summary Presentation</h3>
                    <p className="text-sm text-gray-600 mb-6 max-w-xl mx-auto">
                      Builds an interactive slide deck and narrated script from live SQLite tasks, member contributions, and peer feedback. Automatically upgrades to Tavus video when <code>TAVUS_API_KEY</code> is configured on the server.
                    </p>
                    <button
                      onClick={handleGenerateSummary}
                      disabled={isGenerating}
                      className="px-6 py-3 bg-gradient-to-r from-purple-600 to-pink-600 text-white rounded-xl font-semibold text-sm hover:from-purple-700 hover:to-pink-700 shadow-lg inline-flex items-center gap-2 disabled:opacity-50"
                    >
                      {isGenerating ? <Loader className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                      Generate Summary Now
                    </button>
                  </div>
                )}

                {summaries.length > 0 && (
                  <div className="bg-white rounded-2xl shadow-md p-5 border border-slate-100">
                    <h4 className="text-sm font-bold text-gray-800 mb-3">Saved Snapshots ({summaries.length})</h4>
                    <div className="flex flex-wrap gap-2">
                      {summaries.map((s) => (
                        <button
                          key={s.id}
                          onClick={() => {
                            setActiveSnapshot(s);
                            setCurrentSlide(0);
                          }}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-all ${
                            activeSnapshot?.id === s.id
                              ? 'bg-purple-600 text-white border-purple-600'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {new Date(s.createdAt).toLocaleString()} ({s.mode})
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </div>
      </main>
    </div>
  );
};

export default Reports;
