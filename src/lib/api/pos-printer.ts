export interface PosTicket {
  ticketNumero: string;
  cedula: string;
  nombre: string;
  telefono: string;
  fechaHora: string;
  index?: number;
  total?: number;
}

export interface PosPrinterHealth {
  status: string;
  secure?: boolean;
  mode: string;
  printerName: string | null;
  machineId: string;
  localIp: string;
  queue: {
    pending: number;
    printing: number;
    failed: number;
    cancelled?: number;
  };
}

export interface PosPrinterJob {
  id: string;
  source: string;
  status: 'pending' | 'printing' | 'completed' | 'failed' | 'cancelled';
  totalTickets: number;
  printedTickets: number;
  createdAt: string;
  updatedAt: string;
  error: string | null;
  startedAt?: string;
  completedAt?: string;
}

const printerUrl = (import.meta.env.VITE_POS_PRINTER_URL as string | undefined) ?? 'http://localhost:3010';
const printerToken = import.meta.env.VITE_POS_PRINTER_TOKEN as string | undefined;

function printerHeaders(extra?: HeadersInit) {
  return {
    ...(printerToken ? { 'X-Printer-Token': printerToken } : {}),
    ...extra,
  };
}

export async function checkPosPrinter() {
  const response = await fetch(`${printerUrl}/health`, {
    headers: printerHeaders(),
  });
  if (!response.ok) throw new Error('No se detectó la consola de impresión');
  return response.json() as Promise<PosPrinterHealth>;
}

export async function fetchPosPrinterJobs() {
  const response = await fetch(`${printerUrl}/jobs`, {
    headers: printerHeaders(),
  });
  if (!response.ok) throw new Error('No se pudo consultar la cola de impresión');
  const data = await response.json();
  return (data.jobs ?? []) as PosPrinterJob[];
}

export async function fetchPosPrinterJob(jobId: string) {
  const response = await fetch(`${printerUrl}/jobs/${encodeURIComponent(jobId)}`, {
    headers: printerHeaders(),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || 'No se pudo consultar el trabajo de impresión');
  }
  return data as PosPrinterJob;
}

export async function enviarTicketsACola(tickets: PosTicket[], source = 'registro') {
  const response = await fetch(`${printerUrl}/print-tickets`, {
    method: 'POST',
    headers: printerHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      source,
      tickets,
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || 'No se pudo enviar tickets a la consola de impresión');
  }

  return data as Promise<{ accepted: boolean; jobId: string; totalTickets: number }>;
}

// Entrega la configuración sellada del día al conector (modo contingencia).
// El conector verifica la firma; no requiere token de impresora.
export async function guardarConfigContingenciaEnConector(config: unknown) {
  const response = await fetch(`${printerUrl}/contingencia/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || 'La consola local rechazó la configuración de contingencia');
  }
  return data as { guardada: boolean; fecha: string; motivo?: string };
}

export async function cancelarColaImpresion() {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);

  const response = await fetch(`${printerUrl}/cancel-queue`, {
    method: 'POST',
    headers: printerHeaders(),
    signal: controller.signal,
  });
  window.clearTimeout(timeout);

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || 'No se pudo cancelar la cola de impresión');
  }

  return data as Promise<{
    cancelled: boolean;
    systemQueueCancelled: boolean;
    localJobsCancelled: number;
    systemQueueError?: string | null;
  }>;
}

export async function esperarTrabajoImpresion(jobId: string, options = { timeoutMs: 120000, intervalMs: 1000 }) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < options.timeoutMs) {
    const job = await fetchPosPrinterJob(jobId);

    if (job.status === 'completed') return job;
    if (job.status === 'failed') {
      throw new Error(job.error || 'La consola local no pudo completar la impresión');
    }

    await new Promise((resolve) => window.setTimeout(resolve, options.intervalMs));
  }

  throw new Error('La impresión sigue en proceso. Revisa la cola de la consola local antes de reintentar.');
}

export async function imprimirTicketPrueba(cantidad = 1) {
  const total = Math.max(1, Math.min(Math.floor(cantidad), 5000));
  const timestamp = Date.now();
  return enviarTicketsACola(
    Array.from({ length: total }, (_, index) => ({
      ticketNumero: `TEST-${timestamp}-${String(index + 1).padStart(4, '0')}`,
      cedula: 'XXXXXXX465',
      nombre: 'PRUEBA DE IMPRESION',
      telefono: '0999999999',
      fechaHora: new Date().toLocaleString('es-EC', {
        dateStyle: 'short',
        timeStyle: 'medium',
      }),
    })),
    'configuracion'
  );
}
