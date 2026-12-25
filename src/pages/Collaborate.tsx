import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { useProject } from '../contexts/ProjectContext';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { api } from '../services/api';
import { speakText, stopSpeaking } from '../services/speechSynthesisService';
import { AINudge, ChatMessage, ProjectDocument, StickyNote, VoiceNote } from '../types';
import {
  ArrowLeft,
  MessageSquare,
  Users,
  Palette,
  Send,
  Mic,
  Square,
  Save,
  Trash2,
  Plus,
  Move,
  Edit3,
  Volume2,
  CheckCircle,
  Eye,
  Sparkles,
} from 'lucide-react';

const NOTE_COLORS: Array<{ id: StickyNote['color']; bg: string; dot: string }> = [
  { id: 'yellow', bg: 'bg-yellow-200 border-yellow-300', dot: 'bg-yellow-400' },
  { id: 'blue', bg: 'bg-blue-200 border-blue-300', dot: 'bg-blue-400' },
  { id: 'green', bg: 'bg-emerald-200 border-emerald-300', dot: 'bg-emerald-400' },
  { id: 'pink', bg: 'bg-pink-200 border-pink-300', dot: 'bg-pink-400' },
];

const Collaborate = () => {
  const { id } = useParams();
  const { projects } = useProject();
  const { user } = useAuth();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<'whiteboard' | 'chat' | 'realtime' | 'voice'>('whiteboard');

  // Whiteboard
  const [stickyNotes, setStickyNotes] = useState<StickyNote[]>([]);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  // Chat
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState('');
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Shared Document
  const [doc, setDoc] = useState<ProjectDocument | null>(null);
  const [docPreview, setDocPreview] = useState(false);
  const [isSavingDoc, setIsSavingDoc] = useState(false);

  // Voice notes & nudges
  const [voiceNotes, setVoiceNotes] = useState<VoiceNote[]>([]);
  const [nudges, setNudges] = useState<AINudge[]>([]);
  const [nudgeTarget, setNudgeTarget] = useState('');
  const [nudgeType, setNudgeType] = useState<AINudge['nudgeType']>('reminder');
  const [isRecording, setIsRecording] = useState(false);
  const [memoDraft, setMemoDraft] = useState({ title: '', transcript: '' });
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordStartRef = useRef<number>(0);

  const project = projects.find((p) => p.id === id);

  const loadAll = useCallback(async () => {
    if (!id) return;
    try {
      const [notesRes, chatRes, docRes, vnRes, nudgeRes] = await Promise.all([
        api.listNotes(id),
        api.listChat(id),
        api.getDocument(id),
        api.listVoiceNotes(id),
        api.listNudges(id),
      ]);
      setStickyNotes(notesRes.notes);
      setChatMessages(chatRes.messages);
      setDoc(docRes.document);
      setVoiceNotes(vnRes.voiceNotes);
      setNudges(nudgeRes.nudges);
    } catch {
      // ignore background error
    }
  }, [id]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (project && !nudgeTarget && project.members.length > 0) {
      setNudgeTarget(project.members[0].id);
    }
  }, [project, nudgeTarget]);

  // Live poll chat messages every 4 seconds when on chat tab
  useEffect(() => {
    if (activeTab !== 'chat' || !id) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await api.listChat(id);
        setChatMessages(res.messages);
      } catch {
        // ignore
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [activeTab, id]);

  useEffect(() => {
    if (activeTab === 'chat') {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages.length, activeTab]);

  useEffect(() => () => stopSpeaking(), []);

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

  // --- Whiteboard Handlers ---
  const handleAddNote = async () => {
    try {
      const { note } = await api.createNote(project.id, {
        x: Math.round(Math.random() * 340 + 40),
        y: Math.round(Math.random() * 260 + 40),
        content: 'Click to edit this note...',
        color: NOTE_COLORS[stickyNotes.length % NOTE_COLORS.length].id,
      });
      setStickyNotes((prev) => [...prev, note]);
      setEditingNoteId(note.id);
    } catch {
      showToast('Failed to add note', 'error');
    }
  };

  const handleUpdateNote = async (noteId: string, updates: Partial<StickyNote>) => {
    setStickyNotes((prev) => prev.map((n) => (n.id === noteId ? { ...n, ...updates } : n)));
    try {
      await api.updateNote(project.id, noteId, {
        x: updates.x,
        y: updates.y,
        content: updates.content,
        color: updates.color,
      });
    } catch {
      showToast('Failed to save note change', 'error');
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    setStickyNotes((prev) => prev.filter((n) => n.id !== noteId));
    try {
      await api.deleteNote(project.id, noteId);
    } catch {
      showToast('Failed to delete note', 'error');
    }
  };

  // --- Chat Handler ---
  const handleSendMessage = async () => {
    if (!chatDraft.trim()) return;
    const text = chatDraft.trim();
    setChatDraft('');
    try {
      const { message } = await api.sendChat(project.id, text);
      setChatMessages((prev) => [...prev, message]);
    } catch {
      showToast('Failed to send message', 'error');
      setChatDraft(text);
    }
  };

  // --- Document Handler ---
  const handleSaveDoc = async () => {
    if (!doc) return;
    setIsSavingDoc(true);
    try {
      const { document: saved } = await api.saveDocument(project.id, {
        title: doc.title,
        content: doc.content,
      });
      setDoc(saved);
      showToast('Document saved to PostgreSQL', 'success');
    } catch {
      showToast('Failed to save document', 'error');
    } finally {
      setIsSavingDoc(false);
    }
  };

  // --- Voice Recording ---
  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordChunksRef.current = [];
      recordStartRef.current = Date.now();
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordChunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordChunksRef.current, { type: 'audio/webm' });
        const duration = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const reader = new FileReader();
        reader.onloadend = async () => {
          const audioData = typeof reader.result === 'string' ? reader.result : null;
          try {
            const { voiceNote } = await api.createVoiceNote(project.id, {
              title: memoDraft.title.trim() || `Voice Note by ${user?.name?.split(' ')[0] || 'Member'}`,
              transcript: memoDraft.transcript.trim() || 'Recorded audio update.',
              durationSeconds: duration,
              audioData,
            });
            setVoiceNotes((prev) => [voiceNote, ...prev]);
            setMemoDraft({ title: '', transcript: '' });
            showToast('Voice note saved!', 'success');
          } catch {
            showToast('Failed to save voice note', 'error');
          }
        };
        reader.readAsDataURL(blob);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      showToast('Microphone unavailable — you can still save a text voice memo below.', 'info');
    }
  };

  const stopRecording = () => {
    mediaRecorderRef.current?.stop();
    setIsRecording(false);
  };

  const handleSaveTextMemo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memoDraft.title.trim() || !memoDraft.transcript.trim()) return;
    try {
      const { voiceNote } = await api.createVoiceNote(project.id, {
        title: memoDraft.title.trim(),
        transcript: memoDraft.transcript.trim(),
        durationSeconds: Math.max(5, Math.round(memoDraft.transcript.split(' ').length * 0.45)),
      });
      setVoiceNotes((prev) => [voiceNote, ...prev]);
      setMemoDraft({ title: '', transcript: '' });
      showToast('Voice memo saved (playable via speech synthesis)!', 'success');
    } catch {
      showToast('Failed to save memo', 'error');
    }
  };

  const handleDeleteVoiceNote = async (noteId: string) => {
    setVoiceNotes((prev) => prev.filter((n) => n.id !== noteId));
    try {
      await api.deleteVoiceNote(project.id, noteId);
    } catch {
      showToast('Failed to delete voice note', 'error');
    }
  };

  // --- Nudges ---
  const handleCreateNudge = async () => {
    const member = project.members.find((m) => m.id === nudgeTarget);
    if (!member) return;
    try {
      const { nudge } = await api.createNudge(project.id, {
        targetMemberId: member.id,
        targetMemberName: member.name,
        nudgeType,
      });
      setNudges((prev) => [nudge, ...prev]);
      showToast(`AI nudge sent to ${member.name}!`, 'success');
    } catch {
      showToast('Failed to generate nudge', 'error');
    }
  };

  const handleAckNudge = async (nudgeId: string) => {
    setNudges((prev) => prev.map((n) => (n.id === nudgeId ? { ...n, status: 'acknowledged' } : n)));
    try {
      await api.updateNudgeStatus(project.id, nudgeId, 'acknowledged');
    } catch {
      // ignore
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
              <h1 className="text-xl sm:text-2xl font-bold text-gray-800">Collaboration Space</h1>
              <p className="text-xs text-gray-500">{project.title}</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex -space-x-2">
              {project.members.slice(0, 5).map((member) => (
                <img
                  key={member.id}
                  src={member.avatar}
                  alt={member.name}
                  title={member.name}
                  className="h-8 w-8 rounded-full border-2 border-white shadow-sm bg-slate-100"
                />
              ))}
            </div>
            <span className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
              ● Synced to PostgreSQL
            </span>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Tabs */}
        <div className="flex flex-wrap gap-1.5 mb-6 bg-white p-1.5 rounded-xl border border-slate-200 shadow-sm w-fit">
          {(
            [
              { id: 'whiteboard', label: `Whiteboard (${stickyNotes.length})`, icon: <Palette className="h-4 w-4" /> },
              { id: 'chat', label: 'Team Chat', icon: <MessageSquare className="h-4 w-4" /> },
              { id: 'realtime', label: 'Shared Document', icon: <Edit3 className="h-4 w-4" /> },
              { id: 'voice', label: 'Voice Notes & Nudges', icon: <Mic className="h-4 w-4" /> },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-2 ${
                activeTab === tab.id
                  ? 'bg-gradient-to-r from-purple-600 to-pink-600 text-white shadow'
                  : 'text-gray-600 hover:bg-slate-100'
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        <motion.div key={activeTab} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }}>
          {/* Whiteboard */}
          {activeTab === 'whiteboard' && (
            <div className="bg-white rounded-2xl shadow-lg p-6 border border-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-5 pb-4 border-b border-gray-100">
                <div>
                  <h3 className="text-lg font-bold text-gray-800">Collaborative Whiteboard</h3>
                  <p className="text-xs text-gray-500">Drag notes, click text to edit, and pick colors — saved automatically.</p>
                </div>
                <button
                  onClick={handleAddNote}
                  className="bg-gradient-to-r from-amber-500 to-orange-500 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:from-amber-600 hover:to-orange-600 flex items-center gap-1.5 shadow"
                >
                  <Plus className="h-4 w-4" /> Add Sticky Note
                </button>
              </div>

              <div
                ref={canvasRef}
                className="relative bg-slate-50 rounded-xl border border-slate-200 overflow-hidden"
                style={{ height: '540px' }}
              >
                <div className="absolute inset-0 opacity-30 pointer-events-none">
                  <svg width="100%" height="100%">
                    <defs>
                      <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse">
                        <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#cbd5e1" strokeWidth="1" />
                      </pattern>
                    </defs>
                    <rect width="100%" height="100%" fill="url(#grid)" />
                  </svg>
                </div>

                {stickyNotes.map((note) => {
                  const palette = NOTE_COLORS.find((c) => c.id === note.color) || NOTE_COLORS[0];
                  return (
                    <motion.div
                      key={note.id}
                      initial={{ scale: 0.8, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      drag
                      dragConstraints={canvasRef}
                      dragMomentum={false}
                      onDragEnd={(_, info) => {
                        const nextX = Math.max(8, Math.round(note.x + info.offset.x));
                        const nextY = Math.max(8, Math.round(note.y + info.offset.y));
                        handleUpdateNote(note.id, { x: nextX, y: nextY });
                      }}
                      whileDrag={{ scale: 1.05, zIndex: 20 }}
                      style={{ left: note.x, top: note.y }}
                      className={`absolute w-52 min-h-[132px] p-3 rounded-xl border shadow-md cursor-move flex flex-col justify-between ${palette.bg}`}
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11px] font-semibold text-slate-700 truncate">{note.author}</span>
                        <button
                          onClick={() => handleDeleteNote(note.id)}
                          className="text-slate-500 hover:text-red-600 p-0.5"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {editingNoteId === note.id ? (
                        <textarea
                          autoFocus
                          value={note.content}
                          rows={3}
                          onChange={(e) =>
                            setStickyNotes((prev) =>
                              prev.map((n) => (n.id === note.id ? { ...n, content: e.target.value } : n))
                            )
                          }
                          onBlur={() => {
                            setEditingNoteId(null);
                            handleUpdateNote(note.id, { content: note.content });
                          }}
                          className="w-full text-xs bg-white/70 rounded p-1.5 text-slate-800 focus:outline-none focus:ring-1 focus:ring-slate-500 resize-none"
                        />
                      ) : (
                        <p
                          onClick={() => setEditingNoteId(note.id)}
                          className="text-xs text-slate-800 whitespace-pre-wrap cursor-text flex-1"
                        >
                          {note.content}
                        </p>
                      )}

                      <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-black/10">
                        <Move className="h-3 w-3 text-slate-500" />
                        <div className="flex gap-1">
                          {NOTE_COLORS.map((c) => (
                            <button
                              key={c.id}
                              onClick={() => handleUpdateNote(note.id, { color: c.id })}
                              className={`w-3.5 h-3.5 rounded-full ${c.dot} border border-white/80 ${
                                note.color === c.id ? 'ring-1 ring-slate-700' : ''
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                    </motion.div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Chat */}
          {activeTab === 'chat' && (
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
              <div className="bg-white rounded-2xl shadow-md p-5 border border-slate-100 h-fit">
                <h3 className="text-sm font-bold text-gray-800 mb-4 flex items-center gap-2 uppercase tracking-wide">
                  <Users className="h-4 w-4 text-purple-600" /> Team ({project.members.length})
                </h3>
                <div className="space-y-3">
                  {project.members.map((member) => (
                    <div key={member.id} className="flex items-center gap-3">
                      <img src={member.avatar} alt={member.name} className="h-9 w-9 rounded-full bg-slate-100" />
                      <div className="min-w-0">
                        <p className="font-semibold text-xs text-gray-800 truncate">{member.name}</p>
                        <p className="text-[11px] text-gray-500 truncate">{member.role}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-3 bg-white rounded-2xl shadow-md p-6 border border-slate-100 flex flex-col h-[560px]">
                <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100">
                  <h3 className="text-lg font-bold text-gray-800">Team Chat</h3>
                  <span className="text-xs text-emerald-600 font-medium">● Auto-refreshing</span>
                </div>

                <div className="flex-1 overflow-y-auto space-y-4 pr-2 mb-4">
                  {chatMessages.length === 0 ? (
                    <p className="text-sm text-gray-400 text-center py-12">No messages yet. Start the conversation!</p>
                  ) : (
                    chatMessages.map((msg) => {
                      const isMine = msg.userId === user?.id || msg.userName === user?.name;
                      return (
                        <div key={msg.id} className={`flex items-start gap-2.5 ${isMine ? 'flex-row-reverse' : ''}`}>
                          <img src={msg.userAvatar} alt={msg.userName} className="h-8 w-8 rounded-full bg-slate-100 shrink-0" />
                          <div className={`max-w-[75%] ${isMine ? 'items-end flex flex-col' : ''}`}>
                            <div className="flex items-center gap-2 mb-1">
                              <span className="text-xs font-semibold text-gray-700">{msg.userName}</span>
                              <span className="text-[10px] text-gray-400">
                                {new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </span>
                            </div>
                            <p
                              className={`text-sm rounded-2xl px-4 py-2.5 ${
                                isMine
                                  ? 'bg-gradient-to-r from-blue-600 to-emerald-600 text-white'
                                  : 'bg-slate-100 text-gray-800'
                              }`}
                            >
                              {msg.message}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={chatEndRef} />
                </div>

                <div className="flex items-center gap-2 pt-3 border-t border-slate-100">
                  <input
                    type="text"
                    value={chatDraft}
                    onChange={(e) => setChatDraft(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                    placeholder="Write a message to your team..."
                    className="flex-1 px-4 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-purple-500 focus:border-transparent"
                  />
                  <button
                    onClick={handleSendMessage}
                    className="bg-gradient-to-r from-blue-600 to-emerald-600 text-white p-2.5 rounded-xl hover:from-blue-700 hover:to-emerald-700 shadow"
                  >
                    <Send className="h-5 w-5" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Shared Document */}
          {activeTab === 'realtime' && doc && (
            <div className="bg-white rounded-2xl shadow-lg p-6 border border-slate-100 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
                <input
                  type="text"
                  value={doc.title}
                  onChange={(e) => setDoc({ ...doc, title: e.target.value })}
                  className="text-lg font-bold text-gray-800 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-blue-500 focus:outline-none flex-1 min-w-[200px]"
                />
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setDocPreview((v) => !v)}
                    className="px-3.5 py-2 border border-slate-300 text-slate-700 rounded-lg text-xs font-semibold hover:bg-slate-50 flex items-center gap-1.5"
                  >
                    <Eye className="h-4 w-4" />
                    {docPreview ? 'Edit' : 'Preview'}
                  </button>
                  <button
                    onClick={handleSaveDoc}
                    disabled={isSavingDoc}
                    className="px-4 py-2 bg-gradient-to-r from-blue-600 to-emerald-600 text-white rounded-lg text-xs font-semibold hover:from-blue-700 hover:to-emerald-700 flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Save className="h-4 w-4" />
                    {isSavingDoc ? 'Saving...' : 'Save Document'}
                  </button>
                </div>
              </div>

              {docPreview ? (
                <div className="min-h-[380px] p-5 bg-slate-50 rounded-xl border border-slate-200 whitespace-pre-wrap text-sm text-gray-800 leading-relaxed font-sans">
                  {doc.content}
                </div>
              ) : (
                <textarea
                  value={doc.content}
                  onChange={(e) => setDoc({ ...doc, content: e.target.value })}
                  className="w-full min-h-[380px] p-4 bg-slate-50 rounded-xl border border-slate-200 text-sm text-gray-800 font-mono leading-relaxed focus:ring-2 focus:ring-blue-500 focus:bg-white focus:outline-none"
                />
              )}

              <div className="text-xs text-gray-500 flex items-center justify-between">
                <span>Last updated by <strong>{doc.updatedBy}</strong></span>
                <span>{new Date(doc.updatedAt).toLocaleString()}</span>
              </div>
            </div>
          )}

          {/* Voice Notes & AI Nudges */}
          {activeTab === 'voice' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Voice Notes */}
              <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100 space-y-5">
                <h3 className="text-lg font-bold text-gray-800">Team Voice Notes</h3>

                <form onSubmit={handleSaveTextMemo} className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
                  <input
                    type="text"
                    value={memoDraft.title}
                    onChange={(e) => setMemoDraft((d) => ({ ...d, title: e.target.value }))}
                    placeholder="Note title (e.g., Sprint 4 Update)"
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
                  />
                  <textarea
                    rows={2}
                    value={memoDraft.transcript}
                    onChange={(e) => setMemoDraft((d) => ({ ...d, transcript: e.target.value }))}
                    placeholder="Optional transcript/summary (or save as a spoken text memo)..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-sm"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={isRecording ? stopRecording : startRecording}
                      className={`flex-1 py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 text-white ${
                        isRecording
                          ? 'bg-red-600 animate-pulse'
                          : 'bg-gradient-to-r from-red-500 to-pink-500 hover:from-red-600 hover:to-pink-600'
                      }`}
                    >
                      {isRecording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                      {isRecording ? 'Stop Recording' : 'Record Audio'}
                    </button>
                    <button
                      type="submit"
                      className="flex-1 py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-semibold"
                    >
                      Save Text Memo
                    </button>
                  </div>
                </form>

                <div className="space-y-3">
                  {voiceNotes.length === 0 ? (
                    <p className="text-sm text-gray-400 text-center py-6">No voice notes yet.</p>
                  ) : (
                    voiceNotes.map((vn) => {
                      const canDeleteVoice =
                        project.projectRole === 'professor' ||
                        project.projectRole === 'owner' ||
                        (vn.userId ? vn.userId === user?.id : vn.authorName === user?.name);
                      return (
                      <div key={vn.id} className="p-4 border border-slate-200 rounded-xl bg-white">
                        <div className="flex items-start justify-between gap-2 mb-1">
                          <div>
                            <h4 className="font-semibold text-sm text-gray-800">{vn.title}</h4>
                            <p className="text-xs text-gray-500">
                              {vn.authorName} • {vn.durationSeconds}s • {new Date(vn.createdAt).toLocaleDateString()}
                            </p>
                          </div>
                          {canDeleteVoice && (
                            <button
                              onClick={() => handleDeleteVoiceNote(vn.id)}
                              className="text-slate-400 hover:text-red-500 p-1"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        {vn.transcript && <p className="text-xs text-gray-600 mb-3">{vn.transcript}</p>}
                        {vn.audioData ? (
                          <audio controls src={vn.audioData} className="w-full h-8" />
                        ) : (
                          <button
                            onClick={() => speakText(`${vn.title}. ${vn.transcript}`)}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg"
                          >
                            <Volume2 className="h-3.5 w-3.5" /> Play with AI Voice
                          </button>
                        )}
                      </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* AI Nudges */}
              <div className="bg-white rounded-2xl shadow-md p-6 border border-slate-100 space-y-5">
                <h3 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                  <Sparkles className="h-5 w-5 text-purple-600" /> AI Nudges & Reminders
                </h3>

                {project.permissions?.canSendNudge ? (
                  <div className="p-4 bg-purple-50 rounded-xl border border-purple-200 space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={nudgeTarget}
                        onChange={(e) => setNudgeTarget(e.target.value)}
                        className="px-3 py-2 bg-white border border-purple-200 rounded-lg text-xs font-medium"
                      >
                        {project.members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={nudgeType}
                        onChange={(e) => setNudgeType(e.target.value as AINudge['nudgeType'])}
                        className="px-3 py-2 bg-white border border-purple-200 rounded-lg text-xs font-medium"
                      >
                        <option value="reminder">Gentle Reminder</option>
                        <option value="motivation">Motivation Boost</option>
                        <option value="workload_balance">Workload Balance</option>
                      </select>
                    </div>
                    <button
                      onClick={handleCreateNudge}
                      className="w-full py-2 bg-gradient-to-r from-purple-600 to-pink-600 hover:from-purple-700 hover:to-pink-700 text-white rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <Send className="h-3.5 w-3.5" /> Generate & Send Nudge
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-3">
                    Sending nudges is restricted to the project owner and professor. You can listen to or acknowledge nudges below.
                  </p>
                )}

                <div className="space-y-3">
                  {nudges.length === 0 ? (
                    <p className="text-sm text-gray-400 text-center py-6">No nudges sent yet.</p>
                  ) : (
                    nudges.map((n) => (
                      <div
                        key={n.id}
                        className={`p-4 rounded-xl border ${
                          n.nudgeType === 'reminder'
                            ? 'bg-purple-50/70 border-purple-200'
                            : n.nudgeType === 'workload_balance'
                            ? 'bg-blue-50/70 border-blue-200'
                            : 'bg-emerald-50/70 border-emerald-200'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span className="text-xs font-bold capitalize text-gray-800">
                            {n.nudgeType.replace('_', ' ')} → {n.targetMemberName}
                          </span>
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                              n.status === 'acknowledged'
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-white text-gray-600 border border-gray-200'
                            }`}
                          >
                            {n.status}
                          </span>
                        </div>
                        <p className="text-xs text-gray-700 leading-relaxed mb-3">{n.message}</p>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => speakText(n.message)}
                            className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 bg-white rounded-md border border-slate-200 hover:bg-slate-50"
                          >
                            <Volume2 className="h-3 w-3" /> Play Nudge
                          </button>
                          {n.status !== 'acknowledged' && (
                            <button
                              onClick={() => handleAckNudge(n.id)}
                              className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 text-emerald-700 hover:bg-emerald-100/70 rounded-md"
                            >
                              <CheckCircle className="h-3 w-3" /> Mark Read
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </motion.div>
      </main>
    </div>
  );
};

export default Collaborate;
