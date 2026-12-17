// Fetchers de Supabase para el dashboard.
//
// El dashboard solo LEE — no escribe nada. Por eso este módulo es chico:
// solo selects con orden y limit. Para usuarios normales, RLS de Supabase
// filtra por cliente_id automáticamente. Para super-administradores, cada
// fetch recibe además el cliente elegido y agrega un `.eq('cliente_id', ...)`
// explícito: tener permiso multi-tenant nunca implica mezclar sus datos.
//
// Los mappers convierten snake_case del DB al camelCase de los tipos UI,
// que son los mismos que usaba el mock data — así el resto del dashboard
// (charts, tabla, kpis) NO requiere ningún cambio.

import { supabase } from '@/lib/supabase';
import type {
  Campo,
  CampaniaOperativa,
  CampaniaReproductiva,
  Circuito,
  Compra,
  Lluvia,
  Mortandad,
  NdviPastura,
  Paricion,
  Pastoreo,
  PastoreoCiclo,
  ResumenServicio,
  Tacto,
  Corral,
  Venta,
} from './types';
import {
  mapRow,
  CAMPO_SCHEMA,
  PARICION_SCHEMA,
  LLUVIA_SCHEMA,
  MORTANDAD_SCHEMA,
  PASTOREO_SCHEMA,
  COMPRA_SCHEMA,
  VENTA_SCHEMA,
  CIRCUITO_SCHEMA,
  CAMPANIA_REPRODUCTIVA_SCHEMA,
  CAMPANIA_OPERATIVA_SCHEMA,
} from './mapRow.canonical';
import type {
  ParicionCanonical,
  LluviaCanonical,
  MortandadCanonical,
  PastoreoCanonical,
  CompraCanonical,
  VentaCanonical,
  CampaniaReproductivaCanonical,
  CampaniaOperativaCanonical,
} from './types.canonical';

// ----------------------------------------------------------------------------
// Paginación
// ----------------------------------------------------------------------------
//
// Supabase tiene un límite por defecto de 1000 rows por query. Si la tabla
// pasa de eso (pariciones tiene 2500+, mortandad llega a 200+, etc.), el
// dashboard mostraba data truncada — y los KPIs salían a ~40% del valor real.
//
// Esta helper itera con .range() hasta que la página llega vacía o más
// chica que el page size. Devuelve todas las rows en un solo array.
//
// Uso: const data = await fetchAllPaginated('pariciones', q => q.order('fecha', { ascending: false }));

// Páginas moderadas: en clientes con varios miles de eventos, pedir 1000 filas
// más un COUNT exacto podía superar el statement_timeout de Supabase. 500
// mantiene cada consulta liviana sin truncar resultados.
const PAGE_SIZE = 500;

type QueryBuilder = ReturnType<ReturnType<typeof supabase.from>['select']>;

async function fetchAllPaginated<T = any>(
  table: string,
  applyOrder: (q: QueryBuilder) => QueryBuilder,
  clienteId?: string,
  signal?: AbortSignal,
): Promise<T[]> {
  // Evitamos `count: 'exact'`: con RLS, Postgres debía evaluar todas las filas
  // antes de devolver la primera página y en algunos teléfonos terminaba en
  // "canceling statement due to statement timeout". Recorremos páginas hasta
  // recibir una incompleta. Es apenas más secuencial pero mucho más confiable.
  const all: T[] = [];
  let pageIdx = 0;

  while (true) {
    let page: T[] | null = null;
    let lastError: unknown = null;

    // Un timeout transitorio reintenta la misma página dos veces. Nunca avanza
    // el offset hasta haber recibido la página completa.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (signal?.aborted) throw signal.reason ?? new Error('Consulta cancelada.');
      const base = conCancelacion(withClienteScope(supabase.from(table).select('*'), clienteId), signal);
      const ordered = applyOrder(base);
      const start = pageIdx * PAGE_SIZE;
      const { data, error } = await ordered.range(start, start + PAGE_SIZE - 1);
      if (!error) {
        page = (data ?? []) as T[];
        break;
      }

      lastError = error;
      const message = String(error.message ?? error).toLowerCase();
      const isTimeout = error.code === '57014' || message.includes('statement timeout');
      if (!isTimeout || attempt === 2) break;
      await new Promise(resolve => setTimeout(resolve, 250 * (attempt + 1)));
    }

    if (page == null) throw lastError;
    all.push(...page);
    if (page.length < PAGE_SIZE) return all;

    pageIdx += 1;
    if (pageIdx > 2000) {
      throw new Error(`fetchAllPaginated(${table}): más de 1M filas, abortando`);
    }
  }
}

