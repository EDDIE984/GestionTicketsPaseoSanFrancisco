import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Download,
  FileText,
  Loader2,
  LogOut,
  Plus,
  Printer,
  RefreshCw,
  Ticket,
  Trash2,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/app/components/ui/card';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/app/components/ui/tabs';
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
import {
  calcularResultadoMetodos,
  FACTURA_FORMAT_LABEL,
  FACTURA_FORMAT_REGEX,
  filtrarLocalesPorEvento,
  formatearNumeroFactura,
  origenReglaCalculo,
  resolverParametrosCalculo,
} from '@/lib/calculo-tickets';
import {
  descargarRegistros,
  listarArchivos,
  listarFacturas,
  obtenerCatalogo,
  registrarFactura,
  SesionExpiradaError,
  type ArchivoRegistros,
  type Catalogo,
  type EstadoLocal,
  type FacturaRegistrada,
  type UsuarioContingencia,
} from '@/contingencia/api';
import { CargarRespaldo, formatearFechaCorta } from '@/contingencia/comunes';

interface MetodoFormulario {
  id: string;
  nombre: string;
  monto: number;
  cuponId: string;
  cuponNombre: string;
  cuponNumero: number;
}

const CLIENTE_VACIO = { cedula: '', nombre: '', apellido: '', telefono: '', correo: '', genero: '' };

function hoyLocal() {
  const ahora = new Date();
  return `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}-${String(ahora.getDate()).padStart(2, '0')}`;
}

function dinero(valor: number) {
  return `$${valor.toFixed(2)}`;
}

