import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { Target, Mail, Lock, User, GraduationCap, Users, Sparkles, Database } from 'lucide-react';

const AuthPage = () => {
  const [isLogin, setIsLogin] = useState(true);
  const [formData, setFormData] = useState({
    email: '',
    password: '',
    name: '',
    role: 'student' as 'student' | 'professor',
    professorCode: '',
  });
  const [error, setError] = useState('');

  const { user, login, signup, isLoading } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    if (user) {
      navigate('/dashboard', { replace: true });
    }
  }, [user, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    try {
      if (isLogin) {
        await login(formData.email, formData.password);
        showToast('Welcome back to CollabKill!', 'success');
      } else {
        await signup(
          formData.email,
          formData.password,
          formData.name,
          formData.role,
          formData.role === 'professor' ? formData.professorCode : undefined
        );
        showToast('Account created successfully!', 'success');
      }
      navigate('/dashboard');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Authentication failed. Please try again.';
      setError(msg);
    }
  };

  const handleDemoLogin = async (role: 'student' | 'professor') => {
    setError('');
    const email = role === 'student' ? 'alice@university.edu' : 'prof.miller@university.edu';
    try {
      await login(email, 'password123');
      showToast(
        role === 'student' ? 'Signed in as Demo Student (Alice Johnson)' : 'Signed in as Demo Professor (Prof. Miller)',
        'success'
      );
      navigate('/dashboard');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Demo login failed.');
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-emerald-50 flex items-center justify-center p-4">
      <motion.div
        className="bg-white rounded-2xl shadow-2xl p-8 w-full max-w-md border border-slate-100"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
      >
        {/* Header */}
        <div className="text-center mb-6">
          <Link to="/" className="inline-flex items-center justify-center space-x-2 mb-5">
            <div className="bg-gradient-to-r from-blue-600 to-emerald-600 p-2 rounded-lg">
              <Target className="h-7 w-7 text-white" />
            </div>
            <span className="text-2xl font-bold bg-gradient-to-r from-blue-600 to-emerald-600 bg-clip-text text-transparent">
              CollabKill
            </span>
          </Link>

          <h1 className="text-2xl font-bold text-gray-800 mb-1">
            {isLogin ? 'Welcome Back' : 'Create Your Account'}
          </h1>
          <p className="text-sm text-gray-600">
            {isLogin ? 'Sign in to manage projects and track contributions' : 'Start collaborating fairly with your team'}
          </p>
        </div>

        {/* Instant Demo Access */}
        <div className="mb-6 p-4 bg-gradient-to-r from-blue-50 to-emerald-50 rounded-xl border border-blue-100">
          <div className="flex items-center justify-between mb-2.5">
            <span className="text-xs font-semibold text-blue-800 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5" />
              Quick Demo Access
            </span>
            <span className="text-[11px] text-emerald-700 flex items-center gap-1 font-medium">
              <Database className="h-3 w-3" /> PostgreSQL Ready
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isLoading}
              onClick={() => handleDemoLogin('student')}
              className="flex items-center justify-center gap-1.5 px-3 py-2 bg-white border border-blue-200 text-blue-700 rounded-lg text-xs font-semibold hover:bg-blue-600 hover:text-white transition-all shadow-sm disabled:opacity-50"
            >
              <Users className="h-3.5 w-3.5" />
              Student Demo
            </button>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => handleDemoLogin('professor')}
              className="flex items-center justify-center gap-1.5 px-3 py-2 bg-white border border-emerald-200 text-emerald-700 rounded-lg text-xs font-semibold hover:bg-emerald-600 hover:text-white transition-all shadow-sm disabled:opacity-50"
            >
              <GraduationCap className="h-3.5 w-3.5" />
              Professor Demo
            </button>
          </div>
        </div>

        {/* Divider */}
        <div className="relative flex py-1 items-center mb-5">
          <div className="flex-grow border-t border-gray-200"></div>
          <span className="flex-shrink mx-3 text-xs text-gray-400 uppercase tracking-wider">or with email</span>
          <div className="flex-grow border-t border-gray-200"></div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {!isLogin && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              transition={{ duration: 0.25 }}
            >
              <label className="flex items-center space-x-2 text-sm font-medium text-gray-700 mb-1.5">
                <User className="h-4 w-4" />
                <span>Full Name</span>
              </label>
              <input
                type="text"
                name="name"
                value={formData.name}
                onChange={handleInputChange}
                className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all text-sm"
                placeholder="Enter your full name"
                required={!isLogin}
              />
            </motion.div>
          )}

          <div>
            <label className="flex items-center space-x-2 text-sm font-medium text-gray-700 mb-1.5">
              <Mail className="h-4 w-4" />
              <span>Email Address</span>
            </label>
            <input
              type="email"
              name="email"
              value={formData.email}
              onChange={handleInputChange}
              className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all text-sm"
              placeholder="alice@university.edu"
              required
            />
          </div>

          <div>
            <label className="flex items-center space-x-2 text-sm font-medium text-gray-700 mb-1.5">
              <Lock className="h-4 w-4" />
              <span>Password</span>
            </label>
            <input
              type="password"
              name="password"
              value={formData.password}
              onChange={handleInputChange}
              className="w-full px-4 py-2.5 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all text-sm"
              placeholder={isLogin ? 'Enter your password' : 'Minimum 8 characters'}
              minLength={isLogin ? 1 : 8}
              required
            />
          </div>

          {/* Role Selection (shown on signup) */}
          {!isLogin && (
            <div className="space-y-3">
              <div>
                <label className="text-sm font-medium text-gray-700 mb-2 block">Select Your Role</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, role: 'student' })}
                    className={`p-3 border-2 rounded-lg transition-all flex items-center justify-center gap-2 ${
                      formData.role === 'student'
                        ? 'border-blue-500 bg-blue-50 text-blue-700'
                        : 'border-gray-200 hover:border-gray-300 text-gray-600'
                    }`}
                  >
                    <Users className="h-4 w-4" />
                    <span className="text-sm font-medium">Student</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, role: 'professor' })}
                    className={`p-3 border-2 rounded-lg transition-all flex items-center justify-center gap-2 ${
                      formData.role === 'professor'
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                        : 'border-gray-200 hover:border-gray-300 text-gray-600'
                    }`}
                  >
                    <GraduationCap className="h-4 w-4" />
                    <span className="text-sm font-medium">Professor</span>
                  </button>
                </div>
              </div>
              {formData.role === 'professor' && (
                <div>
                  <label className="block text-xs font-medium text-gray-700 mb-1">
                    Professor Access Code
                  </label>
                  <input
                    type="password"
                    name="professorCode"
                    value={formData.professorCode}
                    onChange={handleInputChange}
                    className="w-full px-3.5 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-emerald-500 text-sm"
                    placeholder="Required for faculty accounts"
                    required
                  />
                  <p className="text-[11px] text-gray-500 mt-1">
                    Protects faculty privileges. You can also click Professor Demo above.
                  </p>
                </div>
              )}
            </div>
          )}

          {error && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              className="text-red-600 text-sm text-center bg-red-50 border border-red-200 p-2.5 rounded-lg"
            >
              {error}
            </motion.div>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full bg-gradient-to-r from-blue-600 to-emerald-600 text-white py-2.5 rounded-lg font-semibold hover:from-blue-700 hover:to-emerald-700 transition-all shadow-lg hover:shadow-xl disabled:opacity-50 disabled:cursor-not-allowed text-sm"
          >
            {isLoading ? 'Please wait...' : isLogin ? 'Sign In' : 'Create Account'}
          </button>
        </form>

        {/* Toggle Form */}
        <div className="mt-6 text-center text-sm">
          <span className="text-gray-600">
            {isLogin ? "Don't have an account? " : 'Already have an account? '}
          </span>
          <button
            type="button"
            onClick={() => {
              setIsLogin(!isLogin);
              setError('');
            }}
            className="text-blue-600 font-semibold hover:text-blue-700 transition-colors"
          >
            {isLogin ? 'Sign Up' : 'Sign In'}
          </button>
        </div>
      </motion.div>
    </div>
  );
};

export default AuthPage;
