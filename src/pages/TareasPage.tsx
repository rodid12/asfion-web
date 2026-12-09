import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDaysIcon,
  CheckCircle2Icon,
  Clock3Icon,
  HistoryIcon,
  ListChecksIcon,
  PercentIcon,
  PlusIcon,
  Trash2Icon,
  UserRoundIcon,
  XCircleIcon,
  XIcon,
} from 'lucide-react';
import { Kpi } from '@/components/Kpi';
import { PageHeader } from '@/components/PageHeader';
import {
  eliminarTareaAdmin,
  fetchHistorialTarea,
  fetchOperariosTareas,
  fetchPersonalTareas,
  fetchPerfilTareas,
  fetchTareas,
  guardarTareaAdmin,
  informarTarea,
  subscribeTareas,
  type GuardarTareaInput,
  type Tarea,
  type TareaEstado,
  type TareaHistorial,
  type TareaPersonal,
  type TareaUsuario,
} from '@/data/tareas';

interface Props {
  active: boolean;
  clienteId?: string;
  userEmail: string;
  isSuperAdmin: boolean;
}

type Periodo = 'hoy' | 'fecha' | '7d' | '30d' | 'todo';
type EstadoFiltro = 'todos' | TareaEstado;

const INPUT_CLS = 'w-full rounded-xl border border-asfion-borderSoft bg-white px-3 py-2.5 text-sm text-asfion-navyDeep outline-none transition focus:border-asfion-orange focus:ring-2 focus:ring-asfion-orange/15';
const CAMPOS_PERSONAL = [
  { id: 'campo-estancia-carahuasi-carahuasi', nombre: 'Carahuasi' },
  { id: 'campo-estancia-carahuasi-la-poblacion', nombre: 'La Población' },
];