/**
 * Aplica el tenant elegido por un super-admin directamente en PostgREST.
 * Para usuarios normales clienteId queda undefined y RLS continúa siendo la
 * fuente de verdad. Nunca filtramos en memoria: ninguna fila de otro cliente
 * debe viajar al browser cuando se está visualizando un tenant concreto.
 */
function conCancelacion<T extends { abortSignal: (signal: AbortSignal) => T }>(query: T, signal?: AbortSignal): T {
  return signal ? query.abortSignal(signal) : query;
}

function withClienteScope<T>(query: T, clienteId?: string): T {
  return clienteId
    ? (query as T & { eq: (column: string, value: string) => T }).eq('cliente_id', clienteId)
    : query;
}

// Mappers de DB → tipo TS. Ahora son one-liners gracias a mapRow + SCHEMAs
// canónicos (asfion-web/src/data/mapRow.canonical.ts). Cuando agregás una
// columna nueva al schema canonical, este mapper se actualiza automático.
//
// Para campos específicos del dashboard (no canónicos) — ej. syncState en
// Paricion, gpsLat/gpsLon en Mortandad — el mapper devuelve `{...canonical, ...extras}`.

function rowToCampo(r: any): Campo {
  return mapRow<Campo>(r, CAMPO_SCHEMA);
}

function rowToParicion(r: any): Paricion {
  // syncState siempre es 'synced' en el dashboard — solo leemos rows ya
  // sincronizados desde la app móvil. El campo viene del repo web (no canonical).
  return {
    ...mapRow<ParicionCanonical>(r, PARICION_SCHEMA),
    syncState: 'synced',
  };
}

export async function fetchCampos(clienteId?: string, signal?: AbortSignal): Promise<Campo[]> {
  const query = withClienteScope(
    supabase.from('campos').select('id, nombre, stock_inicial_vacas'),
    clienteId,
  );
  const { data, error } = await conCancelacion(query, signal)
    .order('nombre');
  if (error) throw new Error(`fetchCampos: ${error.message}`);
  return (data ?? []).map(rowToCampo);
}

// =============================================================================
// Campañas reproductivas (migration 0030)
// =============================================================================

function rowToCampaniaReproductiva(r: any): CampaniaReproductiva {
  return mapRow<CampaniaReproductivaCanonical>(r, CAMPANIA_REPRODUCTIVA_SCHEMA);
}

export async function fetchCampaniasReproductivas(clienteId?: string, signal?: AbortSignal): Promise<CampaniaReproductiva[]> {
  const query = withClienteScope(
    supabase.from('campanias_reproductivas').select('id, nombre, servicio_anio, fecha_inicio, fecha_fin, activa'),
    clienteId,
  );
  const { data, error } = await conCancelacion(query, signal)
    .order('activa', { ascending: false })
    .order('fecha_inicio', { ascending: false });

  if (error) {
    const msg = String(error.message ?? error).toLowerCase();
    if (msg.includes('does not exist') || msg.includes('relation') || error.code === '42P01') {
      console.warn('Tabla campanias_reproductivas no existe todavía — aplicá migration 0030');
      return [];
    }
    throw new Error(`fetchCampaniasReproductivas: ${error.message}`);
  }
  return (data ?? []).map(rowToCampaniaReproductiva);
}

function rowToCampaniaOperativa(r: any): CampaniaOperativa {
  return mapRow<CampaniaOperativaCanonical>(r, CAMPANIA_OPERATIVA_SCHEMA);
}

export async function fetchCampaniasOperativas(clienteId?: string, signal?: AbortSignal): Promise<CampaniaOperativa[]> {
  const query = withClienteScope(
    supabase.from('campanias_operativas').select('id, nombre, fecha_inicio, fecha_fin, activa'),
    clienteId,
  );
  const { data, error } = await conCancelacion(query, signal)
    .order('activa', { ascending: false })
    .order('fecha_inicio', { ascending: false });

  if (error) {
    const msg = String(error.message ?? error).toLowerCase();
    // Permite desplegar el frontend antes de ejecutar migration 0036.
    if (msg.includes('does not exist') || msg.includes('relation') || error.code === '42P01' || error.code === 'PGRST205') {
      return [];
    }
    throw new Error(`fetchCampaniasOperativas: ${error.message}`);
  }
  return (data ?? []).map(rowToCampaniaOperativa);
}

