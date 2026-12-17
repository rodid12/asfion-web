// Hook único que carga TODOS los módulos del dashboard en paralelo:
// catálogos + pariciones + lluvias + mortandad + pastoreo + compras + ventas + NDVI.
//
// Es deliberadamente eager — la app real maneja <10k filas totales por
// cliente, y traer todo de una vez evita "click → spinner" cada vez que
// el usuario cambia de tab. Si en el futuro escalamos a 100k+, partimos
// en hooks por módulo y cargamos on-demand.
//
// OFFLINE: después de cada fetch exitoso guardamos la `DashboardData`
// entera en IndexedDB. Si el próximo load no tiene internet, el hook
// restaura desde ese cache. Solo expone `offline=true` cuando la API del
// navegador confirma que no hay red. Un error de permisos o de un módulo se
// informa como error de actualización, nunca como una falsa falta de señal.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CampaniaOperativa, CampaniaReproductiva, Campo, Circuito, Compra, Corral, Lluvia, Mortandad, NdviPastura, Paricion, Pastoreo, PastoreoCiclo, ResumenServicio, Tacto, Venta } from './types';
import {
  fetchCampos,
  fetchCampaniasOperativas,
  fetchCampaniasReproductivas,
  fetchCircuitos,
  fetchCompras,
  fetchLluvias,
  fetchMortandad,
  fetchNdvi,
  fetchPariciones,
  fetchPastoreo,
  fetchPastoreoCiclos,
  fetchResumenServicio,
  fetchTactos,
  fetchCorrales,
  fetchVentas,
} from './supabase';
import { loadCache, saveCache } from './offlineCache';
import { setAdminClienteRequestScope } from '@/lib/supabase';
import { esperarConsultaDashboard } from './dashboardLoadControl';

export interface DashboardData {
  campos: Campo[];
  campaniasOperativas: CampaniaOperativa[];
  campaniasReproductivas: CampaniaReproductiva[];
  circuitos: Circuito[];
  pariciones: Paricion[];
  lluvias: Lluvia[];
  mortandad: Mortandad[];
  pastoreo: Pastoreo[];
  pastoreoCiclos: PastoreoCiclo[];
  resumenServicio: ResumenServicio[];
  compras: Compra[];
  ndvi: NdviPastura[];
  tactos: Tacto[];
  corrales: Corral[];
  ventas: Venta[];
}

export interface UseDataResult {
  data: DashboardData | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
  fuentesListas: ReadonlySet<keyof DashboardData>;
  cargaCompleta: boolean;
  /** True si mostramos cache y el navegador confirma que no tiene red. */
  offline: boolean;
  /** Cuándo se guardó el cache que estamos mostrando, en ISO. Null
   *  si la data es fresca de Supabase (no de cache). */
  cachedAt: string | null;
  /** Última respuesta exitosa conocida para el scope actual. Puede ser la
   *  fecha del cache durante una revalidación o la del fetch recién terminado. */
  lastUpdatedAt: string | null;
}

const EMPTY: DashboardData = {
  campos: [],
  campaniasOperativas: [],
  campaniasReproductivas: [],
  circuitos: [],
  pariciones: [],
  lluvias: [],
  mortandad: [],
  pastoreo: [],
  pastoreoCiclos: [],
  resumenServicio: [],
  compras: [],
  ndvi: [],
  tactos: [],
  corrales: [],
  ventas: [],
};

const FETCHERS = {
  campos: fetchCampos,
  campaniasOperativas: fetchCampaniasOperativas,
  campaniasReproductivas: fetchCampaniasReproductivas,
  circuitos: fetchCircuitos,
  pariciones: fetchPariciones,
  lluvias: fetchLluvias,
  mortandad: fetchMortandad,
  pastoreo: fetchPastoreo,
  pastoreoCiclos: fetchPastoreoCiclos,
  resumenServicio: fetchResumenServicio,
  compras: fetchCompras,
  ndvi: fetchNdvi,
  tactos: fetchTactos,
  corrales: fetchCorrales,
  ventas: fetchVentas,
} satisfies Record<keyof DashboardData, (cliente?: string, signal?: AbortSignal) => Promise<unknown>>;
const FUENTES = Object.keys(FETCHERS) as Array<keyof DashboardData>;
const SIN_FUENTES: ReadonlySet<keyof DashboardData> = new Set();
const LIMITE_ACTUALIZACION_MS = 18_000;