export function TareasPage({ active, clienteId, userEmail, isSuperAdmin }: Props) {
  const [tareas, setTareas] = useState<Tarea[]>([]);
  const [operarios, setOperarios] = useState<TareaUsuario[]>([]);
  const [perfil, setPerfil] = useState<TareaUsuario | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [periodo, setPeriodo] = useState<Periodo>('30d');
  const [fechaExacta, setFechaExacta] = useState(todayIso());
  const [operarioFiltro, setOperarioFiltro] = useState('todos');
  const [estadoFiltro, setEstadoFiltro] = useState<EstadoFiltro>('todos');
  const [tareaModal, setTareaModal] = useState<Tarea | 'nueva' | null>(null);

  const cargar = useCallback(async (silencioso = false) => {
    if (!silencioso) setLoading(true);
    setError(null);
    try {
      const [perfilActual, tareasActuales] = await Promise.all([
        fetchPerfilTareas(userEmail, isSuperAdmin, clienteId),
        fetchTareas(clienteId),
      ]);
      const esAdmin = isSuperAdmin || perfilActual.rol === 'administrador';
      const listaOperarios = esAdmin ? await fetchOperariosTareas(clienteId) : [];
      setPerfil(perfilActual);
      setTareas(tareasActuales);
      setOperarios(listaOperarios);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudieron cargar las tareas.');
    } finally {
      if (!silencioso) setLoading(false);
    }
  }, [clienteId, isSuperAdmin, userEmail]);

  useEffect(() => { void cargar(); }, [cargar]);

  // Realtime actualiza el tablero mientras esta pestaña está abierta. No se
  // agregan listeners de focus/visibility: volver al navegador no dispara una
  // recarga ni borra los filtros elegidos.
  useEffect(() => {
    if (!active) return;
    return subscribeTareas(() => { void cargar(true); }, clienteId);
  }, [active, cargar, clienteId]);

  const esAdmin = isSuperAdmin || perfil?.rol === 'administrador';
  const nombres = useMemo(() => new Map(operarios.map(u => [u.email, displayUser(u)])), [operarios]);
  const filtradas = useMemo(() => tareas.filter(tarea => {
    if (estadoFiltro !== 'todos' && tarea.estado !== estadoFiltro) return false;
    if (operarioFiltro !== 'todos' && tarea.asignadoEmail !== operarioFiltro) return false;
    if (periodo === 'todo') return true;
    if (periodo === 'fecha') return tarea.fecha === fechaExacta;
    const limite = new Date();
    limite.setHours(0, 0, 0, 0);
    if (periodo === '7d') limite.setDate(limite.getDate() - 6);
    if (periodo === '30d') limite.setDate(limite.getDate() - 29);
    return tarea.fecha >= dateToIso(limite) && (periodo !== 'hoy' || tarea.fecha === todayIso());
  }), [estadoFiltro, fechaExacta, operarioFiltro, periodo, tareas]);

  const metricas = useMemo(() => {
    const completadas = filtradas.filter(t => t.estado === 'completada').length;
    const noCompletadas = filtradas.filter(t => t.estado === 'no_completada').length;
    const pendientes = filtradas.filter(t => t.estado === 'pendiente').length;
    return {
      total: filtradas.length,
      completadas,
      noCompletadas,
      pendientes,
      cumplimiento: filtradas.length > 0 ? Math.round((completadas / filtradas.length) * 100) : 0,
    };
  }, [filtradas]);

  const recargarLuegoDeGuardar = async () => {
    setTareaModal(null);
    await cargar(true);
  };

  if (loading && tareas.length === 0) return <TareasSkeleton />;

  return (
    <div className="space-y-6">
      <PageHeader
        title={esAdmin ? 'Seguimiento de tareas' : 'Mis tareas'}
        subtitle={esAdmin
          ? 'Asignación, cumplimiento y trazabilidad operativa de Estancia Carahuasi.'
          : 'Tareas asignadas por la administración de Estancia Carahuasi.'}
        count={{ value: filtradas.length, label: filtradas.length === 1 ? 'tarea' : 'tareas' }}
        actions={esAdmin ? (
          <button
            type="button"
            onClick={() => setTareaModal('nueva')}
            className="inline-flex items-center gap-2 rounded-xl bg-asfion-orange px-4 py-2.5 text-sm font-extrabold text-white shadow-sm transition hover:opacity-90"
          >
            <PlusIcon size={16} /> Asignar tarea
          </button>
        ) : undefined}
      />

      {error && (
        <div className="rounded-xl border border-asfion-danger/30 bg-asfion-danger/10 px-4 py-3 text-sm text-asfion-danger">
          <strong>No se pudo actualizar:</strong> {error}{' '}
          <button type="button" onClick={() => void cargar()} className="font-bold underline">Reintentar</button>
        </div>
      )}

      <section className="rounded-2xl border border-asfion-borderSoft bg-white p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-full sm:min-w-0">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-asfion-muted">Período</p>
            <div className="flex flex-wrap gap-2">
              {([
                ['hoy', 'Hoy'], ['7d', '7 días'], ['30d', '30 días'], ['todo', 'Todo'],
              ] as const).map(([value, label]) => (
                <FilterButton key={value} active={periodo === value} onClick={() => setPeriodo(value)}>{label}</FilterButton>
              ))}
              <FilterButton active={periodo === 'fecha'} onClick={() => setPeriodo('fecha')}>Fecha</FilterButton>
            </div>
          </div>
          {periodo === 'fecha' && (
            <label className="min-w-[170px] flex-1 sm:flex-none">
              <span className="mb-2 block text-[10px] font-bold uppercase tracking-wider text-asfion-muted">Día</span>
              <input type="date" value={fechaExacta} onChange={e => setFechaExacta(e.target.value)} className={INPUT_CLS} />
            </label>
          )}
          {esAdmin && (
            <label className="min-w-[220px] flex-1">
              <span className="mb-2 block text-[10px] font-bold uppercase tracking-wider text-asfion-muted">Operario</span>
              <select value={operarioFiltro} onChange={e => setOperarioFiltro(e.target.value)} className={INPUT_CLS}>
                <option value="todos">Todos los operarios</option>
                {operarios.map(operario => <option key={operario.email} value={operario.email}>{displayUser(operario)}</option>)}
              </select>
            </label>
          )}
          <label className="min-w-[190px] flex-1">
            <span className="mb-2 block text-[10px] font-bold uppercase tracking-wider text-asfion-muted">Estado</span>
            <select value={estadoFiltro} onChange={e => setEstadoFiltro(e.target.value as EstadoFiltro)} className={INPUT_CLS}>
              <option value="todos">Todos los estados</option>
              <option value="pendiente">Pendientes</option>
              <option value="completada">Completadas</option>
              <option value="no_completada">No completadas</option>
            </select>
          </label>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Kpi label="Total" value={metricas.total} icon={<ListChecksIcon size={17} />} />
        <Kpi label="Completadas" value={metricas.completadas} accent="orange" icon={<CheckCircle2Icon size={17} />} />
        <Kpi label="No completadas" value={metricas.noCompletadas} accent="danger" icon={<XCircleIcon size={17} />} />
        <Kpi label="Pendientes" value={metricas.pendientes} accent="terracota" icon={<Clock3Icon size={17} />} />
        <div className="col-span-2 lg:col-span-1">
          <Kpi label="Cumplimiento" value={`${metricas.cumplimiento}%`} accent="orange" sublabel="Completadas sobre asignadas" icon={<PercentIcon size={17} />} />
        </div>
      </section>

      <section className="overflow-hidden rounded-2xl border border-asfion-borderSoft bg-white shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-asfion-borderSoft px-4 py-4 sm:px-5">
          <div>
            <h3 className="font-extrabold text-asfion-navyDeep">Detalle de tareas</h3>
            <p className="text-xs text-asfion-muted">De la más reciente a la más antigua.</p>
          </div>
          <button type="button" onClick={() => void cargar()} className="text-xs font-bold text-asfion-orange hover:underline">Actualizar</button>
        </div>

        {filtradas.length === 0 ? (
          <div className="px-5 py-14 text-center">
            <ListChecksIcon size={34} className="mx-auto mb-3 text-asfion-borderSoft" />
            <p className="font-bold text-asfion-navyDeep">No hay tareas para estos filtros</p>
            <p className="mt-1 text-sm text-asfion-muted">Probá otro período, operario o estado.</p>
          </div>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-asfion-borderSoft bg-asfion-bg/60 text-left text-[10px] uppercase tracking-wider text-asfion-muted">
                    <th className="px-5 py-3 font-bold">Fecha</th>
                    {esAdmin && <th className="px-4 py-3 font-bold">Operario</th>}
                    <th className="px-4 py-3 font-bold">Tarea</th>
                    <th className="px-4 py-3 font-bold">Estado</th>
                    <th className="px-4 py-3 font-bold">Observación</th>
                    <th className="px-5 py-3 font-bold">Actualizada</th>
                  </tr>
                </thead>
                <tbody>
                  {filtradas.map(tarea => (
                    <tr key={tarea.id} onClick={() => setTareaModal(tarea)} className="cursor-pointer border-b border-asfion-borderSoft/70 transition last:border-0 hover:bg-asfion-orangeSoft/15">
                      <td className="whitespace-nowrap px-5 py-4 font-semibold text-asfion-navy">{formatDate(tarea.fecha)}</td>
                      {esAdmin && <td className="px-4 py-4 text-asfion-navyDeep">{nombres.get(tarea.asignadoEmail) ?? tarea.asignadoEmail}</td>}
                      <td className="max-w-[360px] px-4 py-4 font-semibold text-asfion-navyDeep">
                        <span className="line-clamp-2">{tarea.descripcion}</span>
                        {tarea.realizadaPorNombre && <span className="block text-xs text-asfion-muted">Realizada por: {tarea.realizadaPorNombre}</span>}
                      </td>
                      <td className="px-4 py-4"><EstadoBadge estado={tarea.estado} /></td>
                      <td className="max-w-[260px] px-4 py-4 text-asfion-muted"><span className="line-clamp-2">{tarea.observacionesOperario || tarea.observacionesAdmin || '—'}</span></td>
                      <td className="whitespace-nowrap px-5 py-4 text-xs text-asfion-muted">{formatDateTime(tarea.respondidaAt ?? tarea.updatedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="divide-y divide-asfion-borderSoft md:hidden">
              {filtradas.map(tarea => (
                <button key={tarea.id} type="button" onClick={() => setTareaModal(tarea)} className="block w-full px-4 py-4 text-left transition hover:bg-asfion-orangeSoft/15">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-asfion-muted">{formatDate(tarea.fecha)}{esAdmin ? ` · ${nombres.get(tarea.asignadoEmail) ?? tarea.asignadoEmail}` : ''}</p>
                      <p className="mt-1 font-bold text-asfion-navyDeep">{tarea.descripcion}</p>
                      {tarea.realizadaPorNombre && <p className="mt-1 text-xs text-asfion-muted">Realizada por: {tarea.realizadaPorNombre}</p>}
                    </div>
                    <EstadoBadge estado={tarea.estado} />
                  </div>
                  {(tarea.observacionesOperario || tarea.observacionesAdmin) && <p className="mt-2 line-clamp-2 text-sm text-asfion-muted">{tarea.observacionesOperario || tarea.observacionesAdmin}</p>}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      {tareaModal && (
        <TareaModal
          tarea={tareaModal === 'nueva' ? null : tareaModal}
          esAdmin={esAdmin}
          operarios={operarios}
          clienteId={clienteId}
          onClose={() => setTareaModal(null)}
          onSaved={recargarLuegoDeGuardar}
        />
      )}
    </div>
  );
}

function TareaModal({
  tarea,
  esAdmin,
  operarios,
  clienteId,
  onClose,
  onSaved,
}: {
  tarea: Tarea | null;
  esAdmin: boolean;
  operarios: TareaUsuario[];
  clienteId?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [fecha, setFecha] = useState(tarea?.fecha ?? todayIso());
  const [asignadoEmail, setAsignadoEmail] = useState(tarea?.asignadoEmail ?? operarios[0]?.email ?? '');
  const [personal, setPersonal] = useState<TareaPersonal[]>([]);
  const [personalError, setPersonalError] = useState(false);
  const [realizadaPorId, setRealizadaPorId] = useState<string | null | undefined>(undefined);
  const realizadorActual = (realizadaPorId === undefined ? tarea?.realizadaPorId : realizadaPorId) ?? '';
  const [descripcion, setDescripcion] = useState(tarea?.descripcion ?? '');
  const [estadoAdmin, setEstadoAdmin] = useState<TareaEstado>(tarea?.estado ?? 'pendiente');
  const [observacionesAdmin, setObservacionesAdmin] = useState(tarea?.observacionesAdmin ?? '');
  const [resultado, setResultado] = useState<Exclude<TareaEstado, 'pendiente'>>(
    tarea?.estado === 'no_completada' ? 'no_completada' : 'completada',
  );
  const [observacionesOperario, setObservacionesOperario] = useState(tarea?.observacionesOperario ?? '');
  const [historial, setHistorial] = useState<TareaHistorial[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!esAdmin || !tarea) return;
    fetchHistorialTarea(tarea.id, clienteId).then(setHistorial).catch(() => setHistorial([]));
  }, [clienteId, esAdmin, tarea]);

  useEffect(() => {
    if (!esAdmin) return;
    let active = true;
    setPersonalError(false);
    void fetchPersonalTareas(clienteId)
      .then(personas => { if (active) setPersonal(personas); })
      .catch(() => { if (active) setPersonalError(true); });
    return () => { active = false; };
  }, [clienteId, esAdmin]);

  const guardarAdmin = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!asignadoEmail || !descripcion.trim()) {
      setError('Fecha, operario y descripción son obligatorios.');
      return;
    }
    setSaving(true);
    try {
      const input: GuardarTareaInput = {
        id: tarea?.id ?? newTaskId(),
        fecha,
        asignadoEmail,
        descripcion,
        estado: estadoAdmin,
        observacionesAdmin,
        ...(realizadaPorId !== undefined ? { realizadaPorId } : {}),
      };
      await guardarTareaAdmin(input, clienteId);
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar la tarea.');
    } finally {
      setSaving(false);
    }
  };

  const guardarResultado = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!tarea) return;
    setError(null);
    if (resultado === 'no_completada' && !observacionesOperario.trim()) {
      setError('Contanos el motivo por el que la tarea no pudo completarse.');
      return;
    }
    setSaving(true);
    try {
      await informarTarea(tarea.id, resultado, observacionesOperario, clienteId);
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo informar el resultado.');
    } finally {
      setSaving(false);
    }
  };

  const eliminar = async () => {
    if (!tarea || !window.confirm('¿Eliminar esta tarea? El movimiento quedará registrado en el historial.')) return;
    setSaving(true);
    setError(null);
    try {
      await eliminarTareaAdmin(tarea.id, clienteId);
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo eliminar la tarea.');
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-asfion-navyDeep/65 px-4 py-6">
      <div className="my-auto w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-asfion-borderSoft px-5 py-4">
          <div>
            <h3 className="text-lg font-extrabold text-asfion-navyDeep">{esAdmin ? (tarea ? 'Editar tarea' : 'Asignar nueva tarea') : 'Informar tarea'}</h3>
            {tarea && <p className="mt-0.5 text-xs text-asfion-muted">{formatDate(tarea.fecha)} · <EstadoLabel estado={tarea.estado} /></p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 text-asfion-muted hover:bg-asfion-bg"><XIcon size={19} /></button>
        </div>

        {esAdmin ? (
          <form onSubmit={guardarAdmin} className="max-h-[78vh] space-y-4 overflow-y-auto px-5 py-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Fecha">
                <input type="date" value={fecha} onChange={e => setFecha(e.target.value)} className={INPUT_CLS} required />
              </Field>
              <Field label="Encargado asignado">
                <select value={asignadoEmail} onChange={e => setAsignadoEmail(e.target.value)} className={INPUT_CLS} required>
                  <option value="" disabled>Seleccionar operario</option>
                  {operarios.map(operario => <option key={operario.email} value={operario.email}>{displayUser(operario)}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Descripción de la tarea">
              <textarea rows={4} value={descripcion} onChange={e => setDescripcion(e.target.value)} className={INPUT_CLS} placeholder="Indicaciones claras para el operario" required />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Estado">
                <select value={estadoAdmin} onChange={e => setEstadoAdmin(e.target.value as TareaEstado)} className={INPUT_CLS}>
                  <option value="pendiente">Pendiente</option>
                  <option value="completada">Completada</option>
                  <option value="no_completada">No completada</option>
                </select>
              </Field>
              <Field label="Observaciones de administración">
                <textarea rows={3} value={observacionesAdmin} onChange={e => setObservacionesAdmin(e.target.value)} className={INPUT_CLS} placeholder="Opcional" />
              </Field>
            </div>

            {(personal.length > 0 || tarea?.realizadaPorNombre || personalError) && (
              <Field label="Realizada por (opcional)">
                <select value={realizadorActual} onChange={e => setRealizadaPorId(e.target.value || (tarea?.realizadaPorId ? null : undefined))} className={INPUT_CLS}>
                  <option value="">Sin indicar</option>
                  {tarea?.realizadaPorId && !personal.some(p => p.id === tarea.realizadaPorId) && (
                    <option value={tarea.realizadaPorId} disabled>{tarea.realizadaPorNombre}</option>
                  )}
                  {CAMPOS_PERSONAL.map(campo => {
                    const personas = personal.filter(p => p.campo_id === campo.id);
                    return personas.length ? <optgroup key={campo.id} label={campo.nombre}>
                      {personas.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                    </optgroup> : null;
                  })}
                </select>
                <p className="mt-1 text-xs text-asfion-muted">{personalError
                  ? 'No pudimos cargar la nómina. Podés guardar sin cambiar este dato.'
                  : 'Registra quién hizo el trabajo, sin darle acceso a la app.'}</p>
              </Field>
            )}

            {tarea?.observacionesOperario && (
              <div className="rounded-xl border border-asfion-orange/25 bg-asfion-orangeSoft/25 p-4">
                <p className="text-[10px] font-bold uppercase tracking-wider text-asfion-muted">Respuesta del operario</p>
                <p className="mt-1 text-sm text-asfion-navyDeep">{tarea.observacionesOperario}</p>
              </div>
            )}

            {tarea && (
              <div className="rounded-xl border border-asfion-borderSoft p-4">
                <div className="mb-3 flex items-center gap-2 text-sm font-extrabold text-asfion-navyDeep"><HistoryIcon size={16} /> Historial</div>
                {historial.length === 0 ? <p className="text-xs text-asfion-muted">Sin movimientos visibles.</p> : (
                  <div className="space-y-2">
                    {historial.map(movimiento => (
                      <div key={movimiento.id} className="flex flex-wrap justify-between gap-2 border-b border-asfion-borderSoft/70 pb-2 text-xs last:border-0 last:pb-0">
                        <span className="font-semibold text-asfion-navyDeep">{historyLabel(movimiento.accion)} · {movimiento.actorEmail}</span>
                        <span className="text-asfion-muted">{formatDateTime(movimiento.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {error && <ErrorMessage>{error}</ErrorMessage>}
            <div className="flex flex-wrap gap-2 border-t border-asfion-borderSoft pt-4">
              {tarea && <button type="button" onClick={() => void eliminar()} disabled={saving} className="inline-flex items-center gap-2 rounded-xl border border-asfion-danger/30 px-4 py-2.5 text-sm font-bold text-asfion-danger disabled:opacity-50"><Trash2Icon size={15} /> Eliminar</button>}
              <div className="flex-1" />
              <button type="button" onClick={onClose} className="rounded-xl border border-asfion-borderSoft px-4 py-2.5 text-sm font-bold text-asfion-muted">Cancelar</button>
              <button type="submit" disabled={saving} className="rounded-xl bg-asfion-orange px-5 py-2.5 text-sm font-extrabold text-white disabled:opacity-50">{saving ? 'Guardando…' : 'Guardar tarea'}</button>
            </div>
          </form>
        ) : tarea ? (
          <form onSubmit={guardarResultado} className="space-y-5 px-5 py-5">
            <div className="rounded-xl border border-asfion-borderSoft bg-asfion-bg/40 p-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-asfion-muted"><CalendarDaysIcon size={14} /> {formatDate(tarea.fecha)}</div>
              <p className="mt-3 text-base font-bold leading-relaxed text-asfion-navyDeep">{tarea.descripcion}</p>
              {tarea.realizadaPorNombre && <p className="mt-2 text-sm text-asfion-muted">Realizada por: {tarea.realizadaPorNombre}</p>}
              {tarea.observacionesAdmin && <p className="mt-3 text-sm text-asfion-muted"><strong>Indicaciones:</strong> {tarea.observacionesAdmin}</p>}
            </div>
            <Field label="Resultado">
              <div className="grid grid-cols-2 gap-3">
                <ResultButton active={resultado === 'completada'} onClick={() => setResultado('completada')} icon={<CheckCircle2Icon size={18} />} label="Completada" />
                <ResultButton active={resultado === 'no_completada'} danger onClick={() => setResultado('no_completada')} icon={<XCircleIcon size={18} />} label="No completada" />
              </div>
            </Field>
            <Field label={resultado === 'no_completada' ? 'Observación (obligatoria)' : 'Observación (opcional)'}>
              <textarea rows={4} value={observacionesOperario} onChange={e => setObservacionesOperario(e.target.value)} className={INPUT_CLS} placeholder={resultado === 'no_completada' ? 'Explicá por qué no se pudo completar' : 'Agregá algún detalle útil'} />
            </Field>
            {error && <ErrorMessage>{error}</ErrorMessage>}
            <div className="flex justify-end gap-2 border-t border-asfion-borderSoft pt-4">
              <button type="button" onClick={onClose} className="rounded-xl border border-asfion-borderSoft px-4 py-2.5 text-sm font-bold text-asfion-muted">Cancelar</button>
              <button type="submit" disabled={saving} className="rounded-xl bg-asfion-orange px-5 py-2.5 text-sm font-extrabold text-white disabled:opacity-50">{saving ? 'Informando…' : 'Guardar resultado'}</button>
            </div>
          </form>
        ) : null}
      </div>
    </div>
  );
}

function FilterButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" onClick={onClick} className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${active ? 'border-asfion-navyDeep bg-asfion-navyDeep text-white' : 'border-asfion-borderSoft bg-white text-asfion-muted hover:border-asfion-orange/60'}`}>{children}</button>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-asfion-muted">{label}</span>{children}</label>;
}

function ResultButton({ active, danger, onClick, icon, label }: { active: boolean; danger?: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  const selected = danger ? 'border-asfion-danger bg-asfion-danger/10 text-asfion-danger' : 'border-asfion-orange bg-asfion-orangeSoft/40 text-asfion-navyDeep';
  return <button type="button" onClick={onClick} className={`inline-flex items-center justify-center gap-2 rounded-xl border px-3 py-3 text-sm font-extrabold ${active ? selected : 'border-asfion-borderSoft text-asfion-muted'}`}>{icon}{label}</button>;
}

function EstadoBadge({ estado }: { estado: TareaEstado }) {
  const style = estado === 'completada'
    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
    : estado === 'no_completada'
      ? 'bg-asfion-danger/10 text-asfion-danger border-asfion-danger/20'
      : 'bg-asfion-orangeSoft/50 text-asfion-terracota border-asfion-orange/25';
  return <span className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-wide ${style}`}><EstadoLabel estado={estado} /></span>;
}

function EstadoLabel({ estado }: { estado: TareaEstado }) {
  return <>{estado === 'completada' ? 'Completada' : estado === 'no_completada' ? 'No completada' : 'Pendiente'}</>;
}

function ErrorMessage({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-asfion-danger/30 bg-asfion-danger/10 px-3 py-2 text-sm text-asfion-danger">{children}</p>;
}

function TareasSkeleton() {
  return <div className="animate-pulse space-y-6"><div className="h-16 rounded-xl bg-white" /><div className="h-24 rounded-2xl bg-white" /><div className="grid grid-cols-2 gap-3 lg:grid-cols-5">{[0, 1, 2, 3, 4].map(i => <div key={i} className="h-28 rounded-2xl bg-white" />)}</div><div className="h-80 rounded-2xl bg-white" /></div>;
}

function displayUser(user: TareaUsuario): string {
  const name = [user.nombre, user.apellido].filter(Boolean).join(' ').trim();
  return name ? `${name} · ${user.email}` : user.email;
}

function todayIso(): string { return dateToIso(new Date()); }

function dateToIso(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatDate(value: string): string {
  const [year, month, day] = value.slice(0, 10).split('-');
  return `${day}/${month}/${year}`;
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('es-AR', { dateStyle: 'short', timeStyle: 'short' }).format(date);
}

function historyLabel(action: TareaHistorial['accion']): string {
  if (action === 'creada') return 'Tarea creada';
  if (action === 'resultado_informado') return 'Resultado informado';
  if (action === 'eliminada') return 'Tarea eliminada';
  return 'Tarea modificada';
}

function newTaskId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `tarea-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
