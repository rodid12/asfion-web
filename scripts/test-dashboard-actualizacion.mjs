import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/data/dashboardLoadControl.ts', import.meta.url), 'utf-8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
});
const { esperarConsultaDashboard } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
const control = new AbortController();
const estados = [];
let terminarLenta;
const lenta = new Promise(resolve => { terminarLenta = resolve; });
const trabajos = [
  esperarConsultaDashboard(Promise.resolve([35]), control.signal).then(v => estados.push(['lluvias', v])),
  esperarConsultaDashboard(lenta, control.signal).then(
    v => estados.push(['pariciones', v]),
    e => estados.push(['pariciones:falló', e.message]),
  ),
];
await trabajos[0];
assert.deepEqual(estados, [['lluvias', [35]]]);
control.abort(new Error('La consulta tardó demasiado.'));
await Promise.all(trabajos);
assert.deepEqual(estados, [['lluvias', [35]], ['pariciones:falló', 'La consulta tardó demasiado.']]);
terminarLenta([111]);
await Promise.resolve();
assert.equal(estados.length, 2, 'Descartar una respuesta tardía después de cambiar de cliente o reintentar');
const vigente = new AbortController();
assert.deepEqual(await esperarConsultaDashboard(Promise.resolve([]), vigente.signal), [], 'Cero real se conserva');
await assert.rejects(esperarConsultaDashboard(Promise.reject(Error('Supabase')), vigente.signal), /Supabase/);
console.log('OK: el módulo rápido se muestra primero, un timeout libera la carga, y sin respuesta no hay ceros ficticios.');
