// Rechaza la espera aun si el transporte no responde inmediatamente al abort.
export function esperarConsultaDashboard<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const alCancelar = () => {
      signal.removeEventListener('abort', alCancelar);
      reject(signal.reason ?? new Error('Consulta cancelada.'));
    };
    signal.addEventListener('abort', alCancelar, { once: true });
    if (signal.aborted) alCancelar();
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', alCancelar));
  });
}
