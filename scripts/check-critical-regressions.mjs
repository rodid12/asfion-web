import { readFile } from 'node:fs/promises';

const files = {
  pariciones: new URL('../src/pages/ParicionesPage.tsx', import.meta.url),
  dashboard: new URL('../src/pages/Dashboard.tsx', import.meta.url),
  data: new URL('../src/data/useData.ts', import.meta.url),
  cache: new URL('../src/data/offlineCache.ts', import.meta.url),
  main: new URL('../src/main.tsx', import.meta.url),
  vite: new URL('../vite.config.ts', import.meta.url),
  mortandad: new URL('../src/pages/MortandadPage.tsx', import.meta.url),
  kpis: new URL('../src/components/pariciones/computeKpisLegacy.ts', import.meta.url),
  workbook: new URL('../src/lib/exportWorkbook.ts', import.meta.url),
  mermas: new URL('../src/components/pariciones/MermasPariciones.tsx', import.meta.url),
  filtros: new URL('../src/data/filters.ts', import.meta.url),
  filterBar: new URL('../src/components/FilterBar.tsx', import.meta.url),
  auth: new URL('../src/lib/auth.tsx', import.meta.url),
  packageJson: new URL('../package.json', import.meta.url),
  supabaseData: new URL('../src/data/supabase.ts', import.meta.url),
  tareas: new URL('../src/pages/TareasPage.tsx', import.meta.url),
  tareasData: new URL('../src/data/tareas.ts', import.meta.url),
  moduleTabs: new URL('../src/components/ModuleTabs.tsx', import.meta.url),
  routing: new URL('../src/lib/routing.ts', import.meta.url),
  clientModules: new URL('../src/data/clientModules.ts', import.meta.url),
};

const [pariciones, dashboard, data, cache, main, vite, mortandad, kpis, workbook, mermas, filtros, filterBar, auth, packageJson, supabaseData, tareas, tareasData, moduleTabs, routing, clientModules] = await Promise.all(
  Object.values(files).map(file => readFile(file, 'utf8')),
);