export function useDashboardData(
  cacheScope: string,
  clienteId?: string,
  enabled = true,
  permiteCacheOffline = true,
): UseDataResult {
  const [data, setData] = useState<DashboardData | null>(null);
  const [dataScope, setDataScope] = useState<string | null>(null);
  const [fuentesListas, setFuentesListas] = useState<ReadonlySet<keyof DashboardData>>(SIN_FUENTES);
  const scopeActual = `${cacheScope}|${clienteId ?? ''}|${enabled ? '1' : '0'}`;
  const coincideScope = dataScope === scopeActual;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const refresh = useCallback(() => setNonce(n => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    const control = new AbortController();

    if (!enabled) {
      setAdminClienteRequestScope(null);
      setData(null);
      setFuentesListas(SIN_FUENTES);
      setLoading(false);
      setError(null);
      setOffline(false);
      setCachedAt(null);
      setLastUpdatedAt(null);
      return;
    }
    setAdminClienteRequestScope(clienteId ?? null);

    // Solo conservar respuestas anteriores del mismo usuario y cliente.
    // Las cuentas con acceso asignado nunca leen ni graban IndexedDB.
    const baseline = coincideScope ? data : null;
    let fresh = { ...(baseline ?? EMPTY) };
    const disponibles = new Set(baseline ? fuentesListas : []);
    const exitos = new Set<keyof DashboardData>();
    const fallas: string[] = [];
    let terminado = false;
    let cacheRestaurado = false;
    setLoading(true);
    setError(null);
    setOffline(false);
    if (!baseline) {
      setData(null);
      setFuentesListas(SIN_FUENTES);
      setCachedAt(null);
      setLastUpdatedAt(null);
    }

    const pintar = () => {
      if (cancelled) return;
      setDataScope(scopeActual);
      setFuentesListas(new Set(disponibles));
      setData({ ...fresh });
    };

    // Abrir IndexedDB no frena la red. Nunca pisamos una respuesta fresca
    // con datos que llegaron tarde del disco.
    if (!baseline && permiteCacheOffline) {
      void loadCache(cacheScope).then(cached => {
        if (!cached || cancelled || terminado || exitos.size > 0) return;
        cacheRestaurado = true;
        fresh = { ...cached.data };
        FUENTES.forEach(fuente => disponibles.add(fuente));
        setCachedAt(cached.savedAt);
        setLastUpdatedAt(cached.savedAt);
        pintar();
      });
    }

    const timeout = setTimeout(() => {
      control.abort(new Error('La consulta tardó demasiado.'));
    }, LIMITE_ACTUALIZACION_MS);

    // Actualizamos cada fuente al llegar. El límite común también libera
    // "Actualizar" si una consulta no devolvió ningún resultado.
    void Promise.all(FUENTES.map(async fuente => {
      try {
        const resultado = await esperarConsultaDashboard<unknown>(FETCHERS[fuente](clienteId, control.signal), control.signal);
        if (cancelled) return;
        (fresh[fuente] as unknown) = resultado;
        exitos.add(fuente);
        disponibles.add(fuente);
        pintar();
      } catch (e) {
        if (cancelled) return;
        const motivo = e instanceof Error ? e.message : String(e);
        fallas.push(`${fuente}: ${motivo}`);
      }
    })).then(() => {
      terminado = true;
      clearTimeout(timeout);
      if (cancelled) return;
      if (fallas.length === 0) {
        setCachedAt(null);
        setLastUpdatedAt(new Date().toISOString());
        if (permiteCacheOffline) void saveCache(fresh, cacheScope);
      } else if (exitos.size === 0 && (baseline || cacheRestaurado) && navigator.onLine === false) {
        setOffline(true);
      } else {
        setError(fallas.join(' · '));
      }
      setLoading(false);
    });

    return () => {
      cancelled = true;
      clearTimeout(timeout);
      control.abort();
    };
    // data y fuentesListas son el snapshot del scope al iniciar la consulta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce, cacheScope, clienteId, enabled, scopeActual, permiteCacheOffline]);

  return {
    data: coincideScope ? data : null,
    fuentesListas: coincideScope ? fuentesListas : SIN_FUENTES,
    cargaCompleta: coincideScope && fuentesListas.size === FUENTES.length && !error && !loading,
    loading: enabled && (loading || (!coincideScope && !error)),
    error,
    offline: coincideScope && offline,
    cachedAt: coincideScope ? cachedAt : null,
    lastUpdatedAt: coincideScope ? lastUpdatedAt : null,
    refresh,
  };
}

export { EMPTY as EMPTY_DATA };