/**
 * Trae todas las pariciones visibles al usuario logueado, paginadas. RLS
 * filtra usuarios normales; el scope explícito filtra super-administradores.
 */
export async function fetchPariciones(clienteId?: string, signal?: AbortSignal): Promise<Paricion[]> {
  try {
    const rows = await fetchAllPaginated<any>('pariciones',
      q => q.order('fecha', { ascending: false }).order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToParicion);
  } catch (err: any) {
    throw new Error(`fetchPariciones: ${err?.message ?? err}`);
  }
}

// =============================================================================
// Lluvias
// =============================================================================

function rowToLluvia(r: any): Lluvia {
  // El dashboard recibe `pluviometro_nombre` (computado por una view o join)
  // mientras que el canonical schema espera `pluviometro` directo. Reescribimos
  // antes de pasar a mapRow para que el SCHEMA sirva.
  return mapRow<Lluvia>(
    { ...r, pluviometro: r.pluviometro_nombre ?? r.pluviometro ?? '' },
    LLUVIA_SCHEMA,
  );
}

export async function fetchLluvias(clienteId?: string, signal?: AbortSignal): Promise<Lluvia[]> {
  try {
    const rows = await fetchAllPaginated<any>('lluvias',
      q => q.order('fecha', { ascending: false }).order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToLluvia);
  } catch (err: any) {
    throw new Error(`fetchLluvias: ${err?.message ?? err}`);
  }
}

// =============================================================================
// Mortandad
// =============================================================================

function rowToMortandad(r: any): Mortandad {
  // GPS está aplanado en el dashboard (no en el canonical). Lo agregamos
  // como extra después de mapRow para mantener el spec canónico limpio.
  return {
    ...mapRow<MortandadCanonical>(r, MORTANDAD_SCHEMA),
    gpsLat:        r.gps_lat        != null ? Number(r.gps_lat)        : undefined,
    gpsLon:        r.gps_lon        != null ? Number(r.gps_lon)        : undefined,
    gpsAccuracyM:  r.gps_accuracy_m != null ? Number(r.gps_accuracy_m) : undefined,
    fotos:         Array.isArray(r.fotos) ? r.fotos.map(String) : undefined,
  };
}

export async function fetchMortandad(clienteId?: string, signal?: AbortSignal): Promise<Mortandad[]> {
  try {
    const rows = await fetchAllPaginated<any>('mortandad',
      q => q.order('fecha', { ascending: false }).order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToMortandad);
  } catch (err: any) {
    throw new Error(`fetchMortandad: ${err?.message ?? err}`);
  }
}

// =============================================================================
// Pastoreo (stay log)
// =============================================================================

function rowToPastoreo(r: any): Pastoreo {
  return mapRow<Pastoreo>(r, PASTOREO_SCHEMA);
}

export async function fetchPastoreo(clienteId?: string, signal?: AbortSignal): Promise<Pastoreo[]> {
  try {
    const rows = await fetchAllPaginated<any>('pastoreo',
      q => q.order('fecha_entrada', { ascending: false }).order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToPastoreo);
  } catch (err: any) {
    throw new Error(`fetchPastoreo: ${err?.message ?? err}`);
  }
}

// =============================================================================
// Pastoreo Ciclos (migration 0018) — Largada / Control / Final
// =============================================================================

function num(v: any): number | undefined {
  return v != null ? Number(v) : undefined;
}

