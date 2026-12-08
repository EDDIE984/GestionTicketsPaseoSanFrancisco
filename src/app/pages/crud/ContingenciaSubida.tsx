import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import {
  CheckCircle2,
  CloudUpload,
  Copy,
  Download,
  FileText,
  History,
  Loader2,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '@/app/components/AuthContext';
import { useContingencia } from '@/app/components/ContingenciaContext';
import { Button } from '@/app/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/app/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/app/components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/app/components/ui/alert-dialog';
import { enviarConsentimientoCliente } from '@/lib/api/consentimientos';
import {
  fetchLotesContingencia,
  importarRegistrosContingencia,
  type DetalleImportacion,
  type LoteContingencia,
  type ResultadoImportacion,
} from '@/lib/api/contingencia';

interface ArchivoCargado {
  nombre: string;
  contenido: string;
  lineas: number;
}

const ESTADOS: Record<DetalleImportacion['estado'], { texto: string; clase: string }> = {
  integrada: { texto: 'Integrada', clase: 'bg-emerald-50 text-emerald-700' },
  duplicada: { texto: 'Duplicada', clase: 'bg-amber-50 text-amber-800' },
  error: { texto: 'Rechazada', clase: 'bg-red-50 text-red-700' },
};

function formatearFecha(valor?: string | null) {
  if (!valor) return '—';
  return new Date(valor).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' });
}

function exportarReporte(detalle: DetalleImportacion[], nombre: string) {
  const filas = detalle.map((d) => ({
    Estado: ESTADOS[d.estado]?.texto ?? d.estado,
    Motivo: d.motivo ?? '',
    Factura: d.numero_factura ?? '',
    Local: d.local ?? '',
    Campaña: d.evento ?? '',
    PC: d.pc_id ?? '',
    Usuario: d.usuario ?? '',
    Cédula: d.cedula ?? '',
    Cliente: d.cliente ?? '',
    Monto: d.monto_total ?? '',
    'Tickets impresos': d.tickets_impresos ?? '',
    'Fecha registro': formatearFecha(d.fecha_registro),
    Archivo: d.archivo ?? '',
    Línea: d.linea ?? '',
  }));
  const hoja = XLSX.utils.json_to_sheet(filas);
  hoja['!cols'] = Object.keys(filas[0] ?? { Estado: '' }).map((clave) => ({ wch: Math.max(clave.length + 2, 14) }));
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Incidencias');
  XLSX.writeFile(libro, nombre);
}

export function ContingenciaSubida() {
  const { user } = useAuth();
  const { estado } = useContingencia();
  const entrada = useRef<HTMLInputElement>(null);
  const [archivos, setArchivos] = useState<ArchivoCargado[]>([]);
  const [simulacion, setSimulacion] = useState<ResultadoImportacion | null>(null);
  const [resultado, setResultado] = useState<ResultadoImportacion | null>(null);
  const [procesando, setProcesando] = useState<'simular' | 'integrar' | null>(null);
  const [confirmar, setConfirmar] = useState(false);
  const [lotes, setLotes] = useState<LoteContingencia[]>([]);
  const [correos, setCorreos] = useState<{ enviados: number; fallidos: number } | null>(null);

  const cargarLotes = useCallback(async () => setLotes(await fetchLotesContingencia()), []);
  useEffect(() => {
    void cargarLotes();
  }, [cargarLotes]);

  const agregarArchivos = async (lista: FileList | null) => {
    if (!lista?.length) return;
    const nuevos: ArchivoCargado[] = [];
    for (const archivo of Array.from(lista)) {
      if (archivos.some((a) => a.nombre === archivo.name) || nuevos.some((a) => a.nombre === archivo.name)) {
        toast.warning(`${archivo.name} ya está en la lista`);
        continue;
      }
      const contenido = await archivo.text();
      nuevos.push({ nombre: archivo.name, contenido, lineas: contenido.split('\n').filter((l) => l.trim()).length });
    }
    setArchivos((actuales) => [...actuales, ...nuevos]);
    setSimulacion(null);
    setResultado(null);
    setCorreos(null);
    if (entrada.current) entrada.current.value = '';
  };

  const procesar = async (simular: boolean) => {
    if (!user) return;
    setProcesando(simular ? 'simular' : 'integrar');
    try {
      const respuesta = await importarRegistrosContingencia({
        usuarioId: user.id,
        archivos: archivos.map(({ nombre, contenido }) => ({ nombre, contenido })),
        simular,
      });
      if (simular) {
        setSimulacion(respuesta);
        return;
      }

      setResultado(respuesta);
      setSimulacion(null);
      setConfirmar(false);
      setArchivos([]);
      toast.success(`${respuesta.integradas} factura(s) integrada(s)`);
      void cargarLotes();

      // Correos de consentimiento pendientes (la API omite a quien ya aceptó).
      const clientes = Object.entries(respuesta.facturas_por_cliente ?? {});
      if (clientes.length > 0) {
        const envios = await Promise.allSettled(
          clientes.map(([clienteId, facturaIds]) => enviarConsentimientoCliente(clienteId, facturaIds)),
        );
        setCorreos({
          enviados: envios.filter((e) => e.status === 'fulfilled').length,
          fallidos: envios.filter((e) => e.status === 'rejected').length,
        });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudieron procesar los registros');
    } finally {
      setProcesando(null);
    }
  };

  const vista = resultado ?? simulacion;
  const incidencias = vista?.detalle.filter((d) => d.estado !== 'integrada') ?? [];

  return (
    <div className="min-h-screen bg-slate-50 p-6 lg:p-8">
      <div className="mb-6">
        <h1 className="text-3xl font-semibold text-slate-950">Contingencia · Subida de registros</h1>
        <p className="mt-2 text-slate-600">
          Integra las facturas registradas sin internet en cada PC. Primero se revisan; nada se guarda hasta que confirmes.
        </p>
      </div>

      {estado.activo && (
        <div className="mb-6 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            La plataforma está bloqueada por contingencia. Sube aquí los registros de <strong>todas</strong> las PC y luego avisa a
            Edison Sosa para que desbloquee la plataforma.
          </span>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CloudUpload className="h-4 w-4" /> Archivos de registros (.jsonl)
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <input
            ref={entrada}
            type="file"
            multiple
            accept=".jsonl,.txt,application/x-ndjson"
            className="hidden"
            onChange={(event) => void agregarArchivos(event.target.files)}
          />
          <button
            type="button"
            onClick={() => entrada.current?.click()}
            className="flex w-full flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 bg-white px-6 py-8 text-sm text-slate-600 transition-colors hover:border-teal-500 hover:bg-teal-50/40"
          >
            <CloudUpload className="h-6 w-6 text-slate-400" />
            <span><strong>Selecciona los archivos</strong> descargados de cada PC (puedes elegir varios)</span>
            <span className="text-xs text-slate-400">registros-NOMBREPC-AAAA-MM-DD.jsonl</span>
          </button>

          {archivos.length > 0 && (
            <ul className="divide-y rounded-md border bg-white">
              {archivos.map((archivo) => (
                <li key={archivo.nombre} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-slate-400" />
                    {archivo.nombre}
                    <span className="text-xs text-slate-500">· {archivo.lineas} factura(s)</span>
                  </span>
                  <Button type="button" size="icon" variant="ghost" aria-label="Quitar archivo"
                    onClick={() => { setArchivos((a) => a.filter((x) => x.nombre !== archivo.nombre)); setSimulacion(null); }}>
                    <X className="h-4 w-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void procesar(true)} disabled={archivos.length === 0 || procesando !== null}>
              {procesando === 'simular' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Revisar registros
            </Button>
            {simulacion && simulacion.integradas > 0 && (
              <Button type="button" className="bg-teal-700 hover:bg-teal-800" onClick={() => setConfirmar(true)} disabled={procesando !== null}>
                Confirmar e integrar {simulacion.integradas} factura(s)
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {vista && (
        <Card className="mt-6">
          <CardHeader className="flex flex-col gap-3 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle className="text-base">
              {resultado ? 'Resultado de la integración' : 'Revisión previa (todavía no se ha guardado nada)'}
            </CardTitle>
            <Button type="button" size="sm" variant="outline" disabled={vista.detalle.length === 0}
              onClick={() => exportarReporte(vista.detalle, `contingencia-${resultado ? 'resultado' : 'revision'}-${new Date().toISOString().slice(0, 10)}.xlsx`)}>
              <Download className="mr-1.5 h-4 w-4" /> Descargar reporte
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
                <div className="flex items-center gap-2 text-sm text-emerald-800"><CheckCircle2 className="h-4 w-4" /> {resultado ? 'Integradas' : 'Se integrarán'}</div>
                <div className="mt-1 text-3xl font-semibold text-emerald-900">{vista.integradas}</div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                <div className="flex items-center gap-2 text-sm text-amber-800"><Copy className="h-4 w-4" /> Duplicadas</div>
                <div className="mt-1 text-3xl font-semibold text-amber-900">{vista.duplicadas}</div>
              </div>
              <div className="rounded-lg border border-red-200 bg-red-50 p-4">
                <div className="flex items-center gap-2 text-sm text-red-800"><XCircle className="h-4 w-4" /> Con problemas</div>
                <div className="mt-1 text-3xl font-semibold text-red-900">{vista.errores}</div>
              </div>
            </div>

            {correos && (
              <p className="text-sm text-slate-600">
                Correos de consentimiento: {correos.enviados} procesado(s){correos.fallidos ? `, ${correos.fallidos} con error` : ''}.
              </p>
            )}

            {incidencias.length > 0 && (
              <div>
                <h3 className="mb-2 text-sm font-medium text-slate-900">Incidencias</h3>
                <p className="mb-3 text-xs text-slate-500">
                  Las facturas rechazadas no afectan saldos. Con la plataforma activa, decide para cada una si se descarta o se
                  vuelve a ingresar manualmente en Registro con la opción "Registrar sin imprimir".
                </p>
                <div className="max-h-[420px] overflow-auto rounded-md border bg-white">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Estado</TableHead>
                        <TableHead>Factura</TableHead>
                        <TableHead>PC</TableHead>
                        <TableHead>Usuario</TableHead>
                        <TableHead>Cliente</TableHead>
                        <TableHead className="text-right">Tickets impresos</TableHead>
                        <TableHead>Motivo</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {incidencias.map((d, i) => (
                        <TableRow key={`${d.archivo}-${d.linea}-${i}`}>
                          <TableCell>
                            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${ESTADOS[d.estado]?.clase}`}>{ESTADOS[d.estado]?.texto}</span>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{d.numero_factura ?? '—'}</TableCell>
                          <TableCell>{d.pc_id ?? '—'}</TableCell>
                          <TableCell>{d.usuario ?? '—'}</TableCell>
                          <TableCell>{d.cliente || '—'}</TableCell>
                          <TableCell className="text-right">{d.tickets_impresos ?? '—'}</TableCell>
                          <TableCell className="max-w-sm text-slate-600">{d.motivo}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <Card className="mt-6">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4" /> Subidas anteriores</CardTitle>
        </CardHeader>
        <CardContent>
          {lotes.length === 0 ? (
            <p className="text-sm text-slate-500">Todavía no se han subido registros de contingencia.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Subido por</TableHead>
                  <TableHead>Archivos</TableHead>
                  <TableHead className="text-right">Integradas</TableHead>
                  <TableHead className="text-right">Duplicadas</TableHead>
                  <TableHead className="text-right">Con problemas</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {lotes.map((lote) => (
                  <TableRow key={lote.id}>
                    <TableCell className="whitespace-nowrap">{formatearFecha(lote.created_at)}</TableCell>
                    <TableCell>{lote.usuarios?.nombre ?? '—'}</TableCell>
                    <TableCell className="max-w-xs truncate text-slate-600">{(lote.archivos ?? []).map((a) => a.nombre).join(', ')}</TableCell>
                    <TableCell className="text-right">{lote.integradas}</TableCell>
                    <TableCell className="text-right">{lote.duplicadas}</TableCell>
                    <TableCell className="text-right">{lote.errores}</TableCell>
                    <TableCell className="text-right">
                      <Button size="sm" variant="ghost" disabled={!lote.resultado?.length}
                        onClick={() => exportarReporte(lote.resultado, `contingencia-lote-${lote.created_at.slice(0, 10)}.xlsx`)}>
                        <Download className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={confirmar} onOpenChange={(abierto) => procesando === null && setConfirmar(abierto)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Integrar las facturas de contingencia?</AlertDialogTitle>
            <AlertDialogDescription>
              Se registrarán {simulacion?.integradas ?? 0} factura(s) como ya impresas, se sumarán los sobrantes al saldo de cada
              cliente y se enviarán los correos de consentimiento pendientes. Las duplicadas y las que tienen problemas no se integran.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={procesando !== null}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              className="bg-teal-700 hover:bg-teal-800"
              disabled={procesando !== null}
              onClick={(event) => {
                event.preventDefault();
                void procesar(false);
              }}
            >
              {procesando === 'integrar' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Integrar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
