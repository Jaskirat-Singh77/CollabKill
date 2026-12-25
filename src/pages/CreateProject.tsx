import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useProject } from '../contexts/ProjectContext';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { ArrowLeft, Plus, Trash2, Users, Calendar, Layers, Target } from 'lucide-react';

const defaultDeadline = () => {
  const d = new Date();
  d.setDate(d.getDate() + 30);
  return d.toISOString().split('T')[0];
};

const CreateProject = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { createProject } = useProject();
  const { showToast } = useToast();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [deadline, setDeadline] = useState(defaultDeadline());
  const [phases, setPhases] = useState<string[]>(['Planning', 'Design', 'Development', 'Testing', 'Deployment']);
  const [newPhase, setNewPhase] = useState('');
  const [members, setMembers] = useState<Array<{ name: string; email: string; role: string }>>([
    { name: 'Bob Smith', email: 'bob@university.edu', role: 'Backend Developer' },
  ]);
  const [memberDraft, setMemberDraft] = useState({ name: '', email: '', role: 'Team Member' });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleAddPhase = () => {
    const trimmed = newPhase.trim();
    if (!trimmed || phases.includes(trimmed)) return;
    setPhases((prev) => [...prev, trimmed]);
    setNewPhase('');
  };

  const handleAddMember = () => {
    if (!memberDraft.name.trim() || !memberDraft.email.trim()) return;
    const normalizedEmail = memberDraft.email.trim().toLowerCase();
    if (
      normalizedEmail === user?.email.toLowerCase() ||
      members.some((m) => m.email.toLowerCase() === normalizedEmail)
    ) {
      showToast('Member is already added to this project', 'info');
      return;
    }
    setMembers((prev) => [
      ...prev,
      {
        name: memberDraft.name.trim(),
        email: normalizedEmail,
        role: memberDraft.role.trim() || 'Team Member',
      },
    ]);
    setMemberDraft({ name: '', email: '', role: 'Team Member' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('Please enter a project title', 'error');
      return;
    }
    if (phases.length === 0) {
      showToast('Add at least one project phase', 'error');
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await createProject({
        title: title.trim(),
        description: description.trim(),
        deadline,
        phases,
        currentPhase: phases[0],
        members,
      });
      showToast(`Project "${created.title}" created!`, 'success');
      navigate(`/project/${created.id}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to create project', 'error');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50">
      <header className="bg-white/80 backdrop-blur-sm shadow-sm sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between">
          <div className="flex items-center space-x-3">
            <Link
              to="/dashboard"
              className="text-gray-600 hover:text-gray-900 p-1.5 rounded-lg hover:bg-gray-100 transition-colors"
            >
              <ArrowLeft className="h-5 w-5" />
            </Link>
            <div>
              <h1 className="text-xl font-bold text-gray-800">Create New Project</h1>
              <p className="text-xs text-gray-500">Set up phases, deadlines, and invite teammates</p>
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-2 text-xs text-blue-700 bg-blue-50 px-3 py-1.5 rounded-full font-medium">
            <Target className="h-3.5 w-3.5" /> Saved to PostgreSQL
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <motion.form
          onSubmit={handleSubmit}
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          {/* Basic Info */}
          <div className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100 space-y-4">
            <h2 className="text-lg font-semibold text-gray-800">Project Details</h2>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Project Title *</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Distributed Library Management System"
                className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Description</label>
              <textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                placeholder="Outline the scope, goals, and key deliverables for your team..."
                className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
              />
            </div>

            <div className="max-w-xs">
              <label className="flex items-center gap-1.5 text-sm font-medium text-gray-700 mb-1.5">
                <Calendar className="h-4 w-4 text-blue-600" />
                Target Deadline *
              </label>
              <input
                type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
                className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-sm"
                required
              />
            </div>
          </div>

          {/* Phases */}
          <div className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100 space-y-4">
            <h2 className="text-lg font-semibold text-gray-800 flex items-center gap-2">
              <Layers className="h-5 w-5 text-purple-600" />
              Project Phases
            </h2>
            <div className="flex flex-wrap gap-2">
              {phases.map((phase, idx) => (
                <div
                  key={phase}
                  className="inline-flex items-center gap-2 bg-blue-50 text-blue-800 border border-blue-200 px-3 py-1.5 rounded-full text-sm font-medium"
                >
                  <span className="text-xs text-blue-500 font-bold">{idx + 1}.</span>
                  {phase}
                  {phases.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setPhases((prev) => prev.filter((p) => p !== phase))}
                      className="text-blue-400 hover:text-red-500 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="flex gap-2 max-w-md">
              <input
                type="text"
                value={newPhase}
                onChange={(e) => setNewPhase(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddPhase())}
                placeholder="Add custom phase (e.g., Research)"
                className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
              <button
                type="button"
                onClick={handleAddPhase}
                className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-800 rounded-lg text-sm font-medium flex items-center gap-1"
              >
                <Plus className="h-4 w-4" /> Add
              </button>
            </div>
          </div>

          {/* Team Members */}
          <div className="bg-white rounded-2xl shadow-lg p-6 border border-gray-100 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-gray-800 flex items-center gap-2">
                <Users className="h-5 w-5 text-emerald-600" />
                Team Members
              </h2>
              <span className="text-xs text-gray-500">You ({user?.name}) are added automatically</span>
            </div>

            <div className="space-y-2">
              {members.map((m, idx) => (
                <div
                  key={`${m.email}-${idx}`}
                  className="flex items-center justify-between p-3 bg-slate-50 border border-slate-200 rounded-xl"
                >
                  <div>
                    <p className="text-sm font-semibold text-gray-800">{m.name}</p>
                    <p className="text-xs text-gray-500">
                      {m.email} • {m.role}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMembers((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-gray-400 hover:text-red-600 p-1.5"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2 border-t border-gray-100">
              <input
                type="text"
                value={memberDraft.name}
                onChange={(e) => setMemberDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="Full name"
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
              <input
                type="email"
                value={memberDraft.email}
                onChange={(e) => setMemberDraft((d) => ({ ...d, email: e.target.value }))}
                placeholder="student@university.edu"
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
              <input
                type="text"
                value={memberDraft.role}
                onChange={(e) => setMemberDraft((d) => ({ ...d, role: e.target.value }))}
                placeholder="Role (e.g., QA Tester)"
                className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
              <button
                type="button"
                onClick={handleAddMember}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-sm font-medium flex items-center justify-center gap-1.5 transition-colors"
              >
                <Plus className="h-4 w-4" /> Add Member
              </button>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-end gap-3">
            <Link
              to="/dashboard"
              className="px-5 py-2.5 border border-gray-300 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50 transition-colors"
            >
              Cancel
            </Link>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 bg-gradient-to-r from-blue-600 to-emerald-600 text-white rounded-lg text-sm font-semibold hover:from-blue-700 hover:to-emerald-700 transition-all shadow-lg disabled:opacity-50"
            >
              {isSubmitting ? 'Creating...' : 'Create Project'}
            </button>
          </div>
        </motion.form>
      </main>
    </div>
  );
};

export default CreateProject;