function rowToPastoreoCiclo(r: any): PastoreoCiclo {
  return {
    id: r.id,
    campoId: r.campo_id ?? undefined,
    campoNombre: r.campo_nombre,
    circuitoNombre: r.circuito_nombre,
    categoria: r.categoria,
    hasCircuito:                       num(r.has_circuito),
    cantAnimales:                      num(r.cant_animales),
    cargaCaHa:                         num(r.carga_ca_ha),
    // Largada
    fechaIngreso:                      r.fecha_ingreso ?? undefined,
    pesoPromIngresoSinDesbaste:        num(r.peso_prom_ingreso_sin_desbaste),
    kgNetoIngresoDesbaste:             num(r.kg_neto_ingreso_desbaste),
    kgTotalesCarneIngreso:             num(r.kg_totales_carne_ingreso),
    cargaKgCarneHaReal:                num(r.carga_kg_carne_ha_real),
    // Control
    fechaControl:                      r.fecha_control ?? undefined,
    cantControl:                       num(r.cant_control),
    kgNetoControl:                     num(r.kg_neto_control),
    kgTotalesCarneControl:             num(r.kg_totales_carne_control),
    kgCarneProducidosAnimalControl:    num(r.kg_carne_producidos_animal_control),
    diasPastoreoControl:               num(r.dias_pastoreo_control),
    gdpvControl:                       num(r.gdpv_control),
    kgCarneProducidosHaControl:        num(r.kg_carne_producidos_ha_control),
    // Final
    fechaEncierre:                     r.fecha_encierre ?? undefined,
    cantFinal:                         num(r.cant_final),
    kgNetoFinal:                       num(r.kg_neto_final),
    kgTotalesCarneFinal:               num(r.kg_totales_carne_final),
    kgCarneProducidosAnimalFinal:      num(r.kg_carne_producidos_animal_final),
    diasPastoreoFinal:                 num(r.dias_pastoreo_final),
    gdpvFinal:                         num(r.gdpv_final),
    kgCarneProducidosHaFinal:          num(r.kg_carne_producidos_ha_final),
    observaciones:                     r.observaciones ?? undefined,
    creadoPorEmail:                    r.creado_por_email ?? undefined,
    createdAt:                         r.created_at,
  };
}

// =============================================================================
// Resumen Mermas Servicio (migration 0020)
// =============================================================================

function rowToResumenServicio(r: any): ResumenServicio {
  return {
    id: r.id,
    campaniaId: r.campania_id ?? undefined,
    servicioAnio: r.servicio_anio,
    campo: r.campo,
    tropa: r.tropa,
    prenadas:                num(r.prenadas),
    vaciasRetacto:           num(r.vacias_retacto),
    prenadasRetacto:         num(r.prenadas_retacto),
    nptAbortosRetacto:       num(r.npt_abortos_retacto),
    mortandadVientres:       num(r.mortandad_vientres),
    ternerosSenalados:       num(r.terneros_senalados),
    ternerosSinSenalar:      num(r.terneros_sin_senalar),
    recuentoSalidaTerneros:  num(r.recuento_salida_terneros),
    vacasDuranteServicio:    num(r.vacas_durante_servicio),
    ternerosNacidos:         num(r.terneros_nacidos),
    ternerosVivos:           num(r.terneros_vivos),
    mermaTrParicion:         num(r.merma_tr_paricion),
    mermaTrDestete:          num(r.merma_tr_destete),
    pctAbortosNpt:           num(r.pct_abortos_npt),
    pctMortVientres:         num(r.pct_mort_vientres),
    pctMortTernSenalados:    num(r.pct_mort_tern_senalados),
    pctMortTernSinSenal:     num(r.pct_mort_tern_sin_senal),
    pctDesteteSobrePrenado:  num(r.pct_destete_sobre_prenado),
    observaciones:           r.observaciones ?? undefined,
    createdAt:               r.created_at,
  };
}

export async function fetchResumenServicio(clienteId?: string, signal?: AbortSignal): Promise<ResumenServicio[]> {
  try {
    const rows = await fetchAllPaginated<any>('pariciones_resumen_servicio',
      q => q.order('servicio_anio', { ascending: false }).order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToResumenServicio);
  } catch (err: any) {
    if (/relation "pariciones_resumen_servicio" does not exist/i.test(err?.message ?? '')) {
      console.warn('fetchResumenServicio: tabla aún no creada — corré migration 0020');
      return [];
    }
    throw new Error(`fetchResumenServicio: ${err?.message ?? err}`);
  }
}

