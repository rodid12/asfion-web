// Contexto de auth para el dashboard.
//
// Wrappea la app entera: muestra LoginPage si no hay sesión, o el children
// (Dashboard) si la hay. Persistencia automática del SDK de Supabase via
// localStorage — el usuario no se reloguea entre reloads.
//
// Acceso al usuario actual desde cualquier componente con useAuth().

import React, { createContext, useContext, useEffect, useState } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from './supabase';

export interface ClienteLecturaDashboard {
  id: string;
  nombre: string;
  modulos_habilitados: string[];
}

const SIN_CLIENTES_LECTURA: ClienteLecturaDashboard[] = [];

interface AuthState {
  clientesLecturaDashboard: ClienteLecturaDashboard[];
  clientesAdminAsignados: ClienteLecturaDashboard[];
  user: User | null;
  session: Session | null;
  loading: boolean;
  accessError: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [clientesLecturaDashboard, setClientesLecturaDashboard] =
    useState<ClienteLecturaDashboard[]>(SIN_CLIENTES_LECTURA);
  const [clientesAdminAsignados, setClientesAdminAsignados] =
    useState<ClienteLecturaDashboard[]>(SIN_CLIENTES_LECTURA);
  const [candidateSession, setCandidateSession] = useState<Session | null | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState<string | null>(null);

  useEffect(() => {
    // Restore session inicial
    supabase.auth.getSession().then(({ data }) => setCandidateSession(data.session));

    // Reaccionar a login/logout en cualquier tab
    const { data: sub } = supabase.auth.onAuthStateChange((_event, sess) => {
      setCandidateSession(sess);
    });
    return () => { sub.subscription.unsubscribe(); };
  }, []);

  // Google autentica la identidad. Autorizamos un perfil normal de usuarios
  // o, sin un perfil de app, la membresía de consulta devuelta por Supabase.
  useEffect(() => {
    if (candidateSession === undefined) return;
    let cancelled = false;

    const validate = async () => {
      setLoading(true);
      if (!candidateSession?.user.email) {
        if (!cancelled) {
          setSession(null);
          setClientesLecturaDashboard(SIN_CLIENTES_LECTURA);
          setClientesAdminAsignados(SIN_CLIENTES_LECTURA);
          setLoading(false);
        }
        return;
      }

      const email = candidateSession.user.email.trim().toLowerCase();
      const { data, error } = await supabase
        .from('usuarios')
        .select('email')
        .eq('email', email)
        .maybeSingle();

      if (cancelled) return;
      let clientesLectura = SIN_CLIENTES_LECTURA;
      let clientesAdmin = SIN_CLIENTES_LECTURA;
      if (!error && !data) {
        const asignados = await supabase.rpc('clientes_administrados_asignados');
        if (cancelled) return;
        if (!asignados.error && Array.isArray(asignados.data)) {
          clientesAdmin = asignados.data as ClienteLecturaDashboard[];
        }
        if (!clientesAdmin.length) {
          const lectura = await supabase.rpc('dashboard_clientes_lectura');
          if (cancelled) return;
          if (!lectura.error && Array.isArray(lectura.data)) {
            clientesLectura = lectura.data as ClienteLecturaDashboard[];
          }
        }
      }
      if (error || (!data && !clientesLectura.length && !clientesAdmin.length)) {
        setClientesAdminAsignados(SIN_CLIENTES_LECTURA);
        setClientesLecturaDashboard(SIN_CLIENTES_LECTURA);
        setSession(null);
        setAccessError(`La cuenta ${email} no está autorizada para usar ASFION.`);
        setLoading(false);
        await supabase.auth.signOut();
        return;
      }

      setAccessError(null);
      setClientesLecturaDashboard(clientesLectura);
      setClientesAdminAsignados(clientesAdmin);
      setSession(candidateSession);
      setLoading(false);
    };

    void validate();
    return () => { cancelled = true; };
  }, [candidateSession]);

  const signIn = async (email: string, password: string) => {
    setAccessError(null);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  };

  const signInWithGoogle = async () => {
    setAccessError(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
        // Evita que Google reutilice automáticamente la última cuenta del
        // navegador. Es importante cuando una persona administra más de un
        // Gmail: siempre debe poder elegir el email autorizado en ASFION.
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) throw error;
  };

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  const value: AuthState = {
    clientesLecturaDashboard,
    clientesAdminAsignados,
    user: session?.user ?? null,
    session,
    loading,
    accessError,
    signIn,
    signInWithGoogle,
    signOut,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth: falta <AuthProvider>');
  return ctx;
}
