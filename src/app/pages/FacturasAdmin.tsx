import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Info,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react';
import { useAuth } from '@/app/components/AuthContext';
import { Button } from '@/app/components/ui/button';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
import { Badge } from '@/app/components/ui/badge';
import { Textarea } from '@/app/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/app/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/app/components/ui/table';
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
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/app/components/ui/tooltip';
import {
  LIMITE_FACTURAS_ADMIN,
  eliminarFacturaAdmin,
  esCampaniaVigente,
  fetchFacturasAdmin,
  simularEliminacionFactura,
  type CalculoEliminacionFactura,
  type FacturaAdmin,
} from '@/lib/api/facturas';
import { fetchEventos } from '@/lib/api/eventos-campanas';
import { fetchLocales } from '@/lib/api/locales';

const TODOS = 'todos';

const formatoMoneda = (valor: number | null | undefined) => `$${Number(valor ?? 0).toFixed(2)}`;

const formatoFecha = (valor: string | null | undefined) =>
  valor
    ? new Date(valor).toLocaleString('es-EC', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '—';

function nombreCliente(factura: FacturaAdmin) {
  if (!factura.clientes) return '—';
  return `${factura.clientes.nombre} ${factura.clientes.apellido ?? ''}`.trim();
}

function ValorCambio({ antes, despues }: { antes: number; despues: number }) {
  if (Math.abs(antes - despues) < 0.005) {
    return <span className="font-medium text-gray-900">{formatoMoneda(despues)}</span>;
  }
  return (
    <span className="inline-flex items-center gap-1">
      <span className="text-gray-400 line-through">{formatoMoneda(antes)}</span>
      <ArrowRight className="h-3 w-3 text-gray-400" />
      <span className="font-semibold text-blue-700">{formatoMoneda(despues)}</span>
    </span>
  );
}

function CalculoSaldoDetalle({
  calculo,
  modo,
}: {
  calculo: CalculoEliminacionFactura;
  modo: 'previo' | 'resultado';
}) {
  if (calculo.metodos.length === 0) {
    return (
      <div className="flex items-start gap-2 rounded-md border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" />
        Esta factura no generó saldo acumulado; los saldos del cliente no cambian.
      </div>
    );
  }

  const huboAjusteACero = calculo.metodos.some((metodo) => metodo.posteriores.some((p) => p.ajustado_a_cero));

  return (
    <div className="space-y-3">
      {calculo.metodos.map((metodo) => {
        const diferencia = metodo.saldo_final - metodo.saldo_actual;
        return (
          <div key={metodo.metodo_pago_id ?? 'sin-clasificar'} className="rounded-md border border-gray-200 bg-white">
            <div className="border-b border-gray-200 bg-gray-50 px-4 py-2 text-sm font-semibold text-gray-900">
              {metodo.metodo_pago_nombre}
            </div>
            <div className="space-y-3 px-4 py-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="text-gray-600">
                  {modo === 'previo' ? 'Saldo actual del cliente' : 'Saldo del cliente antes de eliminar'}
                </span>
                <span className="font-medium text-gray-900">{formatoMoneda(metodo.saldo_actual)}</span>
              </div>

              <div className="rounded-md border border-red-100 bg-red-50 px-3 py-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-red-700">
                  Factura {modo === 'previo' ? 'a eliminar' : 'eliminada'} #{calculo.numero_factura}
                </p>
                <p className="mt-1 text-gray-700">
                  Saldo anterior {formatoMoneda(metodo.factura.saldo_anterior)}{' '}
                  {metodo.factura.aporte >= 0 ? '+' : '−'} aporte {formatoMoneda(Math.abs(metodo.factura.aporte))}{' '}
                  → saldo nuevo {formatoMoneda(metodo.factura.saldo_nuevo)}{' '}
                  <span className="text-gray-500">({metodo.factura.tickets} tickets)</span>
                </p>
              </div>

              {metodo.posteriores.length > 0 && (
                <div>
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-500">
                    Facturas posteriores {modo === 'previo' ? 'a recalcular' : 'recalculadas'} ({metodo.posteriores.length})
                  </p>
                  <div className="divide-y divide-gray-100 rounded-md border border-gray-200">
                    {metodo.posteriores.map((posterior, index) => (
                      <div key={`${posterior.numero_factura}-${index}`} className="grid gap-1 px-3 py-2 sm:grid-cols-[1fr_auto]">
                        <div>
                          <p className="font-medium text-gray-900">#{posterior.numero_factura}</p>
                          <p className="text-xs text-gray-500">
                            {formatoFecha(posterior.fecha)} · {posterior.tickets} tickets (se mantienen)
                          </p>
                        </div>
                        <div className="space-y-0.5 text-xs sm:text-right">
                          <p>
                            <span className="text-gray-500">Saldo anterior: </span>
                            <ValorCambio antes={posterior.saldo_anterior.antes} despues={posterior.saldo_anterior.despues} />
                          </p>
                          <p>
                            <span className="text-gray-500">Saldo nuevo: </span>
                            <ValorCambio antes={posterior.saldo_nuevo.antes} despues={posterior.saldo_nuevo.despues} />
                            {posterior.ajustado_a_cero && <span className="ml-1 text-amber-600">*</span>}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between border-t border-gray-200 pt-3">
                <span className="font-semibold text-gray-900">Saldo final del cliente</span>
                <span className="flex items-center gap-2">
                  <span className="text-base font-bold text-gray-900">{formatoMoneda(metodo.saldo_final)}</span>
                  {Math.abs(diferencia) >= 0.005 && (
                    <span className={diferencia < 0 ? 'text-xs text-red-600' : 'text-xs text-green-600'}>
                      ({diferencia < 0 ? '−' : '+'}{formatoMoneda(Math.abs(diferencia))})
                    </span>
                  )}
                </span>
              </div>
            </div>
          </div>
        );
      })}

      {huboAjusteACero && (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          * El cliente ya usó saldo que venía de esta factura en compras posteriores; ese saldo se ajusta a $0.00.
          Los tickets ya entregados no se modifican.
        </div>
      )}
    </div>
  );
}

export function FacturasAdmin() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [facturas, setFacturas] = useState<FacturaAdmin[]>([]);
  const [cargando, setCargando] = useState(false);
  const [eventos, setEventos] = useState<Array<{ id: string; nombre: string }>>([]);
  const [locales, setLocales] = useState<Array<{ id: string; nombre: string }>>([]);

  const [eventoId, setEventoId] = useState(TODOS);
  const [localId, setLocalId] = useState(TODOS);
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [estadoTickets, setEstadoTickets] = useState(TODOS);
  const [vigencia, setVigencia] = useState(TODOS);
  const [busqueda, setBusqueda] = useState('');

  const [facturaAEliminar, setFacturaAEliminar] = useState<FacturaAdmin | null>(null);
  const [simulacion, setSimulacion] = useState<CalculoEliminacionFactura | null>(null);
  const [simulando, setSimulando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [eliminando, setEliminando] = useState(false);
  const [resultado, setResultado] = useState<CalculoEliminacionFactura | null>(null);

  const esAdmin = user?.rol === 'Admin';

  useEffect(() => {
    if (!esAdmin) return;
    fetchEventos()
      .then((data) => setEventos(data.map((evento) => ({ id: evento.id, nombre: evento.nombre }))))
      .catch(() => toast.error('Error al cargar campañas'));
    fetchLocales()
      .then((data) => setLocales(data.map((local) => ({ id: local.id, nombre: local.nombre }))))
      .catch(() => toast.error('Error al cargar locales'));
  }, [esAdmin]);

  const cargarFacturas = useCallback(async () => {
    if (desde && hasta && desde > hasta) {
      toast.error('La fecha "desde" no puede ser mayor que la fecha "hasta"');
      return;
    }
    setCargando(true);
    try {
      const data = await fetchFacturasAdmin({
        eventoId: eventoId === TODOS ? undefined : eventoId,
        localId: localId === TODOS ? undefined : localId,
        desde: desde || undefined,
        hasta: hasta || undefined,
        ticketsImpresos: estadoTickets === TODOS ? undefined : estadoTickets === 'impresos',
      });
      setFacturas(data);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Error al cargar facturas');
    } finally {
      setCargando(false);
    }
  }, [eventoId, localId, desde, hasta, estadoTickets]);

  useEffect(() => {
    if (esAdmin) void cargarFacturas();
  }, [esAdmin, cargarFacturas]);

  const facturasFiltradas = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    return facturas.filter((factura) => {
      if (vigencia === 'vigentes' && !esCampaniaVigente(factura.eventos_campanas)) return false;
      if (vigencia === 'no-vigentes' && esCampaniaVigente(factura.eventos_campanas)) return false;
      if (!texto) return true;
      return (
        factura.numero_factura.toLowerCase().includes(texto) ||
        nombreCliente(factura).toLowerCase().includes(texto) ||
        (factura.clientes?.cedula ?? '').toLowerCase().includes(texto)
      );
    });
  }, [facturas, busqueda, vigencia]);

  const limpiarFiltros = () => {
    setEventoId(TODOS);
    setLocalId(TODOS);
    setDesde('');
    setHasta('');
    setEstadoTickets(TODOS);
    setVigencia(TODOS);
    setBusqueda('');
  };

  const abrirEliminacion = async (factura: FacturaAdmin) => {
    if (!user) return;
    setFacturaAEliminar(factura);
    setSimulacion(null);
    setMotivo('');
    setSimulando(true);
    try {
      const calculo = await simularEliminacionFactura(factura.id, user.id);
      setSimulacion(calculo);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo calcular el impacto en saldos');
      setFacturaAEliminar(null);
    } finally {
      setSimulando(false);
    }
  };

  const cerrarEliminacion = () => {
    if (eliminando) return;
    setFacturaAEliminar(null);
    setSimulacion(null);
    setMotivo('');
  };

  const confirmarEliminacion = async () => {
    if (!user || !facturaAEliminar || !motivo.trim()) return;
    setEliminando(true);
    try {
      const calculo = await eliminarFacturaAdmin({
        facturaId: facturaAEliminar.id,
        usuarioId: user.id,
        motivo,
      });
      toast.success(`Factura #${calculo.numero_factura} eliminada`);
      setFacturaAEliminar(null);
      setSimulacion(null);
      setMotivo('');
      setResultado(calculo);
      void cargarFacturas();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo eliminar la factura');
    } finally {
      setEliminando(false);
    }
  };

  if (!esAdmin) {
    return <Navigate to="/registro" replace />;
  }

  return (
    <TooltipProvider>
      <div className="p-8">
        <div className="mb-6">
          <button
            onClick={() => navigate('/configuracion')}
            className="mb-4 flex items-center gap-2 text-gray-600 hover:text-gray-900"
          >
            <ArrowLeft className="h-4 w-4" />
            Volver a Configuración
          </button>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="mb-2 text-3xl text-gray-900">Facturas</h1>
              <p className="text-gray-600">
                Consulta las facturas ingresadas y elimina facturas de campañas vigentes recalculando los saldos del cliente.
              </p>
            </div>
            <Button variant="outline" onClick={() => void cargarFacturas()} disabled={cargando} className="flex items-center gap-2">
              <RefreshCw className={`h-4 w-4 ${cargando ? 'animate-spin' : ''}`} />
              Actualizar
            </Button>
          </div>
        </div>

        {/* Filtros */}
        <div className="mb-6 rounded-lg border border-gray-200 bg-white p-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label>Campaña</Label>
              <Select value={eventoId} onValueChange={setEventoId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Todas las campañas</SelectItem>
                  {eventos.map((evento) => (
                    <SelectItem key={evento.id} value={evento.id}>{evento.nombre}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Local</Label>
              <Select value={localId} onValueChange={setLocalId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Todos los locales</SelectItem>
                  {locales.map((local) => (
                    <SelectItem key={local.id} value={local.id}>{local.nombre}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="filtro-desde">Fecha registro desde</Label>
              <Input id="filtro-desde" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="filtro-hasta">Fecha registro hasta</Label>
              <Input id="filtro-hasta" type="date" value={hasta} onChange={(e) => setHasta(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Tickets</Label>
              <Select value={estadoTickets} onValueChange={setEstadoTickets}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Todos</SelectItem>
                  <SelectItem value="impresos">Impresos</SelectItem>
                  <SelectItem value="no-impresos">No impresos</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Vigencia de campaña</Label>
              <Select value={vigencia} onValueChange={setVigencia}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={TODOS}>Todas</SelectItem>
                  <SelectItem value="vigentes">Solo vigentes</SelectItem>
                  <SelectItem value="no-vigentes">No vigentes</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="filtro-busqueda">Buscar</Label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input
                    id="filtro-busqueda"
                    value={busqueda}
                    onChange={(e) => setBusqueda(e.target.value)}
                    placeholder="N.º de factura, cédula o nombre del cliente"
                    className="pl-9"
                  />
                </div>
                <Button variant="outline" onClick={limpiarFiltros}>Limpiar filtros</Button>
              </div>
            </div>
          </div>
        </div>

        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
          <span>
            {facturasFiltradas.length} {facturasFiltradas.length === 1 ? 'factura' : 'facturas'}
          </span>
          {facturas.length >= LIMITE_FACTURAS_ADMIN && (
            <span className="flex items-center gap-1 text-amber-700">
              <AlertTriangle className="h-4 w-4" />
              Se muestran las {LIMITE_FACTURAS_ADMIN} facturas más recientes. Usa los filtros para acotar la búsqueda.
            </span>
          )}
        </div>

        {/* Tabla */}
        <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Fecha registro</TableHead>
                <TableHead>N.º factura</TableHead>
                <TableHead>Cliente</TableHead>
                <TableHead>Local</TableHead>
                <TableHead>Campaña</TableHead>
                <TableHead className="text-right">Monto</TableHead>
                <TableHead>Métodos / cupones</TableHead>
                <TableHead className="text-right">Tickets</TableHead>
                <TableHead>Impresión</TableHead>
                <TableHead>Usuario</TableHead>
                <TableHead className="text-right">Acción</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cargando && facturas.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={11} className="py-10 text-center text-gray-500">
                    <Loader2 className="mx-auto mb-2 h-5 w-5 animate-spin" />
                    Cargando facturas...
                  </TableCell>
                </TableRow>
              ) : facturasFiltradas.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={11} className="py-10 text-center text-gray-500">
                    No hay facturas con los filtros seleccionados.
                  </TableCell>
                </TableRow>
              ) : (
                facturasFiltradas.map((factura) => {
                  const vigente = esCampaniaVigente(factura.eventos_campanas);
                  return (
                    <TableRow key={factura.id}>
                      <TableCell className="whitespace-nowrap text-sm">{formatoFecha(factura.fecha_registro)}</TableCell>
                      <TableCell className="font-medium">{factura.numero_factura}</TableCell>
                      <TableCell>
                        <div className="text-sm text-gray-900">{nombreCliente(factura)}</div>
                        <div className="text-xs text-gray-500">{factura.clientes?.cedula ?? ''}</div>
                      </TableCell>
                      <TableCell className="text-sm">{factura.locales?.nombre ?? '—'}</TableCell>
                      <TableCell>
                        <div className="text-sm">{factura.eventos_campanas?.nombre ?? '—'}</div>
                        <Badge
                          variant="outline"
                          className={vigente ? 'border-green-200 bg-green-50 text-green-700' : 'border-gray-200 bg-gray-50 text-gray-500'}
                        >
                          {vigente ? 'Vigente' : 'No vigente'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right font-medium">{formatoMoneda(factura.monto_total)}</TableCell>
                      <TableCell className="text-xs text-gray-600">
                        {factura.factura_metodos_pago.length === 0
                          ? '—'
                          : factura.factura_metodos_pago.map((metodo) => (
                              <div key={metodo.id}>
                                {metodo.metodos_pago?.nombre ?? 'Método'} {formatoMoneda(metodo.monto)}
                                {metodo.cupones?.nombre ? ` · ${metodo.cupones.nombre}` : ''}
                              </div>
                            ))}
                      </TableCell>
                      <TableCell className="text-right">{factura.total_entregables}</TableCell>
                      <TableCell>
                        {factura.tickets_impresos ? (
                          <Badge variant="outline" className="border-blue-200 bg-blue-50 text-blue-700">Impresos</Badge>
                        ) : (
                          <Badge variant="outline" className="border-gray-200 bg-gray-50 text-gray-600">Pendiente</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">{factura.usuarios?.nombre ?? '—'}</TableCell>
                      <TableCell className="text-right">
                        {vigente ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void abrirEliminacion(factura)}
                            disabled={simulando}
                            className="text-red-600 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        ) : (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span tabIndex={0} className="inline-block">
                                <Button variant="ghost" size="sm" disabled className="text-gray-400">
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </span>
                            </TooltipTrigger>
                            <TooltipContent>Solo se pueden eliminar facturas de campañas vigentes</TooltipContent>
                          </Tooltip>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>

        {/* Confirmación con cálculo de saldo */}
        <AlertDialog open={facturaAEliminar !== null} onOpenChange={(open) => { if (!open) cerrarEliminacion(); }}>
          <AlertDialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2 text-red-700">
                <AlertTriangle className="h-5 w-5" />
                ¿Eliminar la factura #{facturaAEliminar?.numero_factura}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                Revisa el cálculo del saldo antes de confirmar. Esta acción no se puede deshacer.
              </AlertDialogDescription>
            </AlertDialogHeader>

            {facturaAEliminar && (
              <div className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-md border border-gray-200 bg-gray-50 p-3 text-sm sm:grid-cols-3">
                <div><span className="text-gray-500">Cliente: </span>{nombreCliente(facturaAEliminar)}</div>
                <div><span className="text-gray-500">Cédula: </span>{facturaAEliminar.clientes?.cedula ?? '—'}</div>
                <div><span className="text-gray-500">Local: </span>{facturaAEliminar.locales?.nombre ?? '—'}</div>
                <div><span className="text-gray-500">Campaña: </span>{facturaAEliminar.eventos_campanas?.nombre ?? '—'}</div>
                <div><span className="text-gray-500">Monto: </span>{formatoMoneda(facturaAEliminar.monto_total)}</div>
                <div><span className="text-gray-500">Tickets: </span>{facturaAEliminar.total_entregables}</div>
              </div>
            )}

            {simulando || !simulacion ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-gray-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Calculando impacto en saldos...
              </div>
            ) : (
              <>
                <div>
                  <h3 className="mb-2 text-sm font-semibold text-gray-900">Cálculo del saldo</h3>
                  <CalculoSaldoDetalle calculo={simulacion} modo="previo" />
                </div>

                {simulacion.tickets_impresos && (
                  <div className="flex items-start gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      <strong>Los tickets de esta factura YA fueron impresos y entregados.</strong> Eliminarla no recupera los
                      tickets físicos ({simulacion.total_entregables}).
                    </span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="motivo-eliminacion">
                    Motivo de la eliminación <span className="text-red-600">*</span>
                  </Label>
                  <Textarea
                    id="motivo-eliminacion"
                    value={motivo}
                    onChange={(e) => setMotivo(e.target.value)}
                    placeholder="Ej.: factura registrada por error, número duplicado..."
                    disabled={eliminando}
                  />
                </div>
              </>
            )}

            <AlertDialogFooter>
              <AlertDialogCancel disabled={eliminando}>Cancelar</AlertDialogCancel>
              <AlertDialogAction
                onClick={(event) => {
                  event.preventDefault();
                  void confirmarEliminacion();
                }}
                disabled={!simulacion || simulando || eliminando || !motivo.trim()}
                className="bg-red-600 text-white hover:bg-red-700"
              >
                {eliminando ? (
                  <span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Eliminando...</span>
                ) : (
                  'Eliminar definitivamente'
                )}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Resultado */}
        <AlertDialog open={resultado !== null} onOpenChange={(open) => { if (!open) setResultado(null); }}>
          <AlertDialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2 text-green-700">
                <CheckCircle2 className="h-5 w-5" />
                Factura #{resultado?.numero_factura} eliminada
              </AlertDialogTitle>
              <AlertDialogDescription>
                {resultado?.cliente ? `Cliente: ${resultado.cliente}. ` : ''}
                Así quedaron los saldos después de eliminar la factura.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {resultado && <CalculoSaldoDetalle calculo={resultado} modo="resultado" />}
            <AlertDialogFooter>
              <AlertDialogAction onClick={() => setResultado(null)}>Aceptar</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </TooltipProvider>
  );
}
