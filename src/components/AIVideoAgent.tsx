import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { api } from '../services/api';
import { speakText, stopSpeaking } from '../services/speechSynthesisService';
import { Project } from '../types';
import { Video, X, Send, Sparkles, Volume2, Loader, BarChart3, CheckCircle } from 'lucide-react';

interface AIVideoAgentProps {
  isOpen: boolean;
  onClose: () => void;
  context?: string;
  projectData?: Project;
}

const AIVideoAgent: React.FC<AIVideoAgentProps> = ({ isOpen, onClose, projectData }) => {
  const [messages, setMessages] = useState<Array<{ id: string; type: 'user' | 'ai'; content: string }>>([]);
  const [draft, setDraft] = useState('');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen && messages.length === 0) {
      setMessages([
        {
          id: 'welcome',
          type: 'ai',
          content: projectData
            ? `Hello! I'm your CollabKill AI Briefing Agent for "${projectData.title}". I can summarize live progress, highlight imbalances, or suggest who to nudge.`
            : "Hello! I'm your CollabKill AI Briefing Agent. Ask me for a quick briefing on your active projects, team contributions, or upcoming deadlines.",
        },
      ]);
    }
    if (!isOpen) stopSpeaking();
  }, [isOpen, projectData]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const askAgent = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setDraft('');
    setMessages((prev) => [...prev, { id: `${Date.now()}-u`, type: 'user', content: trimmed }]);
    setIsSpeaking(true);
    try {
      const { reply } = await api.askAssistant(trimmed, projectData?.id);
      setMessages((prev) => [...prev, { id: `${Date.now()}-a`, type: 'ai', content: reply }]);
      await speakText(reply, { onEnd: () => setIsSpeaking(false) });
    } catch {
      setIsSpeaking(false);
    }
  };

  if (!isOpen) return null;

  const totalTasks = projectData?.tasks.length || 0;
  const doneTasks = projectData?.tasks.filter((t) => t.status === 'completed').length || 0;
  const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ scale: 0.92, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          exit={{ scale: 0.92, opacity: 0 }}
          onClick={(e) => e.stopPropagation()}
          className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl h-[78vh] flex flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between p-5 bg-gradient-to-r from-purple-600 to-pink-600 text-white">
            <div className="flex items-center gap-3">
              <div className="bg-white/20 p-2 rounded-xl">
                <Video className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-bold text-lg">AI Briefing Agent</h2>
                <p className="text-xs text-white/85">Animated avatar presenter + live PostgreSQL context</p>
              </div>
            </div>
            <button onClick={onClose} className="p-2 rounded-lg hover:bg-white/20">
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
            {/* Animated Presenter Stage */}
            <div className="flex-1 bg-gradient-to-br from-slate-900 via-purple-950 to-slate-900 text-white p-8 flex flex-col items-center justify-center text-center">
              <motion.div
                animate={isSpeaking ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                transition={{ repeat: isSpeaking ? Infinity : 0, duration: 1.1 }}
                className="relative w-32 h-32 rounded-full bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center shadow-2xl mb-6"
              >
                <Sparkles className="h-14 w-14 text-white" />
                {isSpeaking && (
                  <span className="absolute inset-0 rounded-full border-4 border-pink-300/60 animate-ping" />
                )}
              </motion.div>

              <h3 className="text-xl font-bold mb-1">
                {projectData ? projectData.title : 'CollabKill AI Host'}
              </h3>
              <p className="text-xs text-purple-200 mb-6">
                {isSpeaking ? 'Speaking live briefing...' : 'Ready to present your project status'}
              </p>

              {projectData && (
                <div className="grid grid-cols-2 gap-3 w-full max-w-xs">
                  <div className="bg-white/10 backdrop-blur-sm rounded-xl p-3">
                    <BarChart3 className="h-4 w-4 text-purple-300 mx-auto mb-1" />
                    <p className="text-lg font-bold">{pct}%</p>
                    <p className="text-[10px] text-purple-200">Progress</p>
                  </div>
                  <div className="bg-white/10 backdrop-blur-sm rounded-xl p-3">
                    <CheckCircle className="h-4 w-4 text-emerald-300 mx-auto mb-1" />
                    <p className="text-lg font-bold">
                      {doneTasks}/{totalTasks}
                    </p>
                    <p className="text-[10px] text-purple-200">Tasks Done</p>
                  </div>
                </div>
              )}
            </div>

            {/* Chat panel */}
            <div className="w-full md:w-96 border-l border-slate-200 flex flex-col bg-white">
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {messages.map((m) => (
                  <div key={m.id} className={`flex ${m.type === 'user' ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm ${
                        m.type === 'user' ? 'bg-purple-600 text-white' : 'bg-slate-100 text-slate-800'
                      }`}
                    >
                      <p>{m.content}</p>
                      {m.type === 'ai' && (
                        <button
                          onClick={() => speakText(m.content)}
                          className="mt-1 inline-flex items-center gap-1 text-[11px] text-purple-700 font-medium hover:underline"
                        >
                          <Volume2 className="h-3 w-3" /> Speak
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {isSpeaking && (
                  <div className="flex items-center gap-1.5 text-xs text-purple-600">
                    <Loader className="h-3.5 w-3.5 animate-spin" /> Presenting...
                  </div>
                )}
                <div ref={endRef} />
              </div>
              <div className="p-3 border-t border-slate-200 flex items-center gap-2">
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && askAgent(draft)}
                  placeholder="Ask for a briefing..."
                  className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-purple-500"
                />
                <button
                  onClick={() => askAgent(draft)}
                  className="p-2 bg-purple-600 hover:bg-purple-700 text-white rounded-lg"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

export default AIVideoAgent;
