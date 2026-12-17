// Shell del dashboard: header (branding + sesión + refresh + salir) + tabs
// por módulo + contenido. La página activa se decide por el state local
// `modulo`. No hay router — el dashboard es single-page por diseño.

import React, { useEffect, useMemo, useState } from 'react';
import { DownloadIcon, LogOutIcon, RefreshCwIcon, ShieldIcon } from 'lucide-react';
import { useDashboardData, EMPTY_DATA, type DashboardData } from '@/data/useData';
import { useAuth, type ClienteLecturaDashboard } from '@/lib/auth';
import { useSuperAdminStatus } from '@/lib/billing';
import { dashboardModulesFor, ModuleTabs, type ModuleKey } from '@/components/ModuleTabs';
import { ClienteScopeSelector } from '@/components/ClienteScopeSelector';
import { parseCurrentPath, pushPath } from '@/lib/routing';
import { ParicionesPage } from './ParicionesPage';
import { LluviasPage } from './LluviasPage';
import { MortandadPage } from './MortandadPage';
import { PastoreoModule } from './PastoreoModule';
import { ComprasPage } from './ComprasPage';
import { VentasPage } from './VentasPage';
import { PrenezPage } from './PrenezPage';
import { NdviPage } from './NdviPage';
import { TareasPage } from './TareasPage';
import { BillingAdminPage } from './BillingAdminPage';

// (Antes había acá un array literal TACTOS_GVA con 7 rodeos de Ganaderas
//  hardcodeado. Fue movido a la tabla `tactos` de Supabase via migration
//  0012 con RLS por cliente_id, para que cada tenant vea solo los suyos
//  y no haya leak cross-tenant.)
import { Logo } from '@/components/Logo';
import { ClientesAdminPage } from './ClientesAdminPage';
import { UsersIcon } from 'lucide-react';
import { adminListClientes } from '@/data/admin';
import { DEFAULT_CLIENT_MODULES, fetchOwnClientModules } from '@/data/clientModules';
import { CampaniaOperativaBar } from '@/components/CampaniaOperativaBar';
import { exportDashboardWorkbook } from '@/lib/exportWorkbook';
import {
  campaniasOperativasFallback,
  asegurarCampaniaDeHoy,
  completarCampaniasDesdeFechas,
  elegirCampaniaActual,
  enCampania,
  finReproductivo,
  reproductivaParaOperativa,
  solapaCampania,
} from '@/lib/campanias';

type View = 'modules' | 'billing' | 'admin';

const FUENTES_POR_MODULO: Record<ModuleKey, Array<keyof DashboardData>> = {
  pariciones: ['campos', 'campaniasOperativas', 'campaniasReproductivas', 'pariciones', 'resumenServicio', 'tactos', 'mortandad'],
  lluvias: ['campos', 'campaniasOperativas', 'lluvias'],
  mortandad: ['campos', 'campaniasOperativas', 'mortandad', 'pariciones'],
  pastoreo: ['campos', 'campaniasOperativas', 'circuitos', 'pastoreo', 'pastoreoCiclos', 'corrales', 'mortandad'],
  compras: ['campos', 'campaniasOperativas', 'compras'],
  ventas: ['campos', 'campaniasOperativas', 'ventas'],
  prenez: ['campaniasOperativas', 'campaniasReproductivas', 'tactos'],
  ndvi: ['campos', 'campaniasOperativas', 'ndvi'],
  tareas: [],
};

