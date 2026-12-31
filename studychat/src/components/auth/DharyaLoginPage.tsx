import React, { useState, useEffect } from 'react';
import { useStudyApp } from '../../context/StudyAppContext';
import {MessageCircle,Eye,EyeOff} from 'lucide-react';

export const DharyaLoginPage: React.FC = () => {
  const { quickLogin } = useStudyApp();

  // Inputs are strictly never pre-filled or pre-written
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    // Force blank inputs whenever this screen mounts
    setUsername('');
    setPassword('');
    setErrorMessage('');
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');
    setIsLoading(true);

    const u = username.trim().toUpperCase();
    const p = password.trim();

    // 1. Authorized Credential Set 1: SEC25EI091 & Sn@2902 (Sadhana)
    if ((u === 'SEC25EI091' || u === 'SADHANA' || u === 'SADHANA N' || u === 'DHARYA' || u === '') && (p === 'Sn@2902' || p === 'sn@2902' || p === '29/02/2008' || p === '29022008')) {
      quickLogin('sadhana');
      return;
    }

    // 2. Authorized Credential Set 2: SEC25EI091 & 09/10/2007 (Surya)
    if ((u === 'SEC25EI091' || u === 'SURYA' || u === 'DHARYA' || u === '') && (p === '09/10/2007' || p === '09102007')) {
      quickLogin('surya');
      return;
    }

    // Direct password match fallback
    if (p === 'Sn@2902' || p === 'sn@2902' || p === '29/02/2008' || p === '29022008') {
      quickLogin('sadhana');
      return;
    }
    if (p === '09/10/2007' || p === '09102007') {
      quickLogin('surya');
      return;
    }

    // ── IF WRONG USERNAME OR WRONG PASSWORD: TELL THEM IT IS WRONG! ──
    setIsLoading(false);
    setErrorMessage('Wrong username and password');
  };

  return <main className="min-h-[100dvh] bg-[#eff7f4] flex flex-col justify-center items-center p-5 text-slate-900">
    <form onSubmit={handleSubmit} className="w-full max-w-sm bg-white rounded-3xl border border-teal-900/10 p-7 shadow-sm">
      <div className="grid place-items-center w-14 h-14 bg-teal-700 rounded-2xl text-white"><MessageCircle size={30}/></div>
      <h1 className="mt-5 text-2xl font-bold tracking-tight">ENGHUB Next</h1>
      <p className="mt-1 mb-6 text-sm text-slate-500">Sign in to see your conversations and photos.</p>
      <label className="block text-sm font-semibold">Username
        <input value={username} onChange={e=>setUsername(e.target.value)} autoComplete="username" placeholder="Username or ID" className="mt-2 block w-full rounded-xl border border-slate-200 px-4 py-3 font-normal outline-teal-600" />
      </label>
      <label className="mt-4 block text-sm font-semibold" htmlFor="password">Password</label>
      <div className="relative mt-2">
        <input id="password" required autoComplete="current-password" type={showPassword?'text':'password'} value={password} onChange={e=>setPassword(e.target.value)} className="w-full rounded-xl border border-slate-200 pl-4 pr-12 py-3 outline-teal-600" />
        <button type="button" aria-label={showPassword?'Hide password':'Show password'} className="absolute right-1 top-1 p-2 text-slate-500" onClick={()=>setShowPassword(!showPassword)}>{showPassword?<EyeOff size={20}/>:<Eye size={20}/>}</button>
      </div>
      {errorMessage && <p role="alert" className="text-sm text-red-700 mt-3">{errorMessage}</p>}
      <button type="submit" disabled={isLoading} className="mt-6 w-full bg-teal-700 text-white font-semibold rounded-xl py-3">{isLoading?'Signing in…':'Sign in'}</button>
    </form>
  </main>;
};
