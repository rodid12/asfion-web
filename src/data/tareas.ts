import type { RealtimeChannel } from '@supabase/supabase-js';
import { setAdminClienteRequestScope, supabase } from '@/lib/supabase';

export type TareaEstado = 'pendiente' | 'completada' | 'no_completada';
export type TareaRol = 'administrador' | 'moderador' | 'operario';

export interface Tarea {
  id: string;
  clienteId: string;
  fecha: string;
  asignadoEmail: string;
  realizadaPorId?: string;
  realizadaPorNombre?: string;
  descripcion: string;
  estado: TareaEstado;
  observacionesAdmin: string | null;
  observacionesOperario: string | null;
  asignadaPor: string;
  respondidaAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TareaUsuario {
  email: string;
  nombre: string | null;
  apellido: string | null;
  rol: TareaRol;
}

export interface TareaPersonal {
  id: string;
  nombre: string;
  campo_id: string;
}

export interface TareaHistorial {
  id: number;
  tareaId: string;
  accion: 'creada' | 'modificada' | 'resultado_informado' | 'eliminada';
  actorEmail: string;
  antes: Record<string, unknown> | null;
  despues: Record<string, unknown> | null;
  createdAt: string;
}

interface TareaRow {
  id: string;
  cliente_id: string;
  fecha: string;
  asignado_email: string;
  realizada_por_personal_id?: string | null;
  realizada_por_nombre?: string | null;
  descripcion: string;
  estado: TareaEstado;
  observaciones_admin: string | null;
  observaciones_operario: string | null;
  asignada_por: string;
  respondida_at: string | null;
  created_at: string;
  updated_at: string;
}

function scope(clienteId?: string): void {
  setAdminClienteRequestScope(clienteId ?? null);
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function mapTarea(row: TareaRow): Tarea {
  return {
    id: row.id,
    clienteId: row.cliente_id,
    fecha: row.fecha,
    asignadoEmail: row.asignado_email,
    realizadaPorId: row.realizada_por_personal_id ?? undefined,
    realizadaPorNombre: row.realizada_por_nombre ?? undefined,
    descripcion: row.descripcion,
    estado: row.estado,
    observacionesAdmin: row.observaciones_admin,
    observacionesOperario: row.observaciones_operario,
    asignadaPor: row.asignada_por,
    respondidaAt: row.respondida_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function fetchPerfilTareas(
  email: string,
  isSuperAdmin: boolean,
  clienteId?: string,
): Promise<TareaUsuario> {
  if (isSuperAdmin) {
    return { email: normalizeEmail(email), nombre: 'Super', apellido: 'Admin', rol: 'administrador' };
  }
  scope(clienteId);
  const { data, error } = await supabase
    .from('usuarios')
    .select('email, nombre, apellido, rol')
    .eq('email', normalizeEmail(email))
    .maybeSingle();
  if (error) throw new Error(`fetchPerfilTareas: ${error.message}`);
  if (!data) throw new Error('No se encontró el perfil autorizado para este módulo.');
  return data as TareaUsuario;
}

export async function fetchTareas(clienteId?: string): Promise<Tarea[]> {
  scope(clienteId);
  let query = supabase
    .from('tareas')
    .select('*')
    .is('deleted_at', null);
  if (clienteId) query = query.eq('cliente_id', clienteId);
  const { data, error } = await query.order('fecha', { ascending: false }).order('created_at', { ascending: false });
  if (error) throw new Error(`fetchTareas: ${error.message}`);
  return ((data ?? []) as TareaRow[]).map(mapTarea);
}

export async function fetchOperariosTareas(clienteId?: string): Promise<TareaUsuario[]> {
  scope(clienteId);
  let query = supabase
    .from('usuarios')
    .select('email, nombre, apellido, rol')
    .eq('rol', 'operario');
  if (clienteId) query = query.eq('cliente_id', clienteId);
  const { data, error } = await query.order('nombre').order('apellido').order('email');
  if (error) throw new Error(`fetchOperariosTareas: ${error.message}`);
  return (data ?? []) as TareaUsuario[];
}

export interface GuardarTareaInput {
  id: string;
  fecha: string;
  asignadoEmail: string;
  descripcion: string;
  estado: TareaEstado;
  observacionesAdmin: string;
  realizadaPorId?: string | null;
}

export async function fetchPersonalTareas(clienteId?: string): Promise<TareaPersonal[]> {
  scope(clienteId);
  const { data, error } = await supabase.from('tareas_personal')
    .select('id, nombre, campo_id').eq('cliente_id', 'estancia-carahuasi').eq('activo', true).order('nombre');
  if (error?.code === 'PGRST205' || error?.code === '42P01') return [];
  if (error) throw new Error(error.message);
  return (data ?? []) as TareaPersonal[];
}

export async function guardarTareaAdmin(input: GuardarTareaInput, clienteId?: string): Promise<void> {
  scope(clienteId);
  const params = {
    p_id: input.id,
    p_fecha: input.fecha,
    p_asignado_email: normalizeEmail(input.asignadoEmail),
    p_descripcion: input.descripcion.trim(),
    p_estado: input.estado,
    p_observaciones_admin: input.observacionesAdmin.trim(),
  };
  const { error } = input.realizadaPorId === undefined
    ? await supabase.rpc('guardar_tarea_admin', params)
    : await supabase.rpc('guardar_tarea_admin_con_personal', {
      ...params, p_realizada_por_personal_id: input.realizadaPorId,
    });
  if (error) throw new Error(error.message);
}

export async function informarTarea(
  tareaId: string,
  estado: Exclude<TareaEstado, 'pendiente'>,
  observaciones: string,
  clienteId?: string,
): Promise<void> {
  scope(clienteId);
  const { error } = await supabase.rpc('informar_tarea', {
    p_tarea_id: tareaId,
    p_estado: estado,
    p_observaciones: observaciones.trim(),
  });
  if (error) throw new Error(error.message);
}

export async function eliminarTareaAdmin(tareaId: string, clienteId?: string): Promise<void> {
  scope(clienteId);
  const { error } = await supabase.rpc('eliminar_tarea_admin', { p_tarea_id: tareaId });
  if (error) throw new Error(error.message);
}

export async function fetchHistorialTarea(tareaId: string, clienteId?: string): Promise<TareaHistorial[]> {
  scope(clienteId);
  let query = supabase
    .from('tareas_historial')
    .select('id, tarea_id, accion, actor_email, antes, despues, created_at')
    .eq('tarea_id', tareaId);
  if (clienteId) query = query.eq('cliente_id', clienteId);
  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) throw new Error(`fetchHistorialTarea: ${error.message}`);
  return (data ?? []).map(row => ({
    id: row.id as number,
    tareaId: row.tarea_id as string,
    accion: row.accion as TareaHistorial['accion'],
    actorEmail: row.actor_email as string,
    antes: row.antes as Record<string, unknown> | null,
    despues: row.despues as Record<string, unknown> | null,
    createdAt: row.created_at as string,
  }));
}

export function subscribeTareas(
  onChange: () => void,
  clienteId?: string,
): () => void {
  scope(clienteId);
  const config: { event: '*'; schema: 'public'; table: 'tareas'; filter?: string } = {
    event: '*',
    schema: 'public',
    table: 'tareas',
  };
  if (clienteId) config.filter = `cliente_id=eq.${clienteId}`;

  const channel: RealtimeChannel = supabase
    .channel(`tareas-dashboard-${clienteId ?? 'propio'}-${Math.random().toString(36).slice(2)}`)
    .on('postgres_changes', config, onChange)
    .subscribe();

  return () => { void supabase.removeChannel(channel); };
}
