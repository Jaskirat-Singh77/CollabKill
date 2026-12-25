import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { api } from '../services/api';
import { speakText, stopSpeaking } from '../services/speechSynthesisService';
import { SpeechRecognitionService } from '../services/speechRecognitionService';
import { Project } from '../types';
import { Mic, MicOff, Volume2, VolumeX, X, Loader, Send, Headphones } from 'lucide-react';

interface VoiceAssistantProps {
  isOpen: boolean;
  onClose: () => void;
  context?: string;
  projectData?: Project;
}

const QUICK_PROMPTS = [
  'Project progress?',
  'Who is contributing fairly?',
  'Any overdue tasks?',
  'Who should I nudge?',
];

const VoiceAssistant: React.FC<VoiceAssistantProps> = ({ isOpen, onClose, projectData }) => {
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [draft, setDraft] = useState('');
  const [transcript, setTranscript] = useState('');
  const [messages, setMessages] = useState<Array<{ id: string; type: 'user' | 'ai'; content: string; timestamp: Date }>>([]);
  const [error, setError] = useState<string | null>(null);

  const speechRecognition = useRef(new SpeechRecognitionService());
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen && messages.length === 0) {
      setMessages([
        {
          id: 'welcome',
          type: 'ai',
          content: projectData
            ? `Hi! I'm connected to live PostgreSQL data for "${projectData.title}". Speak or type a question about progress, fairness, overdue tasks, or nudges.`
            : "Hi! I'm your CollabKill AI Assistant connected to your live database. Ask me about project progress, team contributions, or overdue tasks!",
          timestamp: new Date(),
        },
      ]);
    }
    if (!isOpen) {
      stopSpeaking();
      speechRecognition.current.stopListening();
      setIsListening(false);
    }
  }, [isOpen, projectData]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, transcript]);

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setError(null);
    setDraft('');
    setMessages((prev) => [...prev, { id: `${Date.now()}-u`, type: 'user', content: trimmed, timestamp: new Date() }]);

    try {
      setIsSpeaking(true);
      const { reply } = await api.askAssistant(trimmed, projectData?.id);
      setMessages((prev) => [...prev, { id: `${Date.now()}-a`, type: 'ai', content: reply, timestamp: new Date() }]);
      if (autoSpeak) {
        await speakText(reply, { onEnd: () => setIsSpeaking(false) });
      } else {
        setIsSpeaking(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assistant error');
      setIsSpeaking(false);
    }
  };

  const toggleListening = () => {
    if (isListening) {
      speechRecognition.current.stopListening();
      setIsListening(false);
      return;
    }
    if (!speechRecognition.current.isSupported()) {
      setError('Speech recognition is not supported in this browser. You can type your question below.');
      return;
    }
    const ok = speechRecognition.current.startListening({
      onResult: (res) => {
        setTranscript(res.transcript);
        if (res.isFinal && res.transcript.trim()) {
          sendMessage(res.transcript.trim());
          setTranscript('');
        }
      },
      onError: (err) => {
        setError(`Mic error: ${err}`);
        setIsListening(false);
      },
      onEnd: () => setIsListening(false),
    });
    if (ok) {
      setIsListening(true);
      setError(null);
    }
  };

  if (!isOpen) return null;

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
          className="bg-white rounded-2xl shadow-2xl w-full max-w-xl h-[75vh] flex flex-col overflow-hidden"
        >
          <div className="flex items-center justify-between p-5 border-b border-gray-100 bg-gradient-to-r from-emerald-600 to-blue-600 text-white">
            <div className="flex items-center gap-3">
              <div className="bg-white/20 p-2 rounded-xl">
                <Headphones className="h-5 w-5" />
              </div>
              <div>
                <h2 className="font-bold text-lg">AI Voice Assistant</h2>
                <p className="text-xs text-white/85">Live PostgreSQL Analytics • Browser Voice Ready</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  if (autoSpeak) stopSpeaking();
                  setAutoSpeak((v) => !v);
                }}
                title={autoSpeak ? 'Mute auto-speech' : 'Enable auto-speech'}
                className="p-2 rounded-lg bg-white/15 hover:bg-white/25 transition-colors"
              >
                {autoSpeak ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              </button>
              <button onClick={onClose} className="p-2 rounded-lg hover:bg-white/20 transition-colors">
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 p-4 overflow-y-auto space-y-3 bg-slate-50">
            {messages.map((m) => (
              <div key={m.id} className={`flex ${m.type === 'user' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm shadow-sm ${
                    m.type === 'user' ? 'bg-blue-600 text-white' : 'bg-white text-gray-800 border border-slate-200'
                  }`}
                >
                  <p className="leading-relaxed">{m.content}</p>
                  {m.type === 'ai' && (
                    <button
                      onClick={() => speakText(m.content)}
                      className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline font-medium"
                    >
                      <Volume2 className="h-3 w-3" /> Replay
                    </button>
                  )}
                </div>
              </div>
            ))}
            {transcript && (
              <div className="flex justify-end">
                <div className="bg-blue-100 text-blue-800 rounded-2xl px-4 py-2 text-xs italic">{transcript}...</div>
              </div>
            )}
            {isSpeaking && (
              <div className="flex items-center gap-2 text-xs text-emerald-700">
                <Loader className="h-3.5 w-3.5 animate-spin" /> Responding...
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Quick prompts */}
          <div className="px-4 py-2 bg-white border-t border-slate-100 flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                onClick={() => sendMessage(q)}
                className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-100 hover:bg-blue-100 text-slate-700 hover:text-blue-700 transition-colors"
              >
                {q}
              </button>
            ))}
          </div>

          <div className="p-4 border-t border-slate-200 bg-white space-y-2">
            {error && <p className="text-xs text-red-600">{error}</p>}
            <div className="flex items-center gap-2">
              <button
                onClick={toggleListening}
                className={`p-2.5 rounded-xl text-white transition-all shrink-0 ${
                  isListening ? 'bg-red-600 animate-pulse' : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
                title="Toggle voice input"
              >
                {isListening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && sendMessage(draft)}
                placeholder="Ask about progress, fairness, or tasks..."
                className="flex-1 px-3.5 py-2.5 border border-gray-300 rounded-xl text-sm focus:ring-2 focus:ring-emerald-500"
              />
              <button
                onClick={() => sendMessage(draft)}
                className="p-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shrink-0"
              >
                <Send className="h-5 w-5" />
              </button>
            </div>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};

export default VoiceAssistant;