const checks = [
  {
    ok: /if \(campaniaSeleccionada\.activa\)[\s\S]*camposParaKpis:\s*camposVisibles/.test(pariciones),
    message: 'La campaña activa volvió a recalcular el stock desde tactos.',
  },
  {
    ok: /const CACHE_VERSION = 11/.test(cache),
    message: 'El dashboard puede volver a aceptar un cache anterior a la corrección de stock.',
  },
  {
    ok: /setAdminClienteRequestScope\(clienteId \?\? null\)/.test(data) &&
      /setData\(null\)[\s\S]*loadCache\(cacheScope\)/.test(data) &&
      /const refresh = useCallback/.test(data) &&
      /data: coincideScope \? data : null/.test(data) &&
      /const baseline = coincideScope \? data : null/.test(data) &&
      /if \(!baseline && permiteCacheOffline\)/.test(data) &&
      /cancelled = true;[\s\S]*control\.abort\(\)/.test(data),
    message: 'El cambio de cliente puede volver a mostrar datos del tenant anterior.',
  },
  {
    ok: /FUENTES\.map\(async fuente/.test(data) &&
      /exitos\.add\(fuente\)[\s\S]*pintar\(\)/.test(data) &&
      /LIMITE_ACTUALIZACION_MS/.test(data) &&
      /listo \? children/.test(dashboard),
    message: 'El tablero podría esperar a todos los módulos o mostrar KPIs sin una respuesta válida.',
  },
  {
    ok: /loading && data && cachedAt && !offline/.test(dashboard) &&
      /Última actualización confirmada/.test(dashboard) &&
      !/return ['"]recién['"]/.test(dashboard),
    message: 'El cache volvió a presentarse como información fresca sin advertencia.',
  },
  {
    ok: !/controllerchange/.test(main) && !/window\.location\.reload\(\)/.test(main) &&
      !/addEventListener\(['"]focus['"]/.test(main) &&
      /actualizar/.test(main) && /clearAllDashboardCaches/.test(main) &&
      /registerType:\s*['"]prompt['"]/.test(vite) &&
      /clientsClaim:\s*false/.test(vite) && /skipWaiting:\s*false/.test(vite),
    message: 'El dashboard puede volver a recargarse automáticamente al recuperar foco.',
  },
  {
    ok: /navigateFallbackDenylist:[\s\S]*supabase/.test(vite) &&
      /vite build --config vite\.config\.ts/.test(packageJson),
    message: 'El service worker puede volver a interceptar respuestas de Supabase.',
  },
  {
    ok: /if \(ev === ['"]RETACTO['"]\) retactosIds\.add\(p\.id\)/.test(kpis) &&
      /retactos,/.test(kpis),
    message: 'Retacto volvió a quedar fijo en cero en las métricas.',
  },
  {
    ok: /todosEventosIds\.add\(p\.id\)/.test(kpis) &&
      /const totalEventos\s*=\s*todosEventosIds\.size/.test(kpis) &&
      /eventos:\s*totalEventos/.test(kpis),
    message: 'El KPI Eventos volvió a contar solo nacimientos y dejó afuera las muertes/abortos/retactos.',
  },
  {
    ok: /origen: ['"]Mortandad['"]/.test(mortandad) &&
      /origen: ['"]Pariciones['"]/.test(mortandad) &&
      /\.filter\(p => p\.evento === ['"]Muerte['"]\)/.test(mortandad) &&
      /actividadFiltro/.test(mortandad) && /categoriaFiltro/.test(mortandad),
    message: 'Mortandad perdió la vista consolidada o sus filtros operativos.',
  },
  {
    ok: /Exportar Excel completo/.test(dashboard) &&
      /buildDashboardWorkbookBytes/.test(workbook) &&
      /0x04034b50/.test(workbook) && /0x06054b50/.test(workbook) &&
      /Preñez - Tactos/.test(workbook) && /Resumen Pariciones/.test(workbook),
    message: 'Se perdió el Excel consolidado o alguna de sus hojas críticas.',
  },
  {
    ok: /<MermasPariciones data=\{filtrados\}/.test(pariciones) &&
      /title="Mermas"/.test(mermas) && /Retacto/.test(mermas) &&
      /Nacido muerto/.test(mermas) && /Muerte señalado/.test(mermas) &&
      /Math\.floor\(orejano\.size \/ 2\)/.test(mermas) && /Orejano \(÷2\)/.test(mermas) &&
      /Cantidades absolutas/.test(mermas) && !/formatPercent/.test(mermas),
    message: 'El dashboard perdió el desglose de mermas reproductivas.',
  },
  {
    ok: /pctMuerteSenal:\s+stockBase \? muerteSenalado \/ stockBase/.test(kpis) &&
      /pctNacidoMuerto:\s+stockBase \? nacidoMuerto \/ stockBase/.test(kpis) &&
      /pctOrejanos:\s+stockBase \? orejanos \/ stockBase/.test(kpis) &&
      /sx !== ['"]OREJANO['"] && ca === ['"]NACIDO MUERTO['"]/.test(kpis),
    message: 'Las mermas dejaron de usar Stock Base o Nacido muerto volvió a incluir Orejanos.',
  },
  {
    ok: /campoIds:\s*string\[\]/.test(filtros) &&
      /f\.campoIds\.length === 0 \|\| f\.campoIds\.includes\(campoId\)/.test(filtros) &&
      /type="checkbox"/.test(filterBar) && /toggleCampo/.test(filterBar),
    message: 'Pariciones volvió a permitir seleccionar un solo campo.',
  },
  {
    ok: /PARICIONES_FILTERS_STORAGE_KEY/.test(pariciones) &&
      /sessionStorage\.getItem\(PARICIONES_FILTERS_STORAGE_KEY\)/.test(pariciones) &&
      /sessionStorage\.setItem\(PARICIONES_FILTERS_STORAGE_KEY, JSON\.stringify\(filtros\)\)/.test(pariciones),
    message: 'Los filtros de Pariciones vuelven a borrarse al cambiar de pestaña.',
  },
  {
    ok: /p\.campaniaId === reproductivaSeleccionada\.id/.test(dashboard) &&
      /ModulePane \{\.\.\.propsPanel\('mortandad'\)\}/.test(dashboard) &&
      !/window\.addEventListener\('focus'/.test(dashboard) &&
      !/document\.addEventListener\('visibilitychange'/.test(dashboard) &&
      /const configuracionModulosLista/.test(dashboard) &&
      /if \(!configuracionModulosLista\) return/.test(dashboard),
    message: 'El dashboard volvió a perder filtros o a sincronizar automáticamente al recuperar foco.',
  },
  {
    ok: /comparable\.includes\('desconoc'\)/.test(mortandad) &&
      /comparable\.includes\('infec'\)/.test(mortandad),
    message: 'Mortandad dejó de agrupar variantes de causas equivalentes.',
  },
  {
    ok: /queryParams:\s*\{\s*prompt:\s*['"]select_account['"]\s*\}/.test(auth),
    message: 'Google volvió a reutilizar automáticamente una cuenta sin mostrar el selector.',
  },
  {
    ok: /const PAGE_SIZE = 500/.test(supabaseData) &&
      /while \(true\)/.test(supabaseData) &&
      !/select\([^)]*count:\s*['"]exact['"]/.test(supabaseData),
    message: 'La paginación volvió a pedir un conteo exacto y puede agotar el timeout de Supabase.',
  },
  {
    ok: /key: ['"]tareas['"]/.test(moduleTabs) &&
      /tareas:\s*['"]\/tareas['"]/.test(routing) &&
      /['"]tareas['"]/.test(clientModules) &&
      /ModulePane \{\.\.\.propsPanel\('tareas'\)\}/.test(dashboard) &&
      /tareas:\s*\[\]/.test(dashboard) &&
      /modulo !== ['"]tareas['"]/.test(dashboard),
    message: 'El módulo exclusivo de Tareas dejó de estar disponible o volvió a depender de una campaña ganadera.',
  },
  {
    ok: /fetchPerfilTareas/.test(tareas) &&
      /isSuperAdmin \|\| perfil\?\.rol === ['"]administrador['"]/.test(tareas) &&
      /operarioFiltro/.test(tareas) && /estadoFiltro/.test(tareas) && /fechaExacta/.test(tareas) &&
      /completadas \/ filtradas\.length/.test(tareas) && /Cumplimiento/.test(tareas) && /subscribeTareas/.test(tareas) &&
      !/addEventListener\(['"]focus['"]/.test(tareas) &&
      !/visibilitychange/.test(tareas),
    message: 'Tareas perdió roles, filtros, métricas o volvió a recargar al recuperar foco.',
  },
  {
    ok: /rpc\(['"]guardar_tarea_admin['"]/.test(tareasData) &&
      /rpc\(['"]informar_tarea['"]/.test(tareasData) &&
      /rpc\(['"]eliminar_tarea_admin['"]/.test(tareasData) &&
      /from\(['"]tareas_historial['"]/.test(tareasData) &&
      /postgres_changes/.test(tareasData),
    message: 'Tareas dejó de usar las RPCs auditadas o perdió historial/actualización en tiempo real.',
  },
];

const failed = checks.filter(check => !check.ok);
if (failed.length > 0) {
  failed.forEach(check => console.error(`✗ ${check.message}`));
  process.exit(1);
}

console.log('✓ Regresiones críticas verificadas: stock oficial, aislamiento, cache, actualización, PWA y tareas.');