export async function fetchPastoreoCiclos(clienteId?: string, signal?: AbortSignal): Promise<PastoreoCiclo[]> {
  try {
    const rows = await fetchAllPaginated<any>('pastoreo_ciclos',
      q => q.order('fecha_ingreso', { ascending: false }).order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToPastoreoCiclo);
  } catch (err: any) {
    // Fallback graceful si la tabla todavía no existe en la DB del cliente
    // (migración 0018 no aplicada): devolvemos array vacío para que el
    // dashboard renderee el EmptyModule en lugar de explotar.
    if (/relation "pastoreo_ciclos" does not exist/i.test(err?.message ?? '')) {
      console.warn('fetchPastoreoCiclos: tabla pastoreo_ciclos aún no creada — corré migration 0018');
      return [];
    }
    throw new Error(`fetchPastoreoCiclos: ${err?.message ?? err}`);
  }
}

// =============================================================================
// Compras (migration 0004)
// =============================================================================

function rowToCompra(r: any): Compra {
  return mapRow<Compra>(r, COMPRA_SCHEMA);
}

export async function fetchCompras(clienteId?: string, signal?: AbortSignal): Promise<Compra[]> {
  try {
    const rows = await fetchAllPaginated<any>('compras',
      q => q.order('fecha', { ascending: false }).order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToCompra);
  } catch (err: any) {
    throw new Error(`fetchCompras: ${err?.message ?? err}`);
  }
}

// =============================================================================
// Ventas (migration 0031)
// =============================================================================

function rowToVenta(r: any): Venta {
  return mapRow<VentaCanonical>(r, VENTA_SCHEMA);
}

export async function fetchVentas(clienteId?: string, signal?: AbortSignal): Promise<Venta[]> {
  try {
    const rows = await fetchAllPaginated<any>('ventas',
      q => q.order('fecha', { ascending: false }).order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToVenta);
  } catch (err: any) {
    const msg = String(err?.message ?? err).toLowerCase();
    if (
      msg.includes('does not exist') || msg.includes('relation') || msg.includes('schema cache') ||
      err?.code === '42P01' || err?.code === 'PGRST205'
    ) {
      console.warn('Tabla ventas no existe todavía — aplicá migration 0031');
      return [];
    }
    throw new Error(`fetchVentas: ${err?.message ?? err}`);
  }
}

// =============================================================================
// Circuitos (catálogo — necesario para resolver nombres en charts de pastoreo)
// =============================================================================

function rowToCircuito(r: any): Circuito {
  return mapRow<Circuito>(r, CIRCUITO_SCHEMA);
}

export async function fetchCircuitos(clienteId?: string, signal?: AbortSignal): Promise<Circuito[]> {
  // select() explícito (Q1 audit) — antes select('*') traía columnas que no
  // usamos (created_at, updated_at, etc). Ahorra ~30% bytes en transit.
  const query = withClienteScope(
    supabase.from('circuitos').select('id, campo_id, nombre, hectareas'),
    clienteId,
  );
  const { data, error } = await conCancelacion(query, signal)
    .order('nombre');
  if (error) throw new Error(`fetchCircuitos: ${error.message}`);
  return (data ?? []).map(rowToCircuito);
}

// =============================================================================
// NDVI / Materia Seca (migration 0009)
// =============================================================================

function rowToNdvi(r: any): NdviPastura {
  return {
    id: r.id,
    fecha: r.fecha,
    campo: r.campo,
    circuito: r.circuito,
    lote: r.lote ?? undefined,
    parcelas:   r.parcelas    != null ? Number(r.parcelas)    : undefined,
    hectareas:  r.hectareas   != null ? Number(r.hectareas)   : undefined,
    ndvi:       r.ndvi        != null ? Number(r.ndvi)        : undefined,
    msKgHa:     r.ms_kg_ha    != null ? Number(r.ms_kg_ha)    : undefined,
    msTotalKg:  r.ms_total_kg != null ? Number(r.ms_total_kg) : undefined,
    estado:     r.estado ?? undefined,
    createdAt:  r.created_at,
  };
}

// =============================================================================
// Tactos (Preñez) — migration 0012
// =============================================================================