export function Dashboard() {
  const { user, signOut, clientesLecturaDashboard, clientesAdminAsignados } = useAuth();
  const lecturaLimitada = clientesLecturaDashboard.length > 0;
  const adminAsignado = clientesAdminAsignados.length > 0;
  const alcanceAsignado = lecturaLimitada || adminAsignado;
  // El claim sirve como namespace para usuarios normales. Los super-admins
  // eligen un tenant explícito más abajo; jamás consultan todos a la vez.
  const clienteClaim = String(
    user?.app_metadata?.cliente_id ?? user?.user_metadata?.cliente_id ?? 'sin-cliente',
  );
  const adminStatus = useSuperAdminStatus(alcanceAsignado ? null : user?.email);
  const showAdmin = !alcanceAsignado && adminStatus === true;
  const puedeElegirCliente = showAdmin || alcanceAsignado;
  const [clientesDisponibles, setClientesDisponibles] = useState<ClienteLecturaDashboard[]>([]);
  const [clienteSeleccionadoId, setClienteSeleccionadoId] = useState<string | null>(null);
  const [clientesLoading, setClientesLoading] = useState(false);
  const [clientesError, setClientesError] = useState<string | null>(null);
  const [clientesNonce, setClientesNonce] = useState(0);
  const [modulosUsuario, setModulosUsuario] = useState<string[] | null>(() =>
    readModulesCache(user?.email));
  const [exportandoExcel, setExportandoExcel] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  // El selector usa el catálogo global solo para superadmins. Para un lector
  // usa exclusivamente los clientes autorizados por Supabase durante el login.
  useEffect(() => {
    if (!puedeElegirCliente) {
      if (adminStatus === false) {
        setClientesDisponibles([]);
        setClienteSeleccionadoId(null);
        setClientesError(null);
      }
      return;
    }

    let cancelado = false;
    setClientesLoading(true);
    setClientesError(null);

    const asignados = alcanceAsignado
      ? Promise.resolve(adminAsignado ? clientesAdminAsignados : clientesLecturaDashboard)
      : adminListClientes().then(clientes => clientes.map(c => ({
        id: c.id, nombre: c.nombre, modulos_habilitados: c.modulos_habilitados ?? ['pariciones'],
      })));
    asignados.then(clientes => {
        if (cancelado) return;
        setClientesDisponibles(clientes);
        const ids = new Set(clientes.map(cliente => cliente.id));
        const urlCliente = new URLSearchParams(window.location.search).get('cliente');
        const guardado = window.localStorage.getItem(adminScopeStorageKey(user?.email));

        setClienteSeleccionadoId(anterior => {
          const elegido = [urlCliente, anterior, guardado, clienteClaim, 'ganaderas', clientes[0]?.id]
            .find((id): id is string => Boolean(id && ids.has(id))) ?? null;
          if (elegido) {
            window.localStorage.setItem(adminScopeStorageKey(user?.email), elegido);
            writeClienteToUrl(elegido);
          }
          return elegido;
        });
      })
      .catch((err: any) => {
        if (!cancelado) {
          setClientesError(err?.message ?? 'No se pudo cargar la lista de clientes.');
          setClienteSeleccionadoId(null);
        }
      })
      .finally(() => {
        if (!cancelado) setClientesLoading(false);
      });

    return () => { cancelado = true; };
  }, [adminStatus, clienteClaim, clientesNonce, user?.email, puedeElegirCliente, alcanceAsignado, adminAsignado, clientesLecturaDashboard, clientesAdminAsignados]);

  // Para usuarios normales la propia RLS de `clientes` devuelve un único row.
  // Conservamos la última configuración en localStorage para que el dashboard
  // offline no vuelva a mostrar módulos que el cliente ya no tiene habilitados.
  useEffect(() => {
    if (alcanceAsignado || adminStatus !== false) {
      setModulosUsuario(null);
      return;
    }

    const cached = readModulesCache(user?.email);
    if (cached) setModulosUsuario(cached);

    let cancelado = false;
    fetchOwnClientModules()
      .then(modulos => {
        if (cancelado) return;
        const normalized = modulos.length > 0 ? modulos : ['pariciones'];
        setModulosUsuario(normalized);
        writeModulesCache(user?.email, normalized);
      })
      .catch(() => {
        // Sin red usamos el cache. En un primer acceso sin cache dejamos el
        // mínimo seguro (Pariciones) en vez de exponer todos los módulos.
        if (!cancelado && !cached) setModulosUsuario(['pariciones']);
      });

    return () => { cancelado = true; };
  }, [adminStatus, user?.email, alcanceAsignado]);

  const cambiarCliente = (clienteId: string) => {
    if (!clientesDisponibles.some(cliente => cliente.id === clienteId)) return;
    setClienteSeleccionadoId(clienteId);
    window.localStorage.setItem(adminScopeStorageKey(user?.email), clienteId);
    writeClienteToUrl(clienteId);
  };

  // Usuario + tenant forman el namespace del cache offline. Para un
  // super-admin el scope seleccionado también viaja en TODAS las queries.
  const dataClienteId = puedeElegirCliente ? (clienteSeleccionadoId ?? undefined) : undefined;
  const dashboardEnabled = puedeElegirCliente ? Boolean(dataClienteId) : adminStatus === false;
  const cacheTenant = puedeElegirCliente ? (clienteSeleccionadoId ?? 'seleccionando') : clienteClaim;
  const cacheScope = `${user?.id ?? 'sin-sesion'}:${cacheTenant}`;
  const { data, loading, error, refresh, offline, cachedAt, lastUpdatedAt, fuentesListas, cargaCompleta } = useDashboardData(
    cacheScope,
    dataClienteId,
    dashboardEnabled,
    !alcanceAsignado,
  );
  const propsPanel = (key: ModuleKey) => ({
    active: modulo === key,
    listo: FUENTES_POR_MODULO[key].every(fuente => fuentesListas.has(fuente)),
    loading,
    onRetry: refresh,
  });
  // Recuperar el foco del navegador NO dispara una sincronización. Los datos
  // se consultan al abrir/cambiar cliente o al usar el botón de actualizar.
  // Inicializamos el state leyendo la URL actual — así si el operario
  // entra directo a /mortandad o refresca la pestaña, arranca en el
  // módulo que estaba. Default: pariciones (también para "/").
  const initial = parseCurrentPath();
  const [modulo, setModulo] = useState<ModuleKey>(initial.modulo);
  const [viewElegida, setView] = useState<View>(initial.view);
  const view: View = alcanceAsignado ? 'modules' : viewElegida;
  const modulosConfigurados = useMemo(() => {
    if (puedeElegirCliente) {
      const modulos = clientesDisponibles.find(cliente => cliente.id === clienteSeleccionadoId)
        ?.modulos_habilitados ?? ['pariciones'];
      return alcanceAsignado ? modulos.filter(m => m !== 'tareas') : modulos;
    }
    return modulosUsuario ?? [...DEFAULT_CLIENT_MODULES];
  }, [clientesDisponibles, clienteSeleccionadoId, modulosUsuario, puedeElegirCliente, alcanceAsignado]);
  const modulosDashboard = useMemo(() => {
    const mapped = dashboardModulesFor(modulosConfigurados);
    return mapped.length > 0 ? mapped : (['pariciones'] as ModuleKey[]);
  }, [modulosConfigurados]);
  // Al recargar una pestaña (por ejemplo /prenez) el super-admin todavía no
  // tiene `clientesDisponibles` durante los primeros milisegundos. Antes ese
  // estado transitorio parecía una configuración de "solo Pariciones" y el
  // efecto de fallback pisaba la pestaña elegida. Esperamos la configuración
  // real antes de decidir si el módulo actual está habilitado.
  const configuracionModulosLista = puedeElegirCliente
    ? !clientesLoading && clientesDisponibles.length > 0 && Boolean(clienteSeleccionadoId)
    : adminStatus === false && modulosUsuario !== null;
  const moduloHabilitado = modulosDashboard.includes(modulo);
  const fallbackCampanias = useMemo(() => campaniasOperativasFallback(), []);
  const [campaniaId, setCampaniaId] = useState(() => elegirCampaniaActual(fallbackCampanias)!.id);

  // Sincroniza URL → state cuando el usuario usa back/forward del browser.
  // Sin esto, click en "atrás" cambiaría la URL pero el state quedaría
  // pegado en el módulo anterior.
  useEffect(() => {
    const onPopState = () => {
      const r = parseCurrentPath();
      setView(r.view);
      setModulo(r.modulo);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Sincroniza state → URL cuando el usuario hace click en una tab.
  // pushPath dedupea automáticamente si la URL ya está alineada.
  useEffect(() => {
    pushPath(view, modulo);
  }, [view, modulo]);

  // Los módulos permanecen montados al cambiar de pestaña para conservar los
  // filtros seleccionados. Forzamos un resize al mostrar uno nuevamente para
  // que gráficos y mapas recalculen correctamente su ancho.
  useEffect(() => {
    const id = window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return () => window.cancelAnimationFrame(id);
  }, [modulo, view]);

  // Un link directo a /lluvias no debe saltear la configuración comercial.
  // Si el módulo no está habilitado, volvemos al primero disponible.
  useEffect(() => {
    if (!configuracionModulosLista) return;
    if (view === 'modules' && !moduloHabilitado) {
      setModulo(modulosDashboard[0] ?? 'pariciones');
    }
  }, [configuracionModulosLista, moduloHabilitado, modulosDashboard, view]);

  const d = data ?? EMPTY_DATA;
  const campaniasBase = useMemo(() => asegurarCampaniaDeHoy(
    d.campaniasOperativas?.length ? d.campaniasOperativas : fallbackCampanias,
    fallbackCampanias,
  ), [d.campaniasOperativas, fallbackCampanias]);
  const campaniasOperativas = useMemo(() => completarCampaniasDesdeFechas(campaniasBase, [
    ...d.pariciones.map(x => x.fecha),
    ...d.lluvias.map(x => x.fecha),
    ...d.mortandad.map(x => x.fecha),
    ...d.pastoreo.flatMap(x => [x.fecha, x.fechaSalida]),
    ...d.pastoreoCiclos.flatMap(x => [x.fechaIngreso, x.fechaControl, x.fechaEncierre]),
    ...d.compras.map(x => x.fecha),
    ...d.ventas.map(x => x.fecha),
    ...d.ndvi.map(x => x.fecha),
    ...d.corrales.map(x => x.fechaEncierre),
  ]), [campaniasBase, d]);

  // Al llegar la respuesta de Supabase reemplazamos el ID fallback por el row
  // real. Una selección histórica válida se conserva incluso tras refresh.
  useEffect(() => {
    setCampaniaId(prev => campaniasOperativas.some(c => c.id === prev)
      ? prev
      : (elegirCampaniaActual(campaniasOperativas)?.id ?? campaniasOperativas[0]!.id));
  }, [campaniasOperativas]);

  const campaniaSeleccionada = campaniasOperativas.find(c => c.id === campaniaId)
    ?? elegirCampaniaActual(campaniasOperativas)
    ?? fallbackCampanias[0]!;
  const reproductivaSeleccionada = reproductivaParaOperativa(
    campaniaSeleccionada,
    d.campaniasReproductivas ?? [],
  );

  // Todos los módulos reciben data ya acotada. Sus filtros internos (campo,
  // categoría, 7d/30d, etc.) son refinamientos dentro de esta campaña.
  const scoped = useMemo(() => {
    const paricionesHasta = finReproductivo(campaniaSeleccionada);
    const pariciones = d.pariciones.filter(p =>
      p.campaniaId === reproductivaSeleccionada.id
      || (p.fecha >= campaniaSeleccionada.fechaInicio && p.fecha <= paricionesHasta));
    const tactos = d.tactos.filter(t => t.campaniaId === reproductivaSeleccionada.id);
    return {
      pariciones,
      lluvias: d.lluvias.filter(x => enCampania(x.fecha, campaniaSeleccionada)),
      mortandad: d.mortandad.filter(x => enCampania(x.fecha, campaniaSeleccionada)),
      pastoreo: d.pastoreo.filter(x => solapaCampania(x.fecha, x.fechaSalida, campaniaSeleccionada)),
      pastoreoCiclos: d.pastoreoCiclos.filter(x => {
        const fechas = [x.fechaIngreso, x.fechaControl, x.fechaEncierre].filter((f): f is string => Boolean(f)).sort();
        return solapaCampania(fechas[0], fechas[fechas.length - 1], campaniaSeleccionada);
      }),
      resumenServicio: d.resumenServicio.filter(x =>
        x.campaniaId
          ? x.campaniaId === reproductivaSeleccionada.id
          : x.servicioAnio === reproductivaSeleccionada.servicioAnio,
      ),
      compras: d.compras.filter(x => enCampania(x.fecha, campaniaSeleccionada)),
      ventas: d.ventas.filter(x => enCampania(x.fecha, campaniaSeleccionada)),
      ndvi: d.ndvi.filter(x => enCampania(x.fecha, campaniaSeleccionada)),
      tactos,
      corrales: d.corrales.filter(x => enCampania(x.fechaEncierre, campaniaSeleccionada)),
    };
  }, [campaniaSeleccionada, d, reproductivaSeleccionada.id, reproductivaSeleccionada.servicioAnio]);

  const exportarExcel = async () => {
    if (exportandoExcel || !cargaCompleta) return;
    setExportandoExcel(true);
    setExportError(null);
    try {
      const clienteNombre = puedeElegirCliente
        ? (clientesDisponibles.find(c => c.id === clienteSeleccionadoId)?.nombre ?? cacheTenant)
        : cacheTenant;
      await exportDashboardWorkbook({
        clienteId: cacheTenant,
        clienteNombre,
        campaniaNombre: campaniaSeleccionada.nombre,
        fechaInicio: campaniaSeleccionada.fechaInicio,
        fechaFin: campaniaSeleccionada.fechaFin,
        campos: d.campos,
        data: scoped,
      });
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'No se pudo generar el Excel.');
    } finally {
      setExportandoExcel(false);
    }
  };
  const initials = (user?.email ?? '?').charAt(0).toUpperCase();

  return (
    <div className="min-h-screen bg-asfion-bg">
      {/* Header oscuro — rediseñado para que el logo se lea claro sobre
          navy (variante onDark, "ASF" en blanco) y la jerarquía sea más
          prolija. Bottom border naranja muy fina como acento de brand. */}
      <header className="bg-asfion-navyDeep text-white border-b-2 border-asfion-orange/60">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-3 sm:gap-6">
          {/* Brand */}
          <div className="flex items-center gap-4 min-w-0">
            <Logo height={40} variant="onDark" />
            <div className="hidden md:block h-8 w-px bg-white/15" />
            <p className="text-xs text-asfion-orange italic hidden md:block whitespace-nowrap">
              Gestión integral del campo.
            </p>
          </div>

          {/* Acciones + sesión */}
          <div className="flex items-center gap-3">
            {showAdmin && (
              <>
                <button
                  onClick={() => setView(v => (v === 'admin' ? 'modules' : 'admin'))}
                  className={`inline-flex items-center gap-1.5 px-2 sm:px-3 py-2 rounded-lg text-xs font-bold transition ${
                    view === 'admin'
                      ? 'bg-asfion-orange text-asfion-navyDeep'
                      : 'bg-white/5 text-asfion-orange hover:bg-asfion-orange/20 ring-1 ring-asfion-orange/30'
                  }`}
                  title={view === 'admin' ? 'Volver al tablero' : 'Gestión de clientes'}
                >
                  <UsersIcon size={13} />
                  <span className="hidden sm:inline">
                    {view === 'admin' ? 'Tablero' : 'Clientes'}
                  </span>
                </button>
                <button
                  onClick={() => setView(v => (v === 'billing' ? 'modules' : 'billing'))}
                  className={`inline-flex items-center gap-1.5 px-2 sm:px-3 py-2 rounded-lg text-xs font-bold transition ${
                    view === 'billing'
                      ? 'bg-asfion-orange text-asfion-navyDeep'
                      : 'bg-white/5 text-asfion-orange hover:bg-asfion-orange/20 ring-1 ring-asfion-orange/30'
                  }`}
                  title={view === 'billing' ? 'Volver al tablero' : 'Panel de cobranzas'}
                >
                  <ShieldIcon size={13} />
                  <span className="hidden sm:inline">
                    {view === 'billing' ? 'Tablero' : 'Cobranzas'}
                  </span>
                </button>
              </>
            )}
            <button
              onClick={refresh}
              disabled={!dashboardEnabled}
              className="p-2 rounded-lg text-white/70 hover:text-white hover:bg-white/5 transition disabled:opacity-40"
              title={loading ? "Reiniciar actualización" : "Refrescar datos"}
            >
              <RefreshCwIcon size={18} className={loading ? 'animate-spin' : ''} />
            </button>

            {/* Separador */}
            <div className="h-8 w-px bg-white/15" />

            {/* Sesión: avatar + email */}
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-full bg-asfion-orange text-asfion-navyDeep font-extrabold grid place-items-center shadow-sm">
                {initials}
              </div>
              <div className="text-right hidden sm:block leading-tight">
                <p className="text-[10px] uppercase tracking-wider text-white/50 font-semibold">Sesión</p>
                <p className="text-sm font-semibold truncate max-w-[200px]" title={user?.email ?? ''}>
                  {user?.email ?? '—'}
                </p>
              </div>
            </div>

            <button
              onClick={signOut}
              className="p-2 rounded-lg text-white/60 hover:text-white hover:bg-white/5 transition"
              title="Cerrar sesión"
            >
              <LogOutIcon size={18} />
            </button>
          </div>
        </div>
      </header>

      {/* Un solo cliente por vez: global para superadmin, limitado para lector. */}
      {puedeElegirCliente && view === 'modules' && (
        <ClienteScopeSelector
          soloLectura={lecturaLimitada}
          clientes={clientesDisponibles.map(cliente => ({ id: cliente.id, nombre: cliente.nombre }))}
          clienteId={clienteSeleccionadoId}
          loading={clientesLoading}
          error={clientesError}
          onChange={cambiarCliente}
          onRetry={() => setClientesNonce(n => n + 1)}
        />
      )}

      {/* Tabs por módulo — solo en la vista de operaciones (la de billing
          es una página independiente sin tabs). */}
      {view === 'modules' && (
        <>
          <ModuleTabs
            active={modulo}
            onChange={setModulo}
            enabledModules={modulosDashboard}
          />
          {modulo !== 'tareas' && (
            <CampaniaOperativaBar
              campanias={campaniasOperativas}
              seleccionada={campaniaSeleccionada}
              onChange={setCampaniaId}
            />
          )}
        </>
      )}

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {data && (loading || lastUpdatedAt) && modulo !== 'tareas' && (
          <div className="flex flex-wrap items-center justify-end gap-3 text-xs text-asfion-muted">
            {loading && !offline && (
              <span className="font-semibold text-asfion-orange">Actualizando datos…</span>
            )}
            {lastUpdatedAt && <span>
              Última actualización confirmada:{' '}
              <strong className="font-semibold tabular-nums text-asfion-navyDeep">
                {formatCachedAt(lastUpdatedAt)}
              </strong>
            </span>}
            {view === 'modules' && lastUpdatedAt && (
              <button
                type="button"
                onClick={exportarExcel}
                disabled={exportandoExcel || !cargaCompleta}
                className="inline-flex items-center gap-1.5 rounded-lg border border-asfion-orange/40 bg-white px-3 py-1.5 font-bold text-asfion-navyDeep hover:bg-asfion-orangeSoft/30 disabled:opacity-50"
              >
                <DownloadIcon size={14} />
                {exportandoExcel ? 'Generando Excel…' : 'Exportar Excel completo'}
              </button>
            )}
          </div>
        )}

        {exportError && (
          <div className="rounded-xl border border-asfion-danger/30 bg-asfion-danger/10 px-4 py-3 text-sm text-asfion-danger">
            <strong>Error al exportar Excel:</strong> {exportError}
          </div>
        )}

        {/* Si existe cache lo podemos pintar para acelerar la apertura, pero
            nunca lo presentamos como si ya fuera la respuesta actual. */}
        {loading && data && cachedAt && !offline && (
          <div className="rounded-xl border border-asfion-orange/30 bg-asfion-orangeSoft/25 px-4 py-3 text-sm text-asfion-navyDeep">
            <strong>Actualizando información</strong> — verificando en línea los datos guardados del{' '}
            <span className="tabular-nums font-semibold">{formatCachedAt(cachedAt)}</span>.
          </div>
        )}

        {/* Estado de error global */}
        {error && (
          <div className="rounded-xl border border-asfion-danger/30 bg-asfion-danger/10 px-4 py-3 text-sm text-asfion-danger">
            <strong>{data ? 'No se pudo completar la actualización:' : 'Error cargando datos:'}</strong> {error}
            <button onClick={refresh} className="ml-3 underline font-semibold">
              Reintentar
            </button>
          </div>
        )}

        {/* Banner "Sin conexión" — visible cuando estamos mostrando data
            del cache offline. Cuando vuelve la red, refresh() la actualiza
            y este banner desaparece. */}
        {offline && cachedAt && (
          <div className="rounded-xl border border-asfion-orange/40 bg-asfion-orangeSoft/40 px-4 py-3 text-sm text-asfion-navyDeep flex flex-wrap items-center gap-3">
            <span className="text-base">📡</span>
            <div className="flex-1 min-w-0">
              <strong>Sin conexión</strong> — mostrando datos del{' '}
              <span className="tabular-nums font-semibold">{formatCachedAt(cachedAt)}</span>.
              <span className="text-asfion-muted hidden sm:inline"> Cuando vuelva la señal, refrescá para ver lo último.</span>
            </div>
            <button
              onClick={refresh}
              disabled={loading}
              className="px-3 py-1.5 rounded-lg text-xs font-bold bg-asfion-orange text-white hover:opacity-90 transition disabled:opacity-50"
            >
              Reintentar
            </button>
          </div>
        )}

        {/* Skeleton mientras carga la primera vez (solo en vista operativa) */}
        {view === 'modules' && loading && !data && <LoadingSkeleton />}

        {/* Vista de cobranzas (solo super-admin) */}
        {view === 'billing' && showAdmin && <BillingAdminPage />}
        {view === 'admin'   && showAdmin && <ClientesAdminPage />}

        {/* Vista operativa. Los paneles habilitados quedan montados aunque no
            estén visibles: al volver a una pestaña conserva sus filtros. */}
        {view === 'modules' && data && moduloHabilitado && (
          <>
            {modulosDashboard.includes('pariciones') && (
              <ModulePane {...propsPanel('pariciones')}>
                <ParicionesPage
                  key={campaniaSeleccionada.id}
                  pariciones={scoped.pariciones}
                  campos={d.campos}
                  resumenServicio={scoped.resumenServicio}
                  tactos={scoped.tactos}
                  mortandad={d.mortandad}
                  campaniasReproductivas={[reproductivaSeleccionada]}
                />
              </ModulePane>
            )}
            {modulosDashboard.includes('lluvias') && (
              <ModulePane {...propsPanel('lluvias')}>
                <LluviasPage key={campaniaSeleccionada.id} lluvias={scoped.lluvias} campos={d.campos} />
              </ModulePane>
            )}
            {modulosDashboard.includes('mortandad') && (
              <ModulePane {...propsPanel('mortandad')}>
                <MortandadPage
                  key={campaniaSeleccionada.id}
                  mortandad={scoped.mortandad}
                  pariciones={scoped.pariciones}
                  campos={d.campos}
                />
              </ModulePane>
            )}
            {modulosDashboard.includes('pastoreo') && (
              <ModulePane {...propsPanel('pastoreo')}>
                <PastoreoModule
                  key={campaniaSeleccionada.id}
                  pastoreo={scoped.pastoreo}
                  pastoreoCiclos={scoped.pastoreoCiclos}
                  mortandad={scoped.mortandad}
                  campos={d.campos}
                  circuitos={d.circuitos}
                  corrales={scoped.corrales}
                />
              </ModulePane>
            )}
            {modulosDashboard.includes('compras') && (
              <ModulePane {...propsPanel('compras')}>
                <ComprasPage key={campaniaSeleccionada.id} compras={scoped.compras} campos={d.campos} />
              </ModulePane>
            )}
            {modulosDashboard.includes('ventas') && (
              <ModulePane {...propsPanel('ventas')}>
                <VentasPage key={campaniaSeleccionada.id} ventas={scoped.ventas} campos={d.campos} />
              </ModulePane>
            )}
            {modulosDashboard.includes('prenez') && (
              <ModulePane {...propsPanel('prenez')}>
                <PrenezPage key={campaniaSeleccionada.id} tactos={scoped.tactos} />
              </ModulePane>
            )}
            {modulosDashboard.includes('ndvi') && (
              <ModulePane {...propsPanel('ndvi')}>
                <NdviPage key={campaniaSeleccionada.id} mediciones={scoped.ndvi} campos={d.campos.map(c => c.nombre)} />
              </ModulePane>
            )}
            {modulosDashboard.includes('tareas') && (
              <ModulePane {...propsPanel('tareas')}>
                <TareasPage
                  active={modulo === 'tareas'}
                  clienteId={dataClienteId}
                  userEmail={user?.email ?? ''}
                  isSuperAdmin={showAdmin}
                />
              </ModulePane>
            )}
          </>
        )}

        <footer className="text-center text-xs text-asfion-muted py-6">
          ASFION · Dashboard v0.4 · Conectado a Supabase
        </footer>
      </main>
    </div>
  );
}

function ModulePane({ active, listo, loading, onRetry, children }: {
  active: boolean;
  listo: boolean;
  loading: boolean;
  onRetry: () => void;
  children: React.ReactNode;
}) {
  return (
    <section className={active ? 'block' : 'hidden'} aria-hidden={!active}>
      {listo ? children : (
        <div className="rounded-xl border border-asfion-borderSoft bg-white p-5 text-sm" role="status">
          {loading ? 'Cargando datos de este módulo…' : 'No se pudieron confirmar los datos de este módulo.'}
          {!loading && <button className="ml-3 font-semibold underline" onClick={onRetry}>Reintentar</button>}
        </div>
      )}
    </section>
  );
}

// Fecha explícita: evita que "recién" se interprete como una confirmación de
// datos frescos cuando en realidad provienen del cache local.
function formatCachedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  const dd = pad(d.getDate());
  const mm = pad(d.getMonth() + 1);
  const yyyy = d.getFullYear();
  const hh = pad(d.getHours());
  const mn = pad(d.getMinutes());
  return `${dd}/${mm}/${yyyy} ${hh}:${mn}`;
}

function adminScopeStorageKey(email: string | undefined | null): string {
  return `asfion:admin-cliente:${(email ?? 'sin-email').toLowerCase().trim()}`;
}

function modulesStorageKey(email: string | undefined | null): string {
  return `asfion:cliente-modulos:${(email ?? 'sin-email').toLowerCase().trim()}`;
}

function readModulesCache(email: string | undefined | null): string[] | null {
  try {
    const raw = window.localStorage.getItem(modulesStorageKey(email));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : null;
  } catch {
    return null;
  }
}

function writeModulesCache(email: string | undefined | null, modules: readonly string[]): void {
  try {
    window.localStorage.setItem(modulesStorageKey(email), JSON.stringify(modules));
  } catch {
    // El dashboard sigue funcionando aunque el navegador bloquee storage.
  }
}

/** Conserva el módulo actual y deja el tenant visible/compartible en la URL. */
function writeClienteToUrl(clienteId: string): void {
  const url = new URL(window.location.href);
  url.searchParams.set('cliente', clienteId);
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

function LoadingSkeleton() {
  return (
    <div className="space-y-6 animate-pulse">
      <div className="h-12 bg-white rounded-xl" />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map(i => (
          <div key={i} className="h-28 bg-white rounded-xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="h-72 bg-white rounded-xl lg:col-span-2" />
        <div className="h-72 bg-white rounded-xl" />
      </div>
      <div className="h-96 bg-white rounded-xl" />
    </div>
  );
}