export function PanelContingencia({ usuario, estado, onRecargarEstado, onSalir, onSesionExpirada }: {
  usuario: UsuarioContingencia;
  estado: EstadoLocal;
  onRecargarEstado: () => Promise<void>;
  onSalir: () => void;
  onSesionExpirada: () => void;
}) {
  const [catalogo, setCatalogo] = useState<Catalogo | null>(null);
  const [errorCatalogo, setErrorCatalogo] = useState<string | null>(null);
  const [pestana, setPestana] = useState('registrar');

  // Formulario
  const [eventoId, setEventoId] = useState('');
  const [localId, setLocalId] = useState('');
  const [numeroFactura, setNumeroFactura] = useState('');
  const [fechaEmision, setFechaEmision] = useState(hoyLocal());
  const [montoTotal, setMontoTotal] = useState('');
  const [cliente, setCliente] = useState(CLIENTE_VACIO);
  const [metodos, setMetodos] = useState<MetodoFormulario[]>([]);
  const [metodoSeleccionado, setMetodoSeleccionado] = useState('');
  const [montoMetodo, setMontoMetodo] = useState('');
  const [confirmando, setConfirmando] = useState(false);
  const [registrando, setRegistrando] = useState(false);

  // Registros
  const [facturas, setFacturas] = useState<FacturaRegistrada[]>([]);
  const [archivos, setArchivos] = useState<ArchivoRegistros[]>([]);
  const [cargandoRegistros, setCargandoRegistros] = useState(false);

  const manejarError = useCallback((error: unknown, mensaje: string) => {
    if (error instanceof SesionExpiradaError) {
      toast.error('Tu sesión expiró. Ingresa de nuevo.');
      onSesionExpirada();
      return;
    }
    toast.error(error instanceof Error ? error.message : mensaje);
  }, [onSesionExpirada]);

  const cargarCatalogo = useCallback(async () => {
    try {
      setCatalogo(await obtenerCatalogo());
      setErrorCatalogo(null);
    } catch (error) {
      if (error instanceof SesionExpiradaError) {
        onSesionExpirada();
        return;
      }
      setCatalogo(null);
      setErrorCatalogo(error instanceof Error ? error.message : 'No se pudo cargar la configuración');
      setPestana('registros');
    }
  }, [onSesionExpirada]);

  const cargarRegistros = useCallback(async () => {
    setCargandoRegistros(true);
    try {
      const [lista, archivosResp] = await Promise.all([listarFacturas(), listarArchivos()]);
      setFacturas(lista.facturas.slice().reverse());
      setArchivos(archivosResp.archivos);
    } catch (error) {
      manejarError(error, 'No se pudieron cargar los registros');
    } finally {
      setCargandoRegistros(false);
    }
  }, [manejarError]);

  useEffect(() => {
    void cargarCatalogo();
    void cargarRegistros();
  }, [cargarCatalogo, cargarRegistros]);

  // ---------- Derivados ----------
  const eventosVigentes = useMemo(() => {
    const ahora = Date.now();
    return (catalogo?.eventos ?? []).filter(
      (evento) => ahora >= new Date(evento.fecha_inicio).getTime() && ahora <= new Date(evento.fecha_fin).getTime(),
    );
  }, [catalogo]);

  const evento = eventosVigentes.find((item) => item.id === eventoId);
  const localesDisponibles = useMemo(
    () => filtrarLocalesPorEvento(evento, catalogo?.locales ?? []),
    [evento, catalogo],
  );
  const metodosDisponibles = useMemo(() => {
    const configurados = new Set((evento?.evento_cupones ?? []).filter((c) => c.cupones).map((c) => c.metodo_pago_id));
    return (catalogo?.metodos_pago ?? []).filter((metodo) => configurados.has(metodo.id));
  }, [evento, catalogo]);

  const parametros = resolverParametrosCalculo(evento, catalogo?.locales ?? [], localId);
  const resultado = calcularResultadoMetodos(
    evento ? { valor_minimo: parametros.valorMinimo, valor_maximo: parametros.valorMaximo } : undefined,
    metodos,
    {},
    parametros.acumulaSaldo,
  );

  const totalMetodos = metodos.reduce((suma, m) => suma + m.monto, 0);
  const montoNum = parseFloat(montoTotal);
  const pendiente = Number.isFinite(montoNum) ? Math.max(montoNum - totalMetodos, 0) : 0;

  useEffect(() => {
    if (localId && !localesDisponibles.some((local) => local.id === localId)) setLocalId('');
  }, [localesDisponibles, localId]);

  useEffect(() => {
    setMontoMetodo(pendiente > 0 ? pendiente.toFixed(2) : '');
  }, [pendiente]);

  // ---------- Acciones ----------
  const agregarMetodo = () => {
    if (!evento) return toast.error('Selecciona la campaña primero');
    if (!metodoSeleccionado) return toast.error('Selecciona un método de pago');
    const monto = parseFloat(montoMetodo);
    if (!Number.isFinite(monto) || monto <= 0) return toast.error('El monto debe ser mayor a 0');
    if (!Number.isFinite(montoNum) || montoNum <= 0) return toast.error('Ingresa primero el monto de la factura');
    if (totalMetodos + monto > montoNum + 0.009) return toast.error('El total de los métodos excede el monto de la factura');
    if (metodos.some((m) => m.id === metodoSeleccionado)) return toast.error('Ese método ya fue agregado');

    const config = evento.evento_cupones.find((c) => c.metodo_pago_id === metodoSeleccionado);
    if (!config?.cupones) return toast.error('Este método de pago no tiene cupón configurado para la campaña');

    setMetodos((actuales) => [
      ...actuales,
      {
        id: metodoSeleccionado,
        nombre: metodosDisponibles.find((m) => m.id === metodoSeleccionado)?.nombre ?? '',
        monto: Number(monto.toFixed(2)),
        cuponId: config.cupones!.id,
        cuponNombre: config.cupones!.nombre,
        cuponNumero: config.cupones!.numero,
      },
    ]);
    setMetodoSeleccionado('');
  };

  const validarFormulario = () => {
    if (!evento) return 'Selecciona la campaña';
    if (!localId) return 'Selecciona el local';
    if (!FACTURA_FORMAT_REGEX.test(numeroFactura)) return `El número de factura debe tener el formato ${FACTURA_FORMAT_LABEL}`;
    if (!fechaEmision) return 'Ingresa la fecha de emisión';
    if (!Number.isFinite(montoNum) || montoNum <= 0) return 'Ingresa el monto de la factura';
    if (!cliente.cedula.trim()) return 'Ingresa la cédula del cliente';
    if (!cliente.nombre.trim()) return 'Ingresa el nombre del cliente';
    if (metodos.length === 0) return 'Agrega al menos un método de pago';
    if (Math.abs(totalMetodos - montoNum) > 0.009) {
      return `El total de los métodos (${dinero(totalMetodos)}) debe ser igual al monto de la factura (${dinero(montoNum)})`;
    }
    return null;
  };

  const solicitarConfirmacion = () => {
    const error = validarFormulario();
    if (error) {
      toast.error(error);
      return;
    }
    setConfirmando(true);
  };

  const limpiarFactura = () => {
    setNumeroFactura('');
    setMontoTotal('');
    setFechaEmision(hoyLocal());
    setCliente(CLIENTE_VACIO);
    setMetodos([]);
    setMetodoSeleccionado('');
  };

  const confirmarRegistro = async () => {
    if (!evento) return;
    setRegistrando(true);
    try {
      const respuesta = await registrarFactura({
        evento_id: evento.id,
        local_id: localId,
        numero_factura: numeroFactura,
        monto_total: montoNum,
        fecha_emision: fechaEmision,
        total_entregables: resultado.tickets,
        cliente: { ...cliente, genero: cliente.genero || null },
        regla: {
          regla_calculo_id: parametros.regla?.id ?? null,
          categoria_id_aplicada: parametros.categoriaId || null,
          valor_minimo_aplicado: parametros.valorMinimo,
          valor_maximo_aplicado: parametros.valorMaximo,
          regla_calculo_origen: origenReglaCalculo(parametros.regla),
          acumula_saldo_aplicado: parametros.acumulaSaldo,
        },
        metodos: resultado.metodos.map((m) => ({
          metodo_pago_id: m.id,
          metodo_pago_nombre: m.nombre,
          monto: m.monto,
          cupon_id: m.cuponId,
          cupon_nombre: m.cuponNombre,
          cupon_numero: m.cuponNumero,
          entregables_calculados: m.entregablesCalculados,
          // Sin saldo previo: lo que no alcanzó para un ticket se suma al
          // saldo del cliente al subir los registros.
          sobrante: parametros.acumulaSaldo ? (m.saldoNuevo ?? 0) : 0,
        })),
      });
      toast.success(
        respuesta.total_entregables > 0
          ? `Factura registrada. Imprimiendo ${respuesta.total_entregables} ticket(s).`
          : 'Factura registrada. No genera tickets.',
      );
      setConfirmando(false);
      limpiarFactura();
      void cargarRegistros();
      void onRecargarEstado();
    } catch (error) {
      manejarError(error, 'No se pudo registrar la factura');
    } finally {
      setRegistrando(false);
    }
  };

  const descargar = async (fecha: string) => {
    try {
      await descargarRegistros(fecha);
    } catch (error) {
      manejarError(error, 'No se pudieron descargar los registros');
    }
  };

  const nombreLocal = (id: string) => catalogo?.locales.find((l) => l.id === id)?.nombre ?? '—';

  // ---------- Render ----------
  return (
    <div className="min-h-screen bg-slate-100">
      <header className="sticky top-0 z-20 border-b border-amber-500 bg-amber-400 text-slate-950 shadow-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <WifiOff className="h-5 w-5" />
            <div>
              <div className="text-sm font-bold uppercase tracking-wide">Modo contingencia · Sin conexión</div>
              <div className="text-xs opacity-80">
                {estado.config ? `Configuración del ${formatearFechaCorta(estado.config.fecha)}` : 'Sin configuración'} · PC {estado.pc_id}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden sm:inline">{usuario.nombre}</span>
            <Button size="sm" variant="outline" className="border-slate-900/20 bg-white/70" onClick={onSalir}>
              <LogOut className="mr-1.5 h-4 w-4" /> Salir
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-4 p-4">
        {errorCatalogo && (
          <div className="flex flex-col gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorCatalogo} Puedes descargar los registros ya guardados en la pestaña Registros.</span>
            </div>
            <CargarRespaldo onCargado={() => { void onRecargarEstado(); void cargarCatalogo(); }} />
          </div>
        )}

        <Tabs value={pestana} onValueChange={setPestana} className="gap-4">
          <TabsList>
            <TabsTrigger value="registrar" disabled={!catalogo}>
              <Ticket className="h-4 w-4" /> Registrar factura
            </TabsTrigger>
            <TabsTrigger value="registros">
              <FileText className="h-4 w-4" /> Registros ({facturas.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="registrar">
            {catalogo && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="space-y-4 lg:col-span-2">
                  <Card>
                    <CardHeader className="pb-3"><CardTitle className="text-base">Factura</CardTitle></CardHeader>
                    <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label>Campaña</Label>
                        <Select value={eventoId} onValueChange={(v) => { setEventoId(v); setMetodos([]); }}>
                          <SelectTrigger><SelectValue placeholder={eventosVigentes.length ? 'Selecciona la campaña' : 'No hay campañas vigentes'} /></SelectTrigger>
                          <SelectContent>
                            {eventosVigentes.map((ev) => <SelectItem key={ev.id} value={ev.id}>{ev.nombre}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label>Local</Label>
                        <Select value={localId} onValueChange={(v) => { setLocalId(v); }} disabled={!evento}>
                          <SelectTrigger><SelectValue placeholder="Selecciona el local" /></SelectTrigger>
                          <SelectContent>
                            {localesDisponibles.map((local) => <SelectItem key={local.id} value={local.id}>{local.nombre}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="numero">Número de factura</Label>
                        <Input id="numero" value={numeroFactura} placeholder={FACTURA_FORMAT_LABEL} inputMode="numeric"
                          onChange={(e) => setNumeroFactura(formatearNumeroFactura(e.target.value))} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="emision">Fecha de emisión</Label>
                        <Input id="emision" type="date" value={fechaEmision} max={hoyLocal()} onChange={(e) => setFechaEmision(e.target.value)} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="monto">Monto de la factura</Label>
                        <Input id="monto" type="number" min="0" step="0.01" value={montoTotal} onChange={(e) => setMontoTotal(e.target.value)} />
                      </div>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base">Cliente</CardTitle>
                      <p className="text-xs text-slate-500">Sin internet no hay búsqueda por cédula: escribe los datos a mano.</p>
                    </CardHeader>
                    <CardContent className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="cedula">Cédula / RUC</Label>
                        <Input id="cedula" value={cliente.cedula} inputMode="numeric"
                          onChange={(e) => setCliente({ ...cliente, cedula: e.target.value.replace(/\D/g, '').slice(0, 13) })} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="telefono">Teléfono</Label>
                        <Input id="telefono" value={cliente.telefono} inputMode="tel" onChange={(e) => setCliente({ ...cliente, telefono: e.target.value })} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="nombre">Nombres</Label>
                        <Input id="nombre" value={cliente.nombre} onChange={(e) => setCliente({ ...cliente, nombre: e.target.value.toUpperCase() })} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="apellido">Apellidos</Label>
                        <Input id="apellido" value={cliente.apellido} onChange={(e) => setCliente({ ...cliente, apellido: e.target.value.toUpperCase() })} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="correo">Correo</Label>
                        <Input id="correo" type="email" value={cliente.correo} onChange={(e) => setCliente({ ...cliente, correo: e.target.value.trim() })} />
                      </div>
                      <div className="space-y-1.5">
                        <Label>Género</Label>
                        <Select value={cliente.genero} onValueChange={(v) => setCliente({ ...cliente, genero: v })}>
                          <SelectTrigger><SelectValue placeholder="Opcional" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="femenino">Femenino</SelectItem>
                            <SelectItem value="masculino">Masculino</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-3"><CardTitle className="text-base">Métodos de pago</CardTitle></CardHeader>
                    <CardContent className="space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Select value={metodoSeleccionado} onValueChange={setMetodoSeleccionado} disabled={!evento}>
                          <SelectTrigger className="sm:flex-1"><SelectValue placeholder="Método de pago" /></SelectTrigger>
                          <SelectContent>
                            {metodosDisponibles.map((m) => <SelectItem key={m.id} value={m.id}>{m.nombre}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <Input type="number" min="0" step="0.01" className="sm:w-36" value={montoMetodo}
                          onChange={(e) => setMontoMetodo(e.target.value)} placeholder="Monto" />
                        <Button type="button" variant="outline" onClick={agregarMetodo}><Plus className="mr-1 h-4 w-4" /> Agregar</Button>
                      </div>
                      {metodos.length > 0 && (
                        <ul className="divide-y rounded-md border">
                          {resultado.metodos.map((m) => (
                            <li key={m.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                              <div>
                                <div className="font-medium">{m.nombre}</div>
                                <div className="text-xs text-slate-500">{m.cuponNombre} (x{m.cuponNumero}) · {m.entregablesCalculados} ticket(s)</div>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="tabular-nums">{dinero(m.monto)}</span>
                                <Button type="button" size="icon" variant="ghost" aria-label="Quitar"
                                  onClick={() => setMetodos((actuales) => actuales.filter((x) => x.id !== m.id))}>
                                  <Trash2 className="h-4 w-4 text-slate-500" />
                                </Button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </CardContent>
                  </Card>
                </div>

                <div className="space-y-4">
                  <Card className="lg:sticky lg:top-24">
                    <CardHeader className="pb-3"><CardTitle className="text-base">Resumen</CardTitle></CardHeader>
                    <CardContent className="space-y-3 text-sm">
                      <div className="rounded-lg bg-slate-900 p-4 text-center text-white">
                        <div className="text-xs uppercase tracking-wide text-white/60">Tickets a imprimir</div>
                        <div className="mt-1 text-4xl font-semibold tabular-nums">{resultado.tickets}</div>
                      </div>
                      <dl className="grid grid-cols-2 gap-y-1.5">
                        <dt className="text-slate-500">Monto factura</dt>
                        <dd className="text-right tabular-nums">{Number.isFinite(montoNum) ? dinero(montoNum) : '—'}</dd>
                        <dt className="text-slate-500">Métodos</dt>
                        <dd className="text-right tabular-nums">{dinero(totalMetodos)}</dd>
                        <dt className="text-slate-500">Valor por ticket</dt>
                        <dd className="text-right tabular-nums">{evento ? dinero(parametros.valorMinimo) : '—'}</dd>
                      </dl>
                      {resultado.excedenteDescartado > 0 && (
                        <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-900">
                          La factura supera el máximo; {dinero(resultado.excedenteDescartado)} no generan tickets.
                        </p>
                      )}
                      <p className="rounded-md bg-slate-50 p-2 text-xs leading-5 text-slate-600">
                        Sin internet no se usa el saldo acumulado del cliente. Lo que no alcance para un ticket se sumará a su saldo cuando se suban los registros.
                      </p>
                      <Button type="button" className="w-full bg-teal-700 hover:bg-teal-800" onClick={solicitarConfirmacion} disabled={registrando}>
                        <Printer className="mr-2 h-4 w-4" /> Registrar e imprimir
                      </Button>
                      <Button type="button" variant="ghost" className="w-full" onClick={limpiarFactura}>Limpiar</Button>
                    </CardContent>
                  </Card>
                </div>
              </div>
            )}
          </TabsContent>

          <TabsContent value="registros" className="space-y-4">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <CardTitle className="text-base">Facturas registradas hoy en esta PC</CardTitle>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => void cargarRegistros()} disabled={cargandoRegistros}>
                    <RefreshCw className={`mr-1.5 h-4 w-4 ${cargandoRegistros ? 'animate-spin' : ''}`} /> Actualizar
                  </Button>
                  <Button size="sm" onClick={() => void descargar(estado.hoy)} disabled={facturas.length === 0}>
                    <Download className="mr-1.5 h-4 w-4" /> Descargar registros
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {facturas.length === 0 ? (
                  <p className="text-sm text-slate-500">Todavía no hay facturas registradas hoy en esta PC.</p>
                ) : (
                  <div className="max-h-[480px] overflow-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Hora</TableHead>
                          <TableHead>Factura</TableHead>
                          <TableHead>Local</TableHead>
                          <TableHead>Cliente</TableHead>
                          <TableHead className="text-right">Monto</TableHead>
                          <TableHead className="text-right">Tickets</TableHead>
                          <TableHead>Usuario</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {facturas.map((f) => (
                          <TableRow key={f.id_local}>
                            <TableCell className="whitespace-nowrap">{new Date(f.fecha_registro).toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' })}</TableCell>
                            <TableCell className="whitespace-nowrap">{f.numero_factura}</TableCell>
                            <TableCell>{nombreLocal(f.local_id)}</TableCell>
                            <TableCell>{`${f.cliente.nombre} ${f.cliente.apellido}`.trim()}</TableCell>
                            <TableCell className="text-right tabular-nums">{dinero(f.monto_total)}</TableCell>
                            <TableCell className="text-right tabular-nums">{f.total_entregables}</TableCell>
                            <TableCell>{f.usuario_nombre}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Archivos de registros en esta PC</CardTitle>
                <p className="text-xs text-slate-500">
                  Al volver el internet, descarga el archivo de cada día de corte y entrégalo al administrador para que lo suba en Configuración › Contingencia.
                </p>
              </CardHeader>
              <CardContent>
                {archivos.length === 0 ? (
                  <p className="text-sm text-slate-500">No hay archivos de registros.</p>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {archivos.map((a) => (
                      <li key={a.nombre} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                        <div>
                          <div className="font-medium">{formatearFechaCorta(a.fecha)}</div>
                          <div className="text-xs text-slate-500">{a.nombre} · {a.facturas} factura(s)</div>
                        </div>
                        {a.fecha && (
                          <Button size="sm" variant="outline" onClick={() => void descargar(a.fecha!)}>
                            <Download className="mr-1.5 h-4 w-4" /> Descargar
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>

      <AlertDialog open={confirmando} onOpenChange={(abierto) => !registrando && setConfirmando(abierto)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Registrar e imprimir?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-1 text-sm">
                <p>Factura <strong>{numeroFactura}</strong> · {nombreLocal(localId)}</p>
                <p>Cliente: {`${cliente.nombre} ${cliente.apellido}`.trim()} ({cliente.cedula})</p>
                <p>Monto: {Number.isFinite(montoNum) ? dinero(montoNum) : '—'}</p>
                <p className="pt-2 text-base text-slate-900">Se imprimirán <strong>{resultado.tickets}</strong> ticket(s).</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={registrando}>Revisar</AlertDialogCancel>
            <AlertDialogAction
              disabled={registrando}
              className="bg-teal-700 hover:bg-teal-800"
              onClick={(event) => {
                event.preventDefault();
                void confirmarRegistro();
              }}
            >
              {registrando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Registrar e imprimir
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