function rowToTacto(r: any): Tacto {
  return {
    id: r.id,
    rodeo: r.rodeo,
    campo: r.campo ?? undefined,
    campoId: r.campo_id ?? undefined,
    campaniaId: r.campania_id ?? undefined,
    fecha: r.fecha ?? undefined,
    origenTotal:    Number(r.origen_total ?? 0),
    prenezCabeza:   Number(r.prenez_cabeza ?? 0),
    prenezCuerpo:   Number(r.prenez_cuerpo ?? 0),
    prenezCola:     Number(r.prenez_cola ?? 0),
    vacias:         Number(r.vacias ?? 0),
    perdon:         Number(r.perdon ?? 0),
    descarte:       Number(r.descarte ?? 0),
    feedLot:        Number(r.feed_lot ?? 0),
  };
}

export async function fetchTactos(clienteId?: string, signal?: AbortSignal): Promise<Tacto[]> {
  try {
    const rows = await fetchAllPaginated<any>('tactos',
      q => q.order('rodeo', { ascending: true }).order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToTacto);
  } catch (err: any) {
    // La tabla se crea en migration 0012. Si todavía no aplicó, devolvemos
    // array vacío para que el módulo Preñez muestre su empty state sin
    // romper el dashboard.
    const msg = String(err?.message ?? err).toLowerCase();
    if (msg.includes('does not exist') || msg.includes('relation') || err?.code === '42P01') {
      console.warn('Tabla tactos no existe todavía — aplicá migration 0012');
      return [];
    }
    throw new Error(`fetchTactos: ${err?.message ?? err}`);
  }
}

export async function fetchNdvi(clienteId?: string, signal?: AbortSignal): Promise<NdviPastura[]> {
  try {
    const rows = await fetchAllPaginated<any>('ndvi_pasturas',
      q => q.order('fecha', { ascending: false }).order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToNdvi);
  } catch (err: any) {
    // La tabla recién se crea en migration 0009. Si todavía no aplicó,
    // devolvemos array vacío para que el módulo siga funcionando con
    // su empty state en vez de tirar error global.
    const msg = String(err?.message ?? err).toLowerCase();
    if (msg.includes('does not exist') || msg.includes('relation') || err?.code === '42P01') {
      console.warn('Tabla ndvi_pasturas no existe todavía — aplicá migration 0009');
      return [];
    }
    throw new Error(`fetchNdvi: ${err?.message ?? err}`);
  }
}

// =============================================================================
// Cierre de Corrales (Feedlot) — migration 0029
// =============================================================================

function rowToCorral(r: any): Corral {
  return {
    id: r.id,
    etapa:            r.etapa,
    categoria:        r.categoria,
    tropa:            r.tropa,
    establecimiento:  r.establecimiento ?? undefined,
    tipoAnimal:       r.tipo_animal ?? undefined,
    fechaEncierre:    r.fecha_encierre ?? undefined,
    animales:         Number(r.cantidad ?? 0),
    pesoInicial:      Number(r.peso_inicial ?? 0),
    pesoFinal:        Number(r.peso_final ?? 0),
    duracionDias:     Number(r.duracion_dias ?? 0),
    cmsKgPorDia:      Number(r.cms_kg_dia ?? 0),
    cmsPctPv:         Number(r.cms_pct_pv ?? 0),
    adpv:             Number(r.adpv ?? 0),
    ecPromedio:       Number(r.ec_promedio ?? 0),
    racionPesoMs:     Number(r.racion_peso_ms ?? 0),
    alimPesoProducido:Number(r.alim_peso_prod ?? 0),
  };
}

export async function fetchCorrales(clienteId?: string, signal?: AbortSignal): Promise<Corral[]> {
  try {
    const rows = await fetchAllPaginated<any>('cierre_corrales',
      q => q.order('etapa', { ascending: true })
            .order('categoria', { ascending: true })
            .order('tropa', { ascending: true })
            .order('id', { ascending: true }) as QueryBuilder,
      clienteId, signal);
    return rows.map(rowToCorral);
  } catch (err: any) {
    // Tabla se crea en migration 0029 — si no aplicó, devolvemos array
    // vacío para que CorralesPage muestre su empty state sin romper el
    // resto del dashboard.
    const msg = String(err?.message ?? err).toLowerCase();
    if (msg.includes('does not exist') || msg.includes('relation') || err?.code === '42P01') {
      console.warn('Tabla cierre_corrales no existe todavía — aplicá migration 0029');
      return [];
    }
    throw new Error(`fetchCorrales: ${err?.message ?? err}`);
  }
}
