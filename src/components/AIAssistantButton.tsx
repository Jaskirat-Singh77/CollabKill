import React, { useState } from 'react';
import { motion } from 'framer-motion';
import AIVideoAgent from './AIVideoAgent';
import VoiceAssistant from './VoiceAssistant';
import { Project } from '../types';
import { Video, Headphones, MessageSquare, ChevronUp } from 'lucide-react';

interface AIAssistantButtonProps {
  projectData?: Project;
  context?: string;
}

const AIAssistantButton: React.FC<AIAssistantButtonProps> = ({ projectData, context = 'general' }) => {
  const [showMenu, setShowMenu] = useState(false);
  const [showVideoAgent, setShowVideoAgent] = useState(false);
  const [showVoiceAssistant, setShowVoiceAssistant] = useState(false);

  const options = [
    {
      id: 'video',
      label: 'AI Briefing Agent',
      description: 'Animated presenter with live project context',
      icon: <Video className="h-5 w-5" />,
      color: 'from-purple-600 to-pink-600',
      onClick: () => {
        setShowVideoAgent(true);
        setShowMenu(false);
      },
    },
    {
      id: 'voice',
      label: 'Voice Assistant',
      description: 'Speak or type questions backed by PostgreSQL',
      icon: <Headphones className="h-5 w-5" />,
      color: 'from-emerald-600 to-blue-600',
      onClick: () => {
        setShowVoiceAssistant(true);
        setShowMenu(false);
      },
    },
  ];

  return (
    <>
      <div className="fixed bottom-6 right-6 z-40">
        {showMenu && (
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            className="mb-3 space-y-2.5"
          >
            {options.map((opt) => (
              <button
                key={opt.id}
                onClick={opt.onClick}
                className={`flex items-center space-x-3 bg-gradient-to-r ${opt.color} text-white px-4 py-3 rounded-xl shadow-lg hover:shadow-xl transition-all w-full text-left`}
              >
                <div className="bg-white/20 p-2 rounded-lg">{opt.icon}</div>
                <div>
                  <p className="font-semibold text-sm">{opt.label}</p>
                  <p className="text-xs opacity-90">{opt.description}</p>
                </div>
              </button>
            ))}
          </motion.div>
        )}

        <motion.button
          onClick={() => setShowMenu((v) => !v)}
          className="bg-gradient-to-r from-indigo-600 to-purple-600 text-white p-4 rounded-full shadow-lg hover:shadow-xl transition-all relative"
          whileHover={{ scale: 1.08 }}
          whileTap={{ scale: 0.94 }}
          aria-label="Open AI Assistant"
        >
          {showMenu ? <ChevronUp className="h-6 w-6" /> : <MessageSquare className="h-6 w-6" />}
        </motion.button>
      </div>

      <AIVideoAgent
        isOpen={showVideoAgent}
        onClose={() => setShowVideoAgent(false)}
        context={context}
        projectData={projectData}
      />

      <VoiceAssistant
        isOpen={showVoiceAssistant}
        onClose={() => setShowVoiceAssistant(false)}
        context={context}
        projectData={projectData}
      />
    </>
  );
};

export default AIAssistantButton;
