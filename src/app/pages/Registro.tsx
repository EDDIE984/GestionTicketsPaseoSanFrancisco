import { useState, useEffect, useMemo, useRef } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/app/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/app/components/ui/card';
import { Button } from '@/app/components/ui/button';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/app/components/ui/alert-dialog';
import { Textarea } from '@/app/components/ui/textarea';
import { Badge } from '@/app/components/ui/badge';
import { toast } from 'sonner';
import { CheckCircle2, X, Printer, PlusCircle, FileStack, LoaderCircle, RotateCcw, FileDown, ClipboardCheck } from 'lucide-react';
import { useAuth } from '@/app/components/AuthContext';
import { CONSULTA_CEDULA_CANCELADA, CONSULTA_CEDULA_TIMEOUT, consultarCedula } from '@/lib/api/cedula';
import { CONFIGURACION_SISTEMA_DEFAULT, fetchConfiguracionSistema } from '@/lib/api/configuracion-sistema';
import { enviarConsentimientoCliente } from '@/lib/api/consentimientos';
import { fetchClienteByCedula, upsertCliente } from '@/lib/api/clientes';
import {
  createFactura,
  existsFacturaByNumero,
  fetchFacturasDelDia,
  fetchEventosActivos,
  marcarFacturasComoImpresas,
  marcarFacturasComoNoImpresas,
  reversarFacturasRegistro,
} from '@/lib/api/facturas';
import { fetchLocales } from '@/lib/api/locales';
import { fetchMetodosPago } from '@/lib/api/metodos-pago';
import { fetchSaldosCliente, fetchSaldoPorCliente, fetchHistorialSaldoEvento, registrarMovimientosSaldoFactura, type SaldoMetodoPago } from '@/lib/api/saldo';
import { enviarTicketsACola, esperarTrabajoImpresion, type PosTicket } from '@/lib/api/pos-printer';
import type { FacturaVista } from '@/lib/types';
import {
  calcularResultadoMetodos as calcularResultadoMetodosBase,
  resolverParametrosCalculo as resolverParametrosCalculoBase,
} from '@/lib/calculo-tickets';

interface MetodoPagoLocal {
  id: string;
  nombre: string;
  monto: number;
  cuponId?: string;
  cuponNombre?: string;
  cuponNumero?: number;
  entregablesCalculados?: number;
  saldoAnterior?: number;
  saldoNuevo?: number;
}

interface MovimientoSaldoPendiente {
  metodoPagoId: string;
  metodoPagoNombre: string;
  cuponAplicado: string | null;
  saldoAnterior: number;
  saldoNuevo: number;
  ticketsGenerados: number;
}

interface FacturaPendiente {
  id: number;
  facturaId?: string;
  clienteId?: string;
  eventoNombre: string;
  eventoId: string;
  eventoValorMinimo: number;
  reglaCalculoId: string | null;
  categoriaIdAplicada: string;
  valorMinimoAplicado: number;
  valorMaximoAplicado: number;
  reglaCalculoOrigen: 'general' | 'categoria' | 'local';
  acumulaSaldoAplicado: boolean;
  cedula: string;
  nombre: string;
  apellido: string;
  direccion: string;
  telefono: string;
  correo: string;
  genero: string;
  numeroFactura: string;
  montoTotal: number;
  fechaEmision: string;
  fechaRegistro?: string;
  metodosPago: MetodoPagoLocal[];
  totalEntregables: number;
  localId: string;
  localNombre?: string;
  cuponAplicado: string | null;
  saldoAnterior: number;
  saldoNuevo: number;
  movimientosSaldo: MovimientoSaldoPendiente[];
}

const TICKET_PAPER_CHARS = 42;
const TEXTO_TERMINOS_TICKET =
  'AL PARTICIPAR EN EL PRESENTE SORTEO USTED CONOCE Y SE SOMETE A LOS TÉRMINOS Y CONDICIONES QUE SE ENCUENTRAN EN LA PÁGINA WEB DE PASEO SAN FRANCISCO WWW.PASEOSANFRANCISCO.EC';
const FACTURA_MAX_LENGTH = 17;
const FACTURA_FORMAT_REGEX = /^\d{3}-\d{3}-\d{9}$/;
const FACTURA_FORMAT_LABEL = '001-001-000000397';
const REGISTRO_PENDIENTE_KEY = 'gestion_tickets_registro_pendiente';

interface RegistroPendientePersistido {
  facturaIds: string[];
  usuarioId: string;
}

function formatearNumeroFactura(value: string) {
  const digitos = value.replace(/\D/g, '').slice(0, 15);
  const partes = [
    digitos.slice(0, 3),
    digitos.slice(3, 6),
    digitos.slice(6, 15),
  ].filter(Boolean);

  return partes.join('-');
}

interface EventoActivo {
  id: string;
  nombre: string;
  fecha_inicio: string;
  fecha_fin: string;
  valor_minimo: number;
  valor_maximo: number;
  activo: boolean;
  evento_categorias: Array<{
    categoria_id: string;
  }>;
  evento_reglas_calculo: Array<{
    id: string;
    categoria_id: string;
    aplica_todos: boolean;
    acumula_saldo: boolean;
    evento_regla_locales: Array<{ local_id: string }>;
    valor_minimo: number;
    valor_maximo: number;
    activo: boolean;
  }>;
  evento_cupones: Array<{
    cupon_id: string;
    metodo_pago_id: string | null;
    cupones: { id: string; nombre: string; numero: number };
  }>;
}

interface LocalDisponible {
  id: string;
  nombre: string;
  categoria_id: string;
  activo: boolean;
}

interface MetodoPagoDisponible {
  id: string;
  nombre: string;
  activo: boolean;
}

export function Registro() {
  const { user, loading: cargandoSesion } = useAuth();
  const revisandoRegistroPendiente = useRef(false);
  const impresionEnCursoRef = useRef(false);

  // Remote data
  const [eventosActivos, setEventosActivos] = useState<EventoActivo[]>([]);
  const [localesDisponibles, setLocalesDisponibles] = useState<LocalDisponible[]>([]);
  const [metodosPagoDisponibles, setMetodosPagoDisponibles] = useState<MetodoPagoDisponible[]>([]);
  const [facturas, setFacturas] = useState<FacturaVista[]>([]);
  // Consulta de cédula por webservice (se activa/desactiva en Configuración → Consulta de cédula)
  const [configCedula, setConfigCedula] = useState(CONFIGURACION_SISTEMA_DEFAULT);
  const [consultandoWebservice, setConsultandoWebservice] = useState(false);
  const [segundosRestantesCedula, setSegundosRestantesCedula] = useState(0);
  const consultaCedulaAbortRef = useRef<AbortController | null>(null);
  const [cargandoDatos, setCargandoDatos] = useState(true);

  useEffect(() => {
    const cargarDatos = async () => {
      setCargandoDatos(true);

      const [eventosResult, localesResult, metodosPagoResult, facturasResult, configResult] = await Promise.allSettled([
        fetchEventosActivos(),
        fetchLocales(),
        fetchMetodosPago(),
        fetchFacturasDelDia(),
        fetchConfiguracionSistema(),
      ]);

      if (configResult.status === 'fulfilled') {
        setConfigCedula(configResult.value);
      }

      if (eventosResult.status === 'fulfilled') {
        setEventosActivos(eventosResult.value);
      } else {
        toast.error('Error al cargar eventos');
      }

      if (localesResult.status === 'fulfilled') {
        setLocalesDisponibles(localesResult.value.filter((l) => l.activo));
      }

      if (metodosPagoResult.status === 'fulfilled') {
        setMetodosPagoDisponibles(metodosPagoResult.value.filter((m) => m.activo));
      }

      if (facturasResult.status === 'fulfilled') {
        setFacturas(facturasResult.value);
      } else {
        toast.error('Error al cargar facturas');
      }

      setCargandoDatos(false);
    };

    cargarDatos();
  }, []);

  // Si el usuario sale de Registro, se cancela cualquier consulta de cédula en curso.
  useEffect(() => () => {
    const controller = consultaCedulaAbortRef.current;
    consultaCedulaAbortRef.current = null;
    controller?.abort();
  }, []);

  // Cuenta regresiva visible mientras se espera al webservice de cédulas.
  useEffect(() => {
    if (!consultandoWebservice) return;
    setSegundosRestantesCedula(configCedula.consulta_cedula_timeout_segundos);
    const intervalo = window.setInterval(() => {
      setSegundosRestantesCedula((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(intervalo);
  }, [consultandoWebservice, configCedula.consulta_cedula_timeout_segundos]);

  // Botón "Ingresar manualmente": libera la pantalla al instante y avisa al usuario.
  const ingresarCedulaManualmente = () => {
    consultaCedulaAbortRef.current?.abort();
  };

  // Descarta en silencio una consulta en curso (cambio de cédula).
  const descartarConsultaCedula = () => {
    const controller = consultaCedulaAbortRef.current;
    if (!controller) return;
    consultaCedulaAbortRef.current = null;
    controller.abort();
    setConsultandoWebservice(false);
    setConsultandoCedula(false);
  };

  // Estado del cliente (persistente mientras se agregan facturas)
  const [cedula, setCedula] = useState('');
  const [nombre, setNombre] = useState('');
  const [apellido, setApellido] = useState('');
  const [direccion, setDireccion] = useState('');
  const [telefono, setTelefono] = useState('');
  const [correo, setCorreo] = useState('');
  const [genero, setGenero] = useState('');
  const [consultandoCedula, setConsultandoCedula] = useState(false);
  const [ultimaCedulaConsultada, setUltimaCedulaConsultada] = useState('');
  const [guardandoFacturas, setGuardandoFacturas] = useState(false);
  const [validandoFactura, setValidandoFactura] = useState(false);
  const [marcandoImpresion, setMarcandoImpresion] = useState(false);
  const [cerrandoSinImprimir, setCerrandoSinImprimir] = useState(false);
  const [reversandoRegistro, setReversandoRegistro] = useState(false);
  // Estado de la factura actual
  const [localId, setLocalId] = useState('');
  const [eventoId, setEventoId] = useState('');
  const [numeroFactura, setNumeroFactura] = useState('');
  const [montoTotal, setMontoTotal] = useState('');
  // Fecha actual en formato yyyy-mm-dd
  const getFechaActual = () => {
    const d = new Date();
    const month = (d.getMonth() + 1).toString().padStart(2, '0');
    const day = d.getDate().toString().padStart(2, '0');
    return `${d.getFullYear()}-${month}-${day}`;
  };
  const [fechaEmision, setFechaEmision] = useState(getFechaActual());
  const [metodosPago, setMetodosPago] = useState<MetodoPagoLocal[]>([]);
  const [metodoSeleccionado, setMetodoSeleccionado] = useState('');
  const [montoMetodo, setMontoMetodo] = useState('');
  // Facturas pendientes por registrar (en memoria temporal)
  const [facturasPendientes, setFacturasPendientes] = useState<FacturaPendiente[]>([]);
  const [mostrarDialogoTickets, setMostrarDialogoTickets] = useState(false);
  const [facturasActuales, setFacturasActuales] = useState<FacturaPendiente[]>([]);
  const [ticketsImpresos, setTicketsImpresos] = useState(false);
  const [mostrarConfirmacionReverso, setMostrarConfirmacionReverso] = useState(false);
  const [mostrarOpcionPdfAdmin, setMostrarOpcionPdfAdmin] = useState(false);
  const [mostrarConfirmacionPdf, setMostrarConfirmacionPdf] = useState(false);
  const [confirmandoPdf, setConfirmandoPdf] = useState(false);
  const [mostrarConfirmacionSinImprimir, setMostrarConfirmacionSinImprimir] = useState(false);
  const [registrandoSinImprimir, setRegistrandoSinImprimir] = useState(false);
  const [motivoReverso, setMotivoReverso] = useState('');
  const [clienteId, setClienteId] = useState<string | null>(null);
  const [saldosCliente, setSaldosCliente] = useState<SaldoMetodoPago[]>([]);
  const [mostrarHistorialSaldo, setMostrarHistorialSaldo] = useState(false);
  const [cargandoHistorial, setCargandoHistorial] = useState(false);
  const [historialSaldoData, setHistorialSaldoData] = useState<Array<{
    id: string; numero_factura: string; monto_factura: number; local_nombre: string;
    metodo_pago_id: string | null; metodo_pago_nombre: string; cupon_aplicado: string | null; saldo_anterior: number; saldo_nuevo: number; tickets_generados: number; created_at: string;
  }>>([]);
  // Estados para la pestaña de consulta de saldo
  const [cedulaConsulta, setCedulaConsulta] = useState('');
  const [consultandoSaldo, setConsultandoSaldo] = useState(false);
  const [resultadoSaldo, setResultadoSaldo] = useState<{
    cliente: { nombre: string; apellido: string; cedula: string } | null;
    saldos: Array<{ evento_id: string; evento_nombre: string; metodo_pago_id: string | null; metodo_pago_nombre: string; saldo: number; updated_at: string }>;
    historial: Array<{ id: string; evento_nombre: string; numero_factura: string; monto_factura: number; metodo_pago_id: string | null; metodo_pago_nombre: string; cupon_aplicado: string | null; saldo_anterior: number; saldo_nuevo: number; tickets_generados: number; created_at: string }>;
  } | null>(null);

  useEffect(() => {
    if (cargandoSesion || revisandoRegistroPendiente.current) return;

    const registroGuardado = sessionStorage.getItem(REGISTRO_PENDIENTE_KEY);
    if (!registroGuardado) return;

    let registroPendiente: RegistroPendientePersistido;
    try {
      registroPendiente = JSON.parse(registroGuardado) as RegistroPendientePersistido;
    } catch {
      sessionStorage.removeItem(REGISTRO_PENDIENTE_KEY);
      return;
    }

    if (
      !user ||
      registroPendiente.usuarioId !== user.id ||
      !Array.isArray(registroPendiente.facturaIds) ||
      registroPendiente.facturaIds.length === 0
    ) {
      return;
    }

    revisandoRegistroPendiente.current = true;
    setReversandoRegistro(true);
    void reversarFacturasRegistro({
      facturaIds: registroPendiente.facturaIds,
      usuarioId: user.id,
      motivo: 'Reverso automático por recarga sin imprimir tickets ni reversar el registro',
    })
      .then(async (result) => {
        sessionStorage.removeItem(REGISTRO_PENDIENTE_KEY);
        setFacturas(await fetchFacturasDelDia());
        toast.info(`Se reversó automáticamente el registro pendiente (${result.facturas_reversadas} factura${result.facturas_reversadas === 1 ? '' : 's'})`);
      })
      .catch((error) => {
        console.error('No se pudo reversar automáticamente el registro pendiente', error);
        toast.error(error instanceof Error ? error.message : 'No se pudo reversar automáticamente el registro pendiente');
      })
      .finally(() => {
        setReversandoRegistro(false);
      });
  }, [cargandoSesion, user]);
  const eventoSeleccionado = useMemo(
    () => eventosActivos.find((evento) => evento.id === eventoId),
    [eventosActivos, eventoId]
  );
  const cuponAutomatico = useMemo(
    () => eventoSeleccionado?.evento_cupones.find((config) => config.metodo_pago_id === metodoSeleccionado)?.cupones,
    [eventoSeleccionado, metodoSeleccionado],
  );
  const metodoPagoIdsConfigurados = useMemo(
    () => new Set((eventoSeleccionado?.evento_cupones ?? []).map((config) => config.metodo_pago_id).filter(Boolean)),
    [eventoSeleccionado],
  );
  useEffect(() => {
    if (metodoSeleccionado && !metodoPagoIdsConfigurados.has(metodoSeleccionado)) {
      setMetodoSeleccionado('');
    }
  }, [metodoPagoIdsConfigurados, metodoSeleccionado]);
  const localesFiltradosPorEvento = useMemo(() => {
    if (!eventoId || !eventoSeleccionado) return localesDisponibles;
    const categoriasGenerales = new Set(eventoSeleccionado.evento_categorias.map((item) => item.categoria_id));
    const reglasActivas = eventoSeleccionado.evento_reglas_calculo.filter((regla) => regla.activo);
    const categoriasConRegla = new Set(reglasActivas.filter((regla) => regla.aplica_todos).map((regla) => regla.categoria_id));
    const localesConRegla = new Set(reglasActivas.flatMap((regla) => regla.evento_regla_locales.map((item) => item.local_id)));
    return localesDisponibles.filter((local) =>
      categoriasGenerales.has(local.categoria_id) || categoriasConRegla.has(local.categoria_id) || localesConRegla.has(local.id),
    );
  }, [eventoId, eventoSeleccionado, localesDisponibles]);

  useEffect(() => {
    if (!localId) return;
    if (!localesFiltradosPorEvento.some((local) => local.id === localId)) {
      setLocalId('');
    }
  }, [localesFiltradosPorEvento, localId]);

  const procesando = cargandoDatos || consultandoCedula || guardandoFacturas || validandoFactura || marcandoImpresion || cerrandoSinImprimir || reversandoRegistro;
  const mensajeProceso = guardandoFacturas
    ? 'Registrando facturas...'
    : consultandoCedula
      ? consultandoWebservice
        ? `Consultando datos de la cédula... (${segundosRestantesCedula}s)`
        : 'Consultando cédula...'
      : validandoFactura
        ? 'Validando factura...'
        : marcandoImpresion
          ? 'Marcando tickets como impresos...'
          : reversandoRegistro
            ? 'Reversando registro...'
            : 'Cargando información...';

  const calcularTotalMetodos = () => {
    return metodosPago.reduce((sum, m) => sum + m.monto, 0);
  };

  // Cálculo compartido con el aplicativo de contingencia (src/lib/calculo-tickets.ts).
  const resolverParametrosCalculo = (evento: EventoActivo | undefined, localSeleccionadoId: string) =>
    resolverParametrosCalculoBase(evento, localesDisponibles, localSeleccionadoId);
  const parametrosCalculoActual = resolverParametrosCalculo(eventoSeleccionado, localId);

  const totalMetodosCoincideConFactura = () => {
    const totalFactura = parseFloat(montoTotal);
    if (!Number.isFinite(totalFactura) || totalFactura <= 0) return false;
    return Math.abs(calcularTotalMetodos() - totalFactura) <= 0.009;
  };

  const calcularSaldoPendiente = () => {
    const totalFactura = parseFloat(montoTotal);
    if (!Number.isFinite(totalFactura) || totalFactura <= 0) return 0;
    return Math.max(totalFactura - calcularTotalMetodos(), 0);
  };

  const saldosPorMetodo = useMemo(
    () => Object.fromEntries(
      saldosCliente
        .filter((saldo) => saldo.metodo_pago_id)
        .map((saldo) => [saldo.metodo_pago_id as string, Number(saldo.saldo)]),
    ),
    [saldosCliente],
  );

  const saldoHistoricoSinClasificar = useMemo(
    () => saldosCliente
      .filter((saldo) => !saldo.metodo_pago_id)
      .reduce((total, saldo) => total + Number(saldo.saldo), 0),
    [saldosCliente],
  );

  const resumenSaldosEvento = useMemo(
    () => (eventoSeleccionado?.evento_cupones ?? []).map((config) => ({
      metodoPagoId: config.metodo_pago_id,
      metodoPagoNombre: metodosPagoDisponibles.find((metodo) => metodo.id === config.metodo_pago_id)?.nombre ?? 'Método de pago',
      saldo: config.metodo_pago_id ? (saldosPorMetodo[config.metodo_pago_id] ?? 0) : 0,
    })).filter((item) => item.metodoPagoId),
    [eventoSeleccionado, metodosPagoDisponibles, saldosPorMetodo],
  );

  const calcularResultadoMetodos = (
    evento: EventoActivo | undefined,
    metodos: MetodoPagoLocal[],
    saldosActuales: Record<string, number>,
    acumulaSaldo = true,
  ) => calcularResultadoMetodosBase(evento, metodos, saldosActuales, acumulaSaldo);

  const calcularSaldosAGenerar = () => {
    if (!eventoSeleccionado) return [];
    const evento = eventosActivos.find((e) => e.id === eventoId);
    const montoFactura = parseFloat(montoTotal);
    if (!evento || !Number.isFinite(montoFactura) || montoFactura <= 0 || metodosPago.length === 0) {
      return resumenSaldosEvento;
    }
    const parametros = resolverParametrosCalculo(evento, localId);
    const resultado = calcularResultadoMetodos(
      { ...evento, valor_minimo: parametros.valorMinimo, valor_maximo: parametros.valorMaximo },
      metodosPago,
      saldosPorMetodo,
      parametros.acumulaSaldo,
    );
    return resumenSaldosEvento.map((saldo) => ({
      ...saldo,
      saldo: parametros.acumulaSaldo
        ? (resultado.saldosNuevos[saldo.metodoPagoId as string] ?? saldo.saldo)
        : saldo.saldo,
    }));
  };

  useEffect(() => {
    const saldoPendiente = calcularSaldoPendiente();
    setMontoMetodo(saldoPendiente > 0 ? saldoPendiente.toFixed(2) : '');
  }, [montoTotal, metodosPago]);

  useEffect(() => {
    if (!clienteId || !eventoId) {
      setSaldosCliente([]);
      return;
    }
    fetchSaldosCliente(clienteId, eventoId).then(setSaldosCliente).catch(() => setSaldosCliente([]));
  }, [clienteId, eventoId]);

  const validarEventoVigente = (evento?: EventoActivo) => {
    if (!evento) return 'Debes seleccionar un evento válido';

    const ahora = Date.now();
    const inicio = new Date(evento.fecha_inicio).getTime();
    const fin = new Date(evento.fecha_fin).getTime();

    if (Number.isNaN(inicio) || Number.isNaN(fin)) {
      return 'El evento seleccionado no tiene una vigencia válida';
    }

    if (ahora < inicio || ahora > fin) {
      return 'El evento seleccionado no está vigente en este momento';
    }

    return null;
  };

  const validarMontoEvento = (evento: EventoActivo | undefined, monto: number) => {
    const errorVigencia = validarEventoVigente(evento);
    if (errorVigencia) return errorVigencia;
    if (!evento) return 'Debes seleccionar un evento válido';

    return null;
  };

  const agregarMetodoPago = () => {
    if (!metodoSeleccionado || !montoMetodo) {
      toast.error('Selecciona un método de pago y especifica el monto');
      return;
    }
    if (!eventoId) {
      toast.error('Debes seleccionar un evento primero');
      return;
    }
    const monto = parseFloat(montoMetodo);
    if (isNaN(monto) || monto <= 0) {
      toast.error('El monto debe ser mayor a 0');
      return;
    }
    const totalActual = calcularTotalMetodos();
    const montoTotalNum = parseFloat(montoTotal);
    if (!Number.isFinite(montoTotalNum) || montoTotalNum <= 0) {
      toast.error('Ingresa un monto total válido');
      return;
    }
    const evento = eventosActivos.find((e) => e.id === eventoId);
    const errorMontoEvento = validarMontoEvento(evento, montoTotalNum);
    if (errorMontoEvento) {
      toast.error(errorMontoEvento);
      return;
    }
    if (totalActual + monto > montoTotalNum) {
      toast.error('El total de los métodos de pago excede el monto de la factura');
      return;
    }

    const metodoNombre = metodosPagoDisponibles.find(
      (m) => m.id === metodoSeleccionado
    )?.nombre || '';

    if (metodosPago.some((metodo) => metodo.id === metodoSeleccionado)) {
      toast.error('Este método de pago ya fue agregado. Elimínalo si necesitas cambiar su monto.');
      return;
    }

    // Obtener número del cupón (multiplicador)
    let cuponNumero = 1; // Por defecto sin cupón = multiplicador 1
    let cuponNombre: string | undefined = undefined;
    let cuponId: string | undefined = undefined;

    const eventoCupones = eventosActivos.find((e) => e.id === eventoId)?.evento_cupones ?? [];
    const cupon = eventoCupones.find((ec) => ec.metodo_pago_id === metodoSeleccionado)?.cupones;
    if (!cupon) {
      toast.error('Este método de pago no tiene un cupón configurado para la campaña');
      return;
    }
    cuponNumero = cupon.numero;
    cuponNombre = cupon.nombre;
    cuponId = cupon.id;

    const nuevosMetodos = [
      ...metodosPago,
      {
        id: metodoSeleccionado,
        nombre: metodoNombre,
        monto: monto,
        cuponId: cuponId,
        cuponNombre: cuponNombre,
        cuponNumero: cuponNumero,
        entregablesCalculados: 0,
      },
    ];
    const parametros = resolverParametrosCalculo(evento, localId);
    const resultadoFactura = calcularResultadoMetodos(
      evento ? { ...evento, valor_minimo: parametros.valorMinimo, valor_maximo: parametros.valorMaximo } : undefined,
      nuevosMetodos,
      saldosPorMetodo,
      parametros.acumulaSaldo,
    );

    if (resultadoFactura.excedenteDescartado > 0) {
      toast.warning(
        `Esta factura supera el máximo ${parametros.regla ? 'de la excepción aplicada' : 'de la campaña'}. ` +
        `Se generarán ${resultadoFactura.tickets} ticket(s) y $${resultadoFactura.excedenteDescartado.toFixed(2)} no acumulará saldo.`,
        { duration: 6000 }
      );
    }

    setMetodosPago(resultadoFactura.metodos);

    setMetodoSeleccionado('');
  };

  const eliminarMetodoPago = (index: number) => {
    const metodosRestantes = metodosPago.filter((_, i) => i !== index);
    const evento = eventosActivos.find((item) => item.id === eventoId);
    const parametros = resolverParametrosCalculo(evento, localId);
    const resultado = calcularResultadoMetodos(
      evento ? { ...evento, valor_minimo: parametros.valorMinimo, valor_maximo: parametros.valorMaximo } : undefined,
      metodosRestantes,
      saldosPorMetodo,
      parametros.acumulaSaldo,
    );
    setMetodosPago(resultado.metodos);
  };

  const obtenerCuponAplicado = (metodos: MetodoPagoLocal[]) => {
    const cupones = metodos
      .map((metodo) => metodo.cuponNombre?.trim())
      .filter((cupon): cupon is string => Boolean(cupon));

    return cupones.length ? Array.from(new Set(cupones)).join(', ') : null;
  };

  // Limpiar solo los campos de factura y métodos de pago (eventoId NO se limpia)
  const limpiarFactura = () => {
    setNumeroFactura('');
    setMontoTotal('');
    setFechaEmision(getFechaActual());
    setMetodosPago([]);
    setMetodoSeleccionado('');
    setMontoMetodo('');
  };

  // Limpiar todo (cliente, evento y factura)
  const limpiarCliente = () => {
    setCedula('');
    setNombre('');
    setApellido('');
    setDireccion('');
    setTelefono('');
    setCorreo('');
    setGenero('');
    setUltimaCedulaConsultada('');
    setClienteId(null);
    setSaldosCliente([]);
    setEventoId('');
    setLocalId('');
    limpiarFactura();
  };

  const cambiarCedula = (nuevaCedula: string) => {
    const hayDatosDelClienteAnterior = Boolean(
      ultimaCedulaConsultada ||
      clienteId ||
      nombre ||
      apellido ||
      direccion ||
      telefono ||
      correo ||
      genero
    );
    const esOtraCedula = nuevaCedula.trim() !== cedula.trim();

    if (esOtraCedula) {
      // Una respuesta tardía de la cédula anterior no debe llenar los datos de la nueva.
      descartarConsultaCedula();
    }

    if (esOtraCedula && hayDatosDelClienteAnterior) {
      limpiarCliente();
    }

    setCedula(nuevaCedula);
  };

  const separarNombreCompleto = (nombreCompleto?: string) => {
    const partes = (nombreCompleto ?? '').trim().split(/\s+/).filter(Boolean);
    if (partes.length <= 2) {
      return { apellidos: '', nombres: partes.join(' ') };
    }

    return {
      apellidos: partes.slice(0, 2).join(' '),
      nombres: partes.slice(2).join(' '),
    };
  };

  const normalizarGenero = (valor?: string) => {
    const generoApi = (valor ?? '').trim().toLowerCase();
    if (['hombre', 'masculino', 'm'].includes(generoApi)) return 'masculino';
    if (['mujer', 'femenino', 'f'].includes(generoApi)) return 'femenino';
    return '';
  };

  const construirDireccion = (...partes: Array<string | undefined>) => {
    return partes
      .map((parte) => parte?.trim())
      .filter((parte): parte is string => Boolean(parte && parte !== '00'))
      .join(', ');
  };

  const cargarClienteGuardado = async (cedulaLimpia: string) => {
    const cliente = await fetchClienteByCedula(cedulaLimpia);
    if (!cliente) return false;

    setCedula(cliente.cedula);
    setNombre(cliente.nombre);
    setApellido(cliente.apellido);
    setDireccion(cliente.direccion ?? '');
    setTelefono(cliente.telefono ?? '');
    setCorreo(cliente.correo ?? '');
    setGenero(cliente.genero ?? '');
    setClienteId(cliente.id);
    setUltimaCedulaConsultada(cedulaLimpia);
    toast.success('Cliente cargado desde la base');
    return true;
  };

  const consultarDatosCedula = async () => {
    const cedulaLimpia = cedula.trim();
    if (!cedulaLimpia || cedulaLimpia === ultimaCedulaConsultada) return;

    setConsultandoCedula(true);
    try {
      const clienteExiste = await cargarClienteGuardado(cedulaLimpia);
      if (clienteExiste) {
        setConsultandoCedula(false);
        return;
      }
    } catch {
      setConsultandoCedula(false);
      toast.error('No se pudo consultar la cédula');
      return;
    }

    // Consulta al webservice desactivada por el administrador: ingreso manual.
    if (!configCedula.consulta_cedula_activa) {
      setUltimaCedulaConsultada(cedulaLimpia);
      setConsultandoCedula(false);
      toast.info('Cliente nuevo: ingresa los datos manualmente');
      return;
    }

    const controller = new AbortController();
    consultaCedulaAbortRef.current = controller;
    setConsultandoWebservice(true);
    try {
      const datos = await consultarCedula(cedulaLimpia, {
        timeoutMs: configCedula.consulta_cedula_timeout_segundos * 1000,
        signal: controller.signal,
      });
      setUltimaCedulaConsultada(cedulaLimpia);
      if (!datos?.cedula && !datos?.nombre) {
        toast.info('No se encontró información para la cédula. Ingresa los datos manualmente');
        return;
      }

      const { nombres, apellidos } = separarNombreCompleto(datos.nombre);
      const direccionApi = construirDireccion(
        datos.lugarDomicilio,
        datos.calleDomicilio,
        datos.numeracionDomicilio
      );
      const generoApi = normalizarGenero(datos.genero);

      setCedula(datos.cedula ?? cedulaLimpia);
      setNombre(nombres);
      setApellido(apellidos);
      if (direccionApi) setDireccion(direccionApi);
      if (generoApi) setGenero(generoApi);
      toast.success('Datos de cédula cargados');
    } catch (error) {
      const mensaje = error instanceof Error ? error.message : '';
      // Cancelada por cambio de cédula o salida de la pantalla: no tocar el estado.
      if (mensaje === CONSULTA_CEDULA_CANCELADA && consultaCedulaAbortRef.current !== controller) return;

      setUltimaCedulaConsultada(cedulaLimpia);
      if (mensaje === CONSULTA_CEDULA_TIMEOUT) {
        toast.warning('La consulta de cédula está tardando demasiado. Ingresa los datos manualmente', {
          duration: 6000,
        });
      } else if (mensaje === CONSULTA_CEDULA_CANCELADA) {
        toast.info('Ingresa los datos del cliente manualmente');
      } else {
        toast.error('No se pudo consultar la cédula. Ingresa los datos manualmente');
      }
    } finally {
      if (consultaCedulaAbortRef.current === controller) {
        consultaCedulaAbortRef.current = null;
        setConsultandoWebservice(false);
        setConsultandoCedula(false);
      }
    }
  };

  // Agregar factura a la lista temporal
  const validarNumeroFacturaDisponible = async (numero: string) => {
    const numeroLimpio = numero.trim();
    if (!numeroLimpio) return 'Ingresa el número de factura';
    if (!FACTURA_FORMAT_REGEX.test(numeroLimpio)) {
      return `La factura debe tener el formato ${FACTURA_FORMAT_LABEL}`;
    }

    const duplicadaPendiente = facturasPendientes.some(
      (factura) =>
        factura.numeroFactura.trim() === numeroLimpio &&
        factura.localId === localId &&
        factura.eventoId === eventoId
    );
    if (duplicadaPendiente) {
      return `La factura ${numeroLimpio} ya está en la lista pendiente para este local y campaña`;
    }

    const existeEnBase = await existsFacturaByNumero(numeroLimpio, localId, eventoId);
    if (existeEnBase) {
      return `La factura ${numeroLimpio} ya fue registrada por este local en esta campaña`;
    }

    return null;
  };

  const agregarFacturaPendiente = async () => {
    // Validar campos vacíos
    const campos = [eventoId, localId, cedula, nombre, apellido, direccion, telefono, correo, genero, numeroFactura, montoTotal, fechaEmision];
    if (campos.some((c) => !c || c.trim() === '')) {
      toast.error('Todos los campos son obligatorios');
      return;
    }
    if (metodosPago.length === 0) {
      toast.error('Debe agregar al menos un método de pago');
      return;
    }

    setValidandoFactura(true);
    try {
      const errorNumeroFactura = await validarNumeroFacturaDisponible(numeroFactura);
      if (errorNumeroFactura) {
        toast.error(errorNumeroFactura);
        return;
      }
    } catch {
      toast.error('No se pudo validar si la factura ya existe');
      return;
    } finally {
      setValidandoFactura(false);
    }

    const totalMetodos = calcularTotalMetodos();
    const montoTotalNum = parseFloat(montoTotal);
    if (!Number.isFinite(montoTotalNum) || montoTotalNum <= 0) {
      toast.error('Ingresa un monto total válido');
      return;
    }
    const eventoSeleccionado = eventosActivos.find((e) => e.id === eventoId);
    const errorMontoEvento = validarMontoEvento(eventoSeleccionado, montoTotalNum);
    if (errorMontoEvento) {
      toast.error(errorMontoEvento);
      return;
    }

    if (Math.abs(totalMetodos - montoTotalNum) > 0.009) {
      toast.error(`El total de los métodos de pago ($${totalMetodos.toFixed(2)}) debe ser igual al monto total de la factura ($${montoTotalNum.toFixed(2)})`);
      return;
    }
    const eventoNombre = eventoSeleccionado?.nombre || '';
    const parametrosCalculo = resolverParametrosCalculo(eventoSeleccionado, localId);
    const eventoValorMinimo = parametrosCalculo.valorMinimo;
    const localNombre = localesDisponibles.find((l) => l.id === localId)?.nombre || '';
    const resultadoFactura = calcularResultadoMetodos(
      eventoSeleccionado ? {
        ...eventoSeleccionado,
        valor_minimo: parametrosCalculo.valorMinimo,
        valor_maximo: parametrosCalculo.valorMaximo,
      } : undefined,
      metodosPago,
      saldosPorMetodo,
      parametrosCalculo.acumulaSaldo,
    );
    const metodosPagoCalculados = resultadoFactura.metodos;
    const movimientosSaldo: MovimientoSaldoPendiente[] = metodosPagoCalculados.map((metodo) => ({
      metodoPagoId: metodo.id,
      metodoPagoNombre: metodo.nombre,
      cuponAplicado: metodo.cuponNombre ?? null,
      saldoAnterior: metodo.saldoAnterior ?? 0,
      saldoNuevo: metodo.saldoNuevo ?? (metodo.saldoAnterior ?? 0),
      ticketsGenerados: metodo.entregablesCalculados ?? 0,
    }));

    if (resultadoFactura.excedenteDescartado > 0) {
      toast.warning(
        `La factura ${numeroFactura.trim()} supera el máximo ${parametrosCalculo.regla ? 'de la excepción aplicada' : 'de la campaña'}. ` +
        `$${resultadoFactura.excedenteDescartado.toFixed(2)} no se acumulará como saldo.`,
        { duration: 6000 }
      );
    }

    const nuevaFactura: FacturaPendiente = {
      id: Date.now() + Math.floor(Math.random() * 10000),
      eventoNombre,
      localId,
      localNombre,
      eventoId,
      eventoValorMinimo,
      reglaCalculoId: parametrosCalculo.regla?.id ?? null,
      categoriaIdAplicada: parametrosCalculo.categoriaId,
      valorMinimoAplicado: parametrosCalculo.valorMinimo,
      valorMaximoAplicado: parametrosCalculo.valorMaximo,
      reglaCalculoOrigen: parametrosCalculo.regla && !parametrosCalculo.regla.aplica_todos ? 'local' : parametrosCalculo.regla ? 'categoria' : 'general',
      acumulaSaldoAplicado: parametrosCalculo.acumulaSaldo,
      cedula,
      nombre,
      apellido,
      direccion,
      telefono,
      correo,
      genero,
      numeroFactura: numeroFactura.trim(),
      montoTotal: montoTotalNum,
      fechaEmision,
      metodosPago: metodosPagoCalculados,
      totalEntregables: resultadoFactura.tickets,
      cuponAplicado: obtenerCuponAplicado(metodosPagoCalculados),
      saldoAnterior: movimientosSaldo.reduce((total, movimiento) => total + movimiento.saldoAnterior, 0),
      saldoNuevo: movimientosSaldo.reduce((total, movimiento) => total + movimiento.saldoNuevo, 0),
      movimientosSaldo,
    };
    setFacturasPendientes([...facturasPendientes, nuevaFactura]);
    setSaldosCliente((actuales) => {
      const porMetodo = new Map(actuales.map((saldo) => [saldo.metodo_pago_id, saldo]));
      movimientosSaldo.forEach((movimiento) => {
        porMetodo.set(movimiento.metodoPagoId, {
          metodo_pago_id: movimiento.metodoPagoId,
          metodo_pago_nombre: movimiento.metodoPagoNombre,
          saldo: movimiento.saldoNuevo,
          updated_at: new Date().toISOString(),
        });
      });
      return Array.from(porMetodo.values());
    });
    limpiarFactura();
  };

  // Registrar todas las facturas pendientes contra Supabase
  const registrarFacturas = async () => {
    if (facturasPendientes.length === 0) {
      toast.error('No hay facturas pendientes por registrar');
      return;
    }
    if (!user) {
      toast.error('Debes iniciar sesión para registrar facturas');
      return;
    }

    setGuardandoFacturas(true);
    try {
      const claves = facturasPendientes.map((f) => `${f.numeroFactura.trim()}|${f.localId}|${f.eventoId}`);
      const claveDuplicada = claves.find((clave, i) => claves.indexOf(clave) !== i);
      if (claveDuplicada) {
        const numero = claveDuplicada.split('|')[0];
        toast.error(`La factura ${numero} está repetida para el mismo local y campaña`);
        return;
      }

      const validacionesDuplicados = await Promise.all(
        facturasPendientes.map(async (fp) => ({
          factura: fp,
          existe: await existsFacturaByNumero(fp.numeroFactura.trim(), fp.localId, fp.eventoId),
        }))
      );
      const facturaExistente = validacionesDuplicados.find((validacion) => validacion.existe)?.factura;
      if (facturaExistente) {
        toast.error(`La factura ${facturaExistente.numeroFactura} ya fue registrada por este local en esta campaña`);
        return;
      }

      const facturasRegistradas: FacturaPendiente[] = [];
      const clientesPorCedula = new Map<string, Awaited<ReturnType<typeof upsertCliente>>>();

      for (const fp of facturasPendientes) {
        // 1. Upsert cliente
        let cliente = clientesPorCedula.get(fp.cedula);
        if (!cliente) {
          cliente = await upsertCliente({
            cedula: fp.cedula,
            nombre: fp.nombre,
            apellido: fp.apellido,
            direccion: fp.direccion,
            telefono: fp.telefono,
            correo: fp.correo,
            genero: fp.genero as 'masculino' | 'femenino',
          });
          clientesPorCedula.set(fp.cedula, cliente);
        }

        // 2. Crear factura
        const factura = await createFactura(
          {
            evento_id: fp.eventoId,
            cliente_id: cliente.id,
            local_id: fp.localId,
            usuario_id: user.id,
            numero_factura: fp.numeroFactura,
            monto_total: fp.montoTotal,
            fecha_emision: fp.fechaEmision,
            total_entregables: fp.totalEntregables,
            regla_calculo_id: fp.reglaCalculoId,
            categoria_id_aplicada: fp.categoriaIdAplicada || null,
            valor_minimo_aplicado: fp.valorMinimoAplicado,
            valor_maximo_aplicado: fp.valorMaximoAplicado,
            regla_calculo_origen: fp.reglaCalculoOrigen,
            acumula_saldo_aplicado: fp.acumulaSaldoAplicado,
          },
          fp.metodosPago.map((m) => ({
            metodo_pago_id: m.id,
            monto: m.monto,
            cupon_id: m.cuponId ?? null,
            cupon_numero: m.cuponNumero ?? null,
            entregables_calculados: m.entregablesCalculados ?? 0,
          }))
        );

        // 3. Registrar movimiento de saldo (se guarda aquí, independiente de la impresión)
        try {
          await registrarMovimientosSaldoFactura({
            clienteId: cliente.id,
            eventoId: fp.eventoId,
            facturaId: factura.id,
            movimientos: fp.movimientosSaldo,
          });
        } catch (saldoError) {
          console.error('No se pudo registrar el movimiento de saldo', saldoError);
          toast.warning('Factura registrada, pero no se pudo guardar el saldo. Verifica que las tablas de saldo existen en Supabase.');
        }

        facturasRegistradas.push({
          ...fp,
          facturaId: factura.id,
          clienteId: cliente.id,
          fechaRegistro: factura.fecha_registro,
        });
      }

      setFacturasActuales(facturasRegistradas);
      setFacturasPendientes([]);
      sessionStorage.setItem(REGISTRO_PENDIENTE_KEY, JSON.stringify({
        facturaIds: facturasRegistradas
          .map((factura) => factura.facturaId)
          .filter((id): id is string => Boolean(id)),
        usuarioId: user.id,
      } satisfies RegistroPendientePersistido));
      setMostrarDialogoTickets(true);
      setTicketsImpresos(false);
      impresionEnCursoRef.current = false;

      void Promise.all([
        fetchFacturasDelDia()
          .then(setFacturas)
          .catch((error) => {
            console.error('No se pudo recargar facturas del día', error);
          }),
      ]);
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      const esDuplicada = message.includes('duplicate') || message.includes('facturas_numero_factura_key');
      toast.error(esDuplicada ? 'Una de las facturas ya fue registrada previamente' : 'Error al registrar las facturas');
    } finally {
      setGuardandoFacturas(false);
    }
  };

  // Función para ocultar cédula parcialmente (muestra últimos 3 dígitos)
  const ocultarCedula = (ced: string) => {
    if (ced.length <= 3) return ced;
    const visible = ced.slice(-3);
    const oculto = 'X'.repeat(ced.length - 3);
    return oculto + visible;
  };

  const formatearFechaHoraRegistro = (value?: string) => {
    const date = value ? new Date(value) : new Date();
    return date.toLocaleString('es-EC', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  };

  // Función para generar número de ticket único
  const generarNumeroTicket = (factura: FacturaPendiente, indice: number) => {
    return `${factura.numeroFactura}-${String(indice + 1).padStart(4, '0')}`;
  };

  const construirTicketPos = (factura: FacturaPendiente, indice: number, total: number): PosTicket => ({
    ticketNumero: generarNumeroTicket(factura, indice),
    cedula: ocultarCedula(factura.cedula),
    nombre: `${factura.nombre} ${factura.apellido}`.trim(),
    telefono: factura.telefono,
    fechaHora: formatearFechaHoraRegistro(factura.fechaRegistro),
    index: indice + 1,
    total,
  });

  const normalizarTextoTicket = (value: string | number | null | undefined) =>
    String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]/g, '');

  const centrarLineaTicket = (value: string) => {
    const text = normalizarTextoTicket(value).slice(0, TICKET_PAPER_CHARS);
    const padding = Math.max(Math.floor((TICKET_PAPER_CHARS - text.length) / 2), 0);
    return `${' '.repeat(padding)}${text}`;
  };

  const envolverLineaTicket = (value: string, width = TICKET_PAPER_CHARS) => {
    const words = normalizarTextoTicket(value).split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
      if (word.length > width) {
        if (current) {
          lines.push(current);
          current = '';
        }
        for (let i = 0; i < word.length; i += width) {
          lines.push(word.slice(i, i + width));
        }
        continue;
      }

      if (`${current} ${word}`.trim().length > width) {
        if (current) lines.push(current);
        current = word;
      } else {
        current = `${current} ${word}`.trim();
      }
    }

    if (current) lines.push(current);
    return lines.length ? lines : [''];
  };

  const centrarLineasTicket = (value: string) =>
    envolverLineaTicket(value).map((linea) => centrarLineaTicket(linea));

  const construirLineasPreviewTicket = (ticket: PosTicket) => [
    centrarLineaTicket('PASEO SAN FRANCISCO'),
    ...centrarLineasTicket('Ticket #:'),
    ...centrarLineasTicket(ticket.ticketNumero),
    '-'.repeat(TICKET_PAPER_CHARS),
    `Cedula: ${normalizarTextoTicket(ticket.cedula)}`,
    ...envolverLineaTicket(`Nombre: ${ticket.nombre}`),
    `Telefono: ${normalizarTextoTicket(ticket.telefono)}`,
    `Fecha/Hora: ${normalizarTextoTicket(ticket.fechaHora)}`,
    '-'.repeat(TICKET_PAPER_CHARS),
    centrarLineaTicket(`${ticket.index} de ${ticket.total}`),
    '',
    ...envolverLineaTicket(TEXTO_TERMINOS_TICKET),
  ];

  const construirTicketsPos = (): PosTicket[] => {
    return facturasActuales.flatMap((facturaActual) =>
      Array.from({ length: facturaActual.totalEntregables }).map((_, index) =>
        construirTicketPos(facturaActual, index, facturaActual.totalEntregables),
      )
    );
  };

  const registrarConsentimientosImpresos = async (facturasConfirmadas: FacturaPendiente[]) => {
    const facturasPorCliente = new Map<string, string[]>();

    for (const factura of facturasConfirmadas) {
      if (!factura.clienteId || !factura.facturaId) {
        throw new Error('No se pudo identificar el cliente o la factura para enviar el consentimiento');
      }
      const ids = facturasPorCliente.get(factura.clienteId) ?? [];
      ids.push(factura.facturaId);
      facturasPorCliente.set(factura.clienteId, ids);
    }

    const resultados = await Promise.all(
      Array.from(facturasPorCliente.entries()).map(([clienteIdConfirmado, facturaIds]) =>
        enviarConsentimientoCliente(clienteIdConfirmado, facturaIds),
      ),
    );

    if (resultados.some((result) => result.skipped)) {
      toast.info('El cliente ya aceptó la política de protección de datos; se asociaron las nuevas facturas');
    }
  };

  const enviarConsentimientosLuegoDeImprimir = async (facturasConfirmadas: FacturaPendiente[]) => {
    try {
      await registrarConsentimientosImpresos(facturasConfirmadas);
    } catch (error) {
      console.error('No se pudo registrar o enviar el consentimiento', error);
      const detalle = error instanceof Error ? error.message : 'No se pudo identificar el error';
      toast.error(`Los tickets se imprimieron, pero no se pudo procesar el consentimiento. ${detalle}`);
    }
  };

  const cerrarTicketsSinImprimir = async () => {
    if (impresionEnCursoRef.current || cerrandoSinImprimir) return;

    const facturaIds = facturasActuales
      .map((factura) => factura.facturaId)
      .filter((id): id is string => Boolean(id));

    if (facturaIds.length !== facturasActuales.length) {
      toast.error('No se pudo identificar todas las facturas para cerrar el registro');
      return;
    }

    setCerrandoSinImprimir(true);
    try {
      await marcarFacturasComoNoImpresas(facturaIds);
      sessionStorage.removeItem(REGISTRO_PENDIENTE_KEY);
      setTicketsImpresos(false);
      setMostrarDialogoTickets(false);
      setFacturasActuales([]);
      setFacturasPendientes([]);
      limpiarCliente();
      setFacturas(await fetchFacturasDelDia());
      toast.info('Registro guardado como no impreso');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo guardar el registro como no impreso');
    } finally {
      setCerrandoSinImprimir(false);
    }
  };

  // Función para imprimir tickets
  const imprimirTickets = async () => {
    if (ticketsImpresos || impresionEnCursoRef.current) return;

    const facturasEnviadas = [...facturasActuales];
    const facturaIds = facturasEnviadas
      .map((factura) => factura.facturaId)
      .filter((id): id is string => Boolean(id));

    if (facturaIds.length !== facturasEnviadas.length) {
      toast.error('No se pudo identificar todas las facturas para marcar la impresión');
      return;
    }

    impresionEnCursoRef.current = true;
    setMarcandoImpresion(true);
    setMostrarOpcionPdfAdmin(false);
    try {
      const tickets = construirTicketsPos();
      const job = await enviarTicketsACola(tickets);
      sessionStorage.removeItem(REGISTRO_PENDIENTE_KEY);
      setMostrarDialogoTickets(false);
      setFacturasActuales([]);
      setFacturasPendientes([]);
      limpiarCliente();
      toast.success(`Impresión enviada a la cola (${job.totalTickets} tickets)`);

      void esperarTrabajoImpresion(job.jobId).then(
        async () => {
          impresionEnCursoRef.current = false;
          try {
            await marcarFacturasComoImpresas(facturaIds);
            await enviarConsentimientosLuegoDeImprimir(facturasEnviadas);
            setMostrarOpcionPdfAdmin(false);
            toast.success(`Tickets impresos correctamente (${job.totalTickets})`);
          } catch (error) {
            toast.error(`Los tickets se imprimieron, pero no se pudo actualizar su estado. ${error instanceof Error ? error.message : ''}`.trim());
          }
          void fetchFacturasDelDia().then(setFacturas).catch(() => {});
        },
        (error) => {
          impresionEnCursoRef.current = false;
          setTicketsImpresos(false);
          setFacturasActuales(facturasEnviadas);
          sessionStorage.setItem(REGISTRO_PENDIENTE_KEY, JSON.stringify({
            facturaIds,
            usuarioId: user?.id ?? '',
          } satisfies RegistroPendientePersistido));
          setMostrarDialogoTickets(true);
          if (user?.rol === 'Admin') setMostrarOpcionPdfAdmin(true);
          toast.error(error instanceof Error ? error.message : 'No se pudo confirmar la impresión');
        },
      );
    } catch (error) {
      impresionEnCursoRef.current = false;
      if (user?.rol === 'Admin') setMostrarOpcionPdfAdmin(true);
      toast.error(error instanceof Error ? error.message : 'No se pudo enviar los tickets a impresión');
    } finally {
      setMarcandoImpresion(false);
    }
  };

  const escaparHtml = (value: string) => value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');

  const imprimirTicketsEnPdf = () => {
    if (user?.rol !== 'Admin' || !mostrarOpcionPdfAdmin) return;

    const tickets = construirTicketsPos();
    if (tickets.length === 0) {
      toast.error('No hay tickets para generar el PDF');
      return;
    }

    const ventanaPdf = window.open('', '_blank');
    if (!ventanaPdf) {
      toast.error('El navegador bloqueó la ventana de impresión. Habilita las ventanas emergentes e inténtalo nuevamente.');
      return;
    }
    ventanaPdf.opener = null;

    const contenidoTickets = tickets.map((ticket) => {
      const lineas = construirLineasPreviewTicket(ticket).join('\n');
      return `<section class="ticket"><pre>${escaparHtml(lineas)}</pre></section>`;
    }).join('');

    ventanaPdf.document.write(`<!doctype html>
      <html lang="es">
        <head>
          <meta charset="utf-8" />
          <title>Tickets - Paseo San Francisco</title>
          <style>
            @page { size: 80mm auto; margin: 5mm; }
            * { box-sizing: border-box; }
            body { margin: 0; background: #fff; color: #000; }
            .ticket { width: 70mm; margin: 0 auto; padding: 4mm 0; break-after: page; page-break-after: always; }
            .ticket:last-child { break-after: auto; page-break-after: auto; }
            pre { margin: 0; white-space: pre-wrap; overflow-wrap: break-word; font: 10pt/1.35 "Courier New", monospace; }
          </style>
        </head>
        <body>${contenidoTickets}</body>
      </html>`);
    ventanaPdf.document.close();
    ventanaPdf.setTimeout(() => {
      ventanaPdf.focus();
      ventanaPdf.print();
      setMostrarConfirmacionPdf(true);
    }, 150);
  };

  const confirmarPdfGuardado = async () => {
    if (user?.rol !== 'Admin') return;

    const facturaIds = facturasActuales
      .map((factura) => factura.facturaId)
      .filter((id): id is string => Boolean(id));

    if (facturaIds.length !== facturasActuales.length) {
      toast.error('No se pudo identificar todas las facturas para confirmar el PDF');
      return;
    }

    setConfirmandoPdf(true);
    try {
      await marcarFacturasComoImpresas(facturaIds);
      await enviarConsentimientosLuegoDeImprimir(facturasActuales);
      sessionStorage.removeItem(REGISTRO_PENDIENTE_KEY);
      setTicketsImpresos(true);
      setMostrarOpcionPdfAdmin(false);
      setMostrarConfirmacionPdf(false);
      limpiarCliente();
      setFacturas(await fetchFacturasDelDia());
      setFacturasActuales([]);
      setFacturasPendientes([]);
      setMostrarDialogoTickets(false);
      toast.success(`PDF confirmado correctamente (${construirTicketsPos().length} tickets)`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo confirmar el PDF');
    } finally {
      setConfirmandoPdf(false);
    }
  };

  // Solo Admin: los tickets ya se entregaron en papel durante una contingencia,
  // así que se marca la factura como impresa sin enviar nada a la impresora.
  const registrarSinImprimir = async () => {
    if (user?.rol !== 'Admin' || impresionEnCursoRef.current || registrandoSinImprimir) return;

    const facturasRegistradas = [...facturasActuales];
    const facturaIds = facturasRegistradas
      .map((factura) => factura.facturaId)
      .filter((id): id is string => Boolean(id));

    if (facturaIds.length !== facturasRegistradas.length) {
      toast.error('No se pudo identificar todas las facturas para registrarlas sin imprimir');
      return;
    }

    setRegistrandoSinImprimir(true);
    try {
      await marcarFacturasComoImpresas(facturaIds);
      await enviarConsentimientosLuegoDeImprimir(facturasRegistradas);
      sessionStorage.removeItem(REGISTRO_PENDIENTE_KEY);
      setMostrarConfirmacionSinImprimir(false);
      setMostrarOpcionPdfAdmin(false);
      setMostrarDialogoTickets(false);
      setFacturasActuales([]);
      setFacturasPendientes([]);
      limpiarCliente();
      setFacturas(await fetchFacturasDelDia());
      toast.success('Registro guardado sin imprimir (tickets ya entregados en contingencia)');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo registrar sin imprimir');
    } finally {
      setRegistrandoSinImprimir(false);
    }
  };

  const reversarRegistroActual = async () => {
    if (!user) {
      toast.error('Debes iniciar sesión para reversar el registro');
      return;
    }
    if (ticketsImpresos) {
      toast.error('No se puede reversar porque los tickets ya fueron impresos');
      return;
    }

    const facturaIds = facturasActuales
      .map((factura) => factura.facturaId)
      .filter((id): id is string => Boolean(id));

    if (facturaIds.length !== facturasActuales.length) {
      toast.error('No se pudo identificar todas las facturas para reversar');
      return;
    }

    setReversandoRegistro(true);
    try {
      const result = await reversarFacturasRegistro({
        facturaIds,
        usuarioId: user.id,
        motivo: motivoReverso,
      });
      const actualizadas = await fetchFacturasDelDia();
      setFacturas(actualizadas);
      setFacturasActuales([]);
      setMostrarDialogoTickets(false);
      setMostrarConfirmacionReverso(false);
      setMotivoReverso('');
      setTicketsImpresos(false);
      sessionStorage.removeItem(REGISTRO_PENDIENTE_KEY);
      toast.success(`Registro reversado correctamente (${result.facturas_reversadas} factura${result.facturas_reversadas === 1 ? '' : 's'})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'No se pudo reversar el registro';
      toast.error(message);
    } finally {
      setReversandoRegistro(false);
    }
  };

  const abrirHistorialSaldo = async () => {
    if (!clienteId || !eventoId) return;
    setMostrarHistorialSaldo(true);
    setCargandoHistorial(true);
    try {
      const historial = await fetchHistorialSaldoEvento(clienteId, eventoId);
      setHistorialSaldoData(historial);
    } catch {
      toast.error('No se pudo cargar el historial de saldo');
    } finally {
      setCargandoHistorial(false);
    }
  };

  const consultarSaldoCliente = async () => {
    const cedulaLimpia = cedulaConsulta.trim();
    if (!cedulaLimpia) return;
    setConsultandoSaldo(true);
    setResultadoSaldo(null);
    try {
      const cliente = await fetchClienteByCedula(cedulaLimpia);
      if (!cliente) {
        toast.error('No se encontró un cliente con esa cédula');
        return;
      }
      const { saldos, historial } = await fetchSaldoPorCliente(cliente.id);
      setResultadoSaldo({ cliente, saldos, historial });
    } catch {
      toast.error('No se pudo consultar el saldo');
    } finally {
      setConsultandoSaldo(false);
    }
  };

  // Facturas del día vienen de Supabase (ya filtradas por fecha)
  const facturasDelDia = facturas;

  return (
    <div className="p-8">
      {procesando && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-white/60 backdrop-blur-[2px]">
          <div className="absolute left-0 right-0 top-0 h-1 overflow-hidden bg-slate-200">
            <div className="h-full w-1/3 animate-[pulse_1.1s_ease-in-out_infinite] bg-blue-600" />
          </div>
          <div
            className="flex min-w-64 items-center gap-3 rounded-lg border border-slate-200 bg-white px-5 py-4 shadow-lg"
            role="status"
            aria-live="polite"
          >
            <LoaderCircle className="h-6 w-6 animate-spin text-blue-600" />
            <span className="text-sm font-medium text-slate-800">{mensajeProceso}</span>
            {consultandoWebservice && (
              <Button type="button" size="sm" variant="outline" onClick={ingresarCedulaManualmente}>
                Ingresar manualmente
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="mb-6">
        <h1 className="text-3xl mb-2">Registro de Facturas</h1>
        <p className="text-gray-600">Registra facturas de eventos y campañas</p>
      </div>

      <Tabs defaultValue="registro" className="w-full">
        <TabsList className="grid w-full max-w-xl grid-cols-3">
          <TabsTrigger value="registro">Registro</TabsTrigger>
          <TabsTrigger value="facturas">Facturas del Día ({facturasDelDia.length})</TabsTrigger>
          <TabsTrigger value="saldo">Consulta de Saldo</TabsTrigger>
        </TabsList>

        <TabsContent value="registro" className="mt-6">
          <Card>
            <CardHeader>
              <CardTitle>Registrar Nueva Factura</CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">

              <div>
                <Label htmlFor="evento">Evento/Campaña *</Label>
                <Select value={eventoId} onValueChange={setEventoId}>
                  <SelectTrigger id="evento">
                    <SelectValue placeholder="Selecciona un evento" />
                  </SelectTrigger>
                  <SelectContent>
                    {eventosActivos.map((evento) => (
                      <SelectItem key={evento.id} value={evento.id}>
                        {evento.nombre}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="cedula">Cédula *</Label>
                  <Input
                    id="cedula"
                    value={cedula}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => cambiarCedula(e.target.value)}
                    onBlur={consultarDatosCedula}
                    placeholder="Número de cédula"
                    disabled={consultandoCedula}
                  />
                </div>

                <div>
                  <Label htmlFor="genero">Género *</Label>
                  <Select value={genero} onValueChange={setGenero}>
                    <SelectTrigger id="genero">
                      <SelectValue placeholder="Selecciona género" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="masculino">Masculino</SelectItem>
                      <SelectItem value="femenino">Femenino</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="nombre">Nombre *</Label>
                  <Input
                    id="nombre"
                    value={nombre}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNombre(e.target.value)}
                    placeholder="Nombre completo"
                  />
                </div>

                <div>
                  <Label htmlFor="apellido">Apellido *</Label>
                  <Input
                    id="apellido"
                    value={apellido}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setApellido(e.target.value)}
                    placeholder="Apellidos"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="direccion">Dirección *</Label>
                <Input
                  id="direccion"
                  value={direccion}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDireccion(e.target.value)}
                  placeholder="Dirección completa"
                />
              </div>

              <div>
                <Label htmlFor="telefono">Teléfono *</Label>
                <Input
                  id="telefono"
                  value={telefono}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTelefono(e.target.value)}
                  placeholder="0999999999"
                />
              </div>

              <div>
                <Label htmlFor="correo">Correo Electrónico *</Label>
                <Input
                  id="correo"
                  type="email"
                  value={correo}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCorreo(e.target.value)}
                  placeholder="correo@ejemplo.com"
                />
              </div>

              <div className="border-t pt-6">
                <h3 className="text-lg font-semibold mb-4">Información de la Factura</h3>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">
                  <div>
                    <Label htmlFor="localComercial">Local Comercial *</Label>
                    <Select
                      value={localId}
                      onValueChange={setLocalId}
                      disabled={!eventoId || localesFiltradosPorEvento.length === 0}
                    >
                      <SelectTrigger id="localComercial">
                        <SelectValue
                          placeholder={
                            !eventoId
                              ? 'Selecciona una campaña primero'
                              : localesFiltradosPorEvento.length === 0
                                ? 'Sin locales participantes'
                                : 'Selecciona un local'
                          }
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {localesFiltradosPorEvento.map((local) => (
                          <SelectItem key={local.id} value={local.id}>
                            {local.nombre}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {eventoId && localesFiltradosPorEvento.length === 0 && (
                      <p className="mt-2 text-xs text-amber-700">
                        La campaña seleccionada no tiene categorías participantes con locales activos.
                      </p>
                    )}
                  </div>
                  <div>
                    <Label htmlFor="numeroFactura">Número de Factura *</Label>
                    <Input
                      id="numeroFactura"
                      value={numeroFactura}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => setNumeroFactura(formatearNumeroFactura(e.target.value))}
                      placeholder={FACTURA_FORMAT_LABEL}
                      inputMode="numeric"
                      maxLength={FACTURA_MAX_LENGTH}
                    />
                  </div>

                  <div>
                    <Label htmlFor="montoTotal">Monto Total *</Label>
                    <Input
                      id="montoTotal"
                      type="number"
                      step="0.01"
                      value={montoTotal}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMontoTotal(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>

                  <div>
                    <Label htmlFor="fechaEmision">Fecha de Emisión *</Label>
                    <Input
                      id="fechaEmision"
                      type="date"
                      value={fechaEmision}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFechaEmision(e.target.value)}
                    />
                  </div>
                </div>

                {localId && parametrosCalculoActual.regla && (
                  <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <p className="font-semibold">Parámetros especiales aplicados automáticamente</p>
                    <p className="mt-1 text-xs text-amber-800">
                      Valor mínimo: ${parametrosCalculoActual.valorMinimo.toFixed(2)} · Valor máximo: ${parametrosCalculoActual.valorMaximo.toFixed(2)} · Prioridad: {!parametrosCalculoActual.regla.aplica_todos ? 'local' : 'categoría'}
                    </p>
                    {!parametrosCalculoActual.acumulaSaldo && <p className="mt-1 text-xs font-semibold text-amber-900">Esta factura no utiliza ni genera saldo acumulado.</p>}
                  </div>
                )}
              </div>

              <div className="border-t pt-6">
                <h3 className="text-lg font-semibold mb-4">Métodos de Pago</h3>

                {clienteId && eventoId && (
                  <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50/70 p-4">
                    <div className="mb-3 flex items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-amber-700">Saldos por forma de pago</p>
                        <p className="text-xs text-amber-800">Cada saldo se utiliza únicamente con el mismo método.</p>
                      </div>
                      <Button variant="outline" size="sm" className="shrink-0 border-amber-300 text-amber-700 hover:bg-amber-100" onClick={abrirHistorialSaldo}>
                        Ver historial
                      </Button>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {resumenSaldosEvento.map((saldo) => (
                        <div key={saldo.metodoPagoId} className="rounded-md border border-amber-200 bg-white px-3 py-2">
                          <p className="truncate text-xs font-medium text-amber-700">{saldo.metodoPagoNombre}</p>
                          <p className="text-xl font-bold tabular-nums text-amber-900">${Number(saldo.saldo).toFixed(2)}</p>
                        </div>
                      ))}
                      {saldoHistoricoSinClasificar > 0 && (
                        <div className="rounded-md border border-dashed border-amber-300 bg-white/70 px-3 py-2">
                          <p className="truncate text-xs font-medium text-amber-700">Saldo histórico sin clasificar</p>
                          <p className="text-xl font-bold tabular-nums text-amber-900">${saldoHistoricoSinClasificar.toFixed(2)}</p>
                        </div>
                      )}
                    </div>
                    {saldoHistoricoSinClasificar > 0 && (
                      <p className="mt-3 text-xs font-medium text-amber-800">El saldo histórico sin clasificar se conserva, pero no se aplica automáticamente a ningún método.</p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">
                  <div>
                    <Label htmlFor="metodoPago">Método de Pago</Label>
                    <Select value={metodoSeleccionado} onValueChange={setMetodoSeleccionado}>
                      <SelectTrigger id="metodoPago">
                        <SelectValue placeholder="Selecciona método" />
                      </SelectTrigger>
                      <SelectContent>
                        {metodosPagoDisponibles.filter((metodo) => metodoPagoIdsConfigurados.has(metodo.id)).map((metodo) => (
                          <SelectItem key={metodo.id} value={metodo.id}>
                            {metodo.nombre}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div>
                    <Label htmlFor="montoMetodo">Monto</Label>
                    <Input
                      id="montoMetodo"
                      type="number"
                      step="0.01"
                      value={montoMetodo}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => setMontoMetodo(e.target.value)}
                      placeholder="0.00"
                    />
                  </div>

                  <div>
                    <Label>Cupón automático</Label>
                    <div className="flex min-h-10 items-center rounded-md border border-input bg-muted/60 px-3 text-sm" aria-live="polite">
                      {cuponAutomatico
                        ? <span className="font-medium text-foreground">{cuponAutomatico.nombre} (x{cuponAutomatico.numero})</span>
                        : <span className="text-muted-foreground">{eventoId ? 'Selecciona un método' : 'Selecciona un evento primero'}</span>}
                    </div>
                  </div>

                  <div className="flex items-end">
                    <Button
                      onClick={agregarMetodoPago}
                      type="button"
                      className="w-full bg-black text-white hover:bg-gray-900"
                    >
                      <PlusCircle className="w-5 h-5 mr-2" />
                      Método
                    </Button>
                  </div>

                  {metodoSeleccionado && (
                    <div className="md:col-span-4 -mt-1 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" aria-live="polite">
                      Saldo disponible en <strong>{metodosPagoDisponibles.find((metodo) => metodo.id === metodoSeleccionado)?.nombre}</strong>:
                      <strong className="ml-1 tabular-nums">${(saldosPorMetodo[metodoSeleccionado] ?? 0).toFixed(2)}</strong>
                    </div>
                  )}
                </div>

                {metodosPago.length > 0 && (
                  <div className="bg-gray-50 border rounded-lg p-4">
                    <div className="space-y-2">
                      {metodosPago.map((metodo, index) => (
                        <div
                          key={index}
                          className="flex items-center justify-between bg-white p-3 rounded border"
                        >
                          <div className="flex items-center gap-4 flex-wrap">
                            <span className="font-medium">{metodo.nombre}</span>
                            <span className="text-gray-600">${metodo.monto.toFixed(2)}</span>
                            {(metodo.saldoAnterior ?? 0) > 0 && (
                              <span className="text-xs text-amber-700 bg-amber-100 border border-amber-200 px-1.5 py-0.5 rounded">
                                + ${(metodo.saldoAnterior ?? 0).toFixed(2)} saldo de {metodo.nombre}
                              </span>
                            )}
                            {metodo.cuponNombre && (
                              <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-200">
                                {metodo.cuponNombre} (x{metodo.cuponNumero})
                              </Badge>
                            )}
                            <Badge variant="default" className="bg-green-600">
                              {metodo.entregablesCalculados} {metodo.entregablesCalculados === 1 ? 'ticket' : 'tickets'}
                            </Badge>
                            <span className="text-xs font-medium text-amber-700">Nuevo saldo: ${(metodo.saldoNuevo ?? 0).toFixed(2)}</span>
                          </div>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => eliminarMetodoPago(index)}
                          >
                            <X className="w-4 h-4" />
                          </Button>
                        </div>
                      ))}
                    </div>
                    <div className="mt-4 pt-4 border-t space-y-2">
                      <div className="flex justify-between items-center">
                        <span className="font-semibold">Total Métodos de Pago:</span>
                        <span className={`text-lg font-bold ${totalMetodosCoincideConFactura() ? 'text-green-600' : 'text-red-600'}`}>
                          ${calcularTotalMetodos().toFixed(2)}
                        </span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="font-semibold">Total de tickets generados:</span>
                        <span className="text-lg font-bold text-green-600">
                          {metodosPago.reduce((sum, m) => sum + (m.entregablesCalculados || 0), 0)}
                        </span>
                      </div>
                      {(() => {
                        const saldosAGenerar = calcularSaldosAGenerar();
                        return (
                          <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3">
                            <div className="mb-2 flex items-center justify-between gap-3">
                              <span className="font-semibold text-amber-800">Saldo a acumular</span>
                              {!parametrosCalculoActual.acumulaSaldo && (
                                <span className="text-xs font-semibold text-amber-700">La regla aplicada no acumula saldo</span>
                              )}
                            </div>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              {saldosAGenerar.map((saldo) => (
                                <div key={saldo.metodoPagoId} className="flex items-center justify-between rounded border border-amber-200 bg-white px-3 py-2">
                                  <span className="text-sm font-medium text-amber-900">{saldo.metodoPagoNombre}</span>
                                  <span className="text-lg font-bold tabular-nums text-amber-700">${Number(saldo.saldo).toFixed(2)}</span>
                                </div>
                              ))}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="mt-4 flex flex-col gap-3 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
                      {totalMetodosCoincideConFactura() ? (
                        <div className="flex items-center gap-2 text-green-600">
                          <CheckCircle2 className="w-5 h-5" />
                          <span>El total coincide con el monto de la factura</span>
                        </div>
                      ) : (
                        <div className="text-sm text-gray-500">
                          Agrega métodos de pago hasta completar el monto de la factura.
                        </div>
                      )}
                      <Button
                        onClick={agregarFacturaPendiente}
                        disabled={procesando || !totalMetodosCoincideConFactura()}
                        className="bg-black text-white hover:bg-gray-900 sm:min-w-36"
                      >
                        <PlusCircle className="w-5 h-5 mr-2" />
                        {validandoFactura ? 'Validando...' : 'Agregar'}
                      </Button>
                      </div>
                  </div>
                )}
              </div>

              {/* Tabla de facturas pendientes por registrar */}
              {facturasPendientes.length > 0 && (
                <div className="border-t pt-6">
                  <h3 className="text-lg font-semibold mb-4">Facturas pendientes por registrar</h3>
                  <div className="overflow-x-auto mb-4">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Evento</TableHead>
                          <TableHead>Cédula</TableHead>
                          <TableHead>Cliente</TableHead>
                          <TableHead>No. Factura</TableHead>
                          <TableHead>Monto Total</TableHead>
                          <TableHead>Total de tickets</TableHead>
                          <TableHead>Fecha Emisión</TableHead>
                          <TableHead>Métodos de Pago</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {facturasPendientes.map((factura) => (
                          <TableRow key={factura.id}>
                            <TableCell>{factura.eventoNombre}</TableCell>
                            <TableCell>{factura.cedula}</TableCell>
                            <TableCell>{factura.nombre} {factura.apellido}</TableCell>
                            <TableCell className="max-w-36 whitespace-normal break-all font-medium">{factura.numeroFactura}</TableCell>
                            <TableCell className="font-semibold tabular-nums">${factura.montoTotal.toFixed(2)}</TableCell>
                            <TableCell>{factura.totalEntregables}</TableCell>
                            <TableCell>{factura.fechaEmision}</TableCell>
                            <TableCell>
                              <div className="space-y-1">
                                {factura.metodosPago.map((metodo, idx) => (
                                  <div key={idx} className="text-xs">
                                    <span className="font-medium">{metodo.nombre}:</span> ${metodo.monto.toFixed(2)}
                                    {metodo.cuponNombre && (
                                      <span className="ml-2 text-xs bg-blue-50 text-blue-700 px-2 py-0.5 rounded">
                                        {metodo.cuponNombre} (x{metodo.cuponNumero})
                                      </span>
                                    )}
                                    <span className="ml-2 text-xs bg-green-50 text-green-700 px-2 py-0.5 rounded">
                                      {metodo.entregablesCalculados} tickets
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-4 pt-4 border-t">
                <Button onClick={registrarFacturas} variant="default" disabled={facturasPendientes.length === 0 || procesando}>
                  {guardandoFacturas ? (
                    <LoaderCircle className="w-5 h-5 mr-2 animate-spin" />
                  ) : (
                    <FileStack className="w-5 h-5 mr-2" />
                  )}
                  {guardandoFacturas ? 'Registrando...' : 'Registrar facturas'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="facturas" className="mt-6">
          <Card>
            <CardHeader>
              <CardTitle>Facturas Registradas Hoy</CardTitle>
              <CardDescription>
                Lista de todas las facturas registradas en el día actual
              </CardDescription>
            </CardHeader>
            <CardContent>
              {facturasDelDia.length === 0 ? (
                <div className="text-center py-12 text-gray-500">
                  <p>No hay facturas registradas hoy</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Evento</TableHead>
                        <TableHead>Cédula</TableHead>
                        <TableHead>Cliente</TableHead>
                        <TableHead>Género</TableHead>
                        <TableHead>No. Factura</TableHead>
                        <TableHead>Monto Total</TableHead>
                        <TableHead>Total de tickets</TableHead>
                        <TableHead>Fecha Emisión</TableHead>
                        <TableHead>Métodos de Pago</TableHead>
                        <TableHead>Hora Registro</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {facturasDelDia.map((factura) => (
                        <TableRow key={factura.id}>
                          <TableCell className="font-medium">{factura.eventos_campanas?.nombre}</TableCell>
                          <TableCell>{factura.clientes?.cedula}</TableCell>
                          <TableCell>
                            {factura.clientes?.nombre} {factura.clientes?.apellido}
                          </TableCell>
                          <TableCell>
                            <Badge variant={factura.clientes?.genero === 'masculino' ? 'default' : 'secondary'}>
                              {factura.clientes?.genero}
                            </Badge>
                          </TableCell>
                          <TableCell className="max-w-36 whitespace-normal break-all font-medium">{factura.numero_factura}</TableCell>
                          <TableCell className="font-semibold tabular-nums">
                            ${factura.monto_total.toFixed(2)}
                          </TableCell>
                          <TableCell>
                            <Badge variant="default" className="bg-green-600">
                              {factura.total_entregables}
                            </Badge>
                          </TableCell>
                          <TableCell>{factura.fecha_emision}</TableCell>
                          <TableCell>
                            <div className="space-y-1">
                              {factura.factura_metodos_pago.map((metodo, idx) => (
                                <div key={idx} className="text-sm">
                                  <span className="font-medium">{metodo.metodos_pago?.nombre}:</span> ${metodo.monto.toFixed(2)}
                                  {metodo.cupones?.nombre && (
                                    <span className="ml-2 text-xs bg-blue-50 text-blue-700 px-2 py-0.5 rounded">
                                      {metodo.cupones.nombre} (x{metodo.cupon_numero})
                                    </span>
                                  )}
                                  <span className="ml-2 text-xs bg-green-50 text-green-700 px-2 py-0.5 rounded">
                                    {metodo.entregables_calculados} tickets
                                  </span>
                                </div>
                              ))}
                            </div>
                          </TableCell>
                          <TableCell className="text-sm text-gray-600">
                            {new Date(factura.fecha_registro).toLocaleString()}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="saldo" className="mt-6">
          <Card>
            <CardHeader>
              <CardTitle>Consulta de Saldo por Cliente</CardTitle>
              <CardDescription>Ingresa la cédula para ver el saldo acumulado e historial de movimientos por campaña</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex gap-2 max-w-sm mb-6">
                <Input
                  placeholder="Número de cédula"
                  value={cedulaConsulta}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCedulaConsulta(e.target.value)}
                  onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && consultarSaldoCliente()}
                />
                <Button onClick={consultarSaldoCliente} disabled={consultandoSaldo}>
                  {consultandoSaldo ? <LoaderCircle className="h-4 w-4 animate-spin" /> : 'Consultar'}
                </Button>
              </div>

              {resultadoSaldo && (
                <div className="space-y-6">
                  <div className="rounded-lg border p-4 bg-gray-50">
                    <p className="font-semibold text-lg">{resultadoSaldo.cliente?.nombre} {resultadoSaldo.cliente?.apellido}</p>
                    <p className="text-sm text-gray-500">Cédula: {resultadoSaldo.cliente?.cedula}</p>
                  </div>

                  <div>
                    <h3 className="font-semibold mb-3">Saldo actual por campaña y forma de pago</h3>
                    {resultadoSaldo.saldos.length === 0 ? (
                      <p className="text-sm text-gray-500">Sin saldo registrado en ninguna campaña</p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {resultadoSaldo.saldos.map((s) => (
                          <div key={`${s.evento_id}-${s.metodo_pago_id ?? 'legacy'}`} className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex justify-between items-center gap-4">
                            <div>
                              <p className="font-medium text-amber-900">{s.evento_nombre}</p>
                              <p className="text-sm font-semibold text-amber-800">{s.metodo_pago_nombre}</p>
                              <p className="text-xs text-amber-700">Actualizado: {new Date(s.updated_at).toLocaleString('es-EC')}</p>
                            </div>
                            <p className="text-2xl font-bold text-amber-800 tabular-nums">${Number(s.saldo).toFixed(2)}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="font-semibold mb-3">Historial de movimientos</h3>
                    {resultadoSaldo.historial.length === 0 ? (
                      <p className="text-sm text-gray-500">Sin historial</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <Table className="w-full" style={{ minWidth: '1180px' }}>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Fecha</TableHead>
                              <TableHead>Campaña</TableHead>
                              <TableHead>No. Factura</TableHead>
                              <TableHead>Método de pago</TableHead>
                              <TableHead>Cupón</TableHead>
                              <TableHead className="text-right">Monto Factura</TableHead>
                              <TableHead className="text-right">Saldo Anterior</TableHead>
                              <TableHead className="text-right">Saldo Nuevo</TableHead>
                              <TableHead className="text-right">Variación</TableHead>
                              <TableHead className="text-right">Tickets</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {resultadoSaldo.historial.map((h) => {
                              const variacion = h.saldo_nuevo - h.saldo_anterior;
                              return (
                                <TableRow key={h.id}>
                                  <TableCell className="text-sm">{new Date(h.created_at).toLocaleString('es-EC')}</TableCell>
                                  <TableCell className="text-sm">{h.evento_nombre}</TableCell>
                                  <TableCell className="text-sm font-mono">{h.numero_factura}</TableCell>
                                  <TableCell className="text-sm font-medium">{h.metodo_pago_nombre}</TableCell>
                                  <TableCell className="text-sm">{h.cupon_aplicado ?? '—'}</TableCell>
                                  <TableCell className="text-right tabular-nums">${Number(h.monto_factura).toFixed(2)}</TableCell>
                                  <TableCell className="text-right tabular-nums">${Number(h.saldo_anterior).toFixed(2)}</TableCell>
                                  <TableCell className="text-right tabular-nums font-semibold">${Number(h.saldo_nuevo).toFixed(2)}</TableCell>
                                  <TableCell className={`text-right tabular-nums font-medium ${variacion >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                                    {variacion >= 0 ? '+' : ''}{variacion.toFixed(2)}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">{h.tickets_generados}</TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Diálogo de Historial de Saldo */}
      <Dialog open={mostrarHistorialSaldo} onOpenChange={setMostrarHistorialSaldo}>
        <DialogContent className="w-[96vw] !max-w-[1200px] sm:!max-w-[1200px] max-h-[85vh] flex flex-col p-0 gap-0">
          <div className="px-6 pt-6 pb-4 border-b shrink-0">
            <h2 className="text-lg font-semibold leading-tight">Historial de Saldo — {nombre} {apellido}</h2>
            <p className="text-sm text-muted-foreground mt-1">
              {eventosActivos.find((e) => e.id === eventoId)?.nombre ?? ''} · Saldo total clasificado:
              <span className="font-bold text-amber-700 ml-1">${Object.values(saldosPorMetodo).reduce((total, saldo) => total + saldo, 0).toFixed(2)}</span>
            </p>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto p-6 pt-4">
            {cargandoHistorial ? (
              <div className="flex items-center justify-center py-12 gap-3 text-gray-500">
                <LoaderCircle className="h-5 w-5 animate-spin" />
                <span>Cargando historial...</span>
              </div>
            ) : historialSaldoData.length === 0 ? (
              <div className="text-center py-12 text-gray-500 text-sm">
                No hay transacciones previas con saldo para esta campaña.
              </div>
            ) : (
              <Table className="w-full" style={{ minWidth: '1240px' }}>
                <TableHeader>
                  <TableRow>
                    <TableHead className="whitespace-nowrap">Fecha</TableHead>
                    <TableHead className="whitespace-nowrap">No. Factura</TableHead>
                    <TableHead className="whitespace-nowrap">Local</TableHead>
                    <TableHead className="whitespace-nowrap">Método de pago</TableHead>
                    <TableHead className="whitespace-nowrap">Cupón</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Monto</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Saldo Anterior</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Saldo Nuevo</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Variación</TableHead>
                    <TableHead className="text-right whitespace-nowrap">Tickets</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {historialSaldoData.map((h) => {
                    const variacion = h.saldo_nuevo - h.saldo_anterior;
                    return (
                      <TableRow key={h.id}>
                        <TableCell className="text-sm whitespace-nowrap">{new Date(h.created_at).toLocaleString('es-EC')}</TableCell>
                        <TableCell className="font-mono text-sm whitespace-nowrap">{h.numero_factura}</TableCell>
                        <TableCell className="text-sm whitespace-nowrap">{h.local_nombre}</TableCell>
                        <TableCell className="text-sm font-medium whitespace-nowrap">{h.metodo_pago_nombre}</TableCell>
                        <TableCell className="text-sm whitespace-nowrap">{h.cupon_aplicado ?? '—'}</TableCell>
                        <TableCell className="text-right tabular-nums whitespace-nowrap">${Number(h.monto_factura).toFixed(2)}</TableCell>
                        <TableCell className="text-right tabular-nums whitespace-nowrap">${Number(h.saldo_anterior).toFixed(2)}</TableCell>
                        <TableCell className="text-right tabular-nums font-semibold whitespace-nowrap">${Number(h.saldo_nuevo).toFixed(2)}</TableCell>
                        <TableCell className={`text-right tabular-nums font-medium whitespace-nowrap ${variacion >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                          {variacion >= 0 ? '+' : ''}{variacion.toFixed(2)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums whitespace-nowrap">{h.tickets_generados}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Diálogo de Tickets */}
      <Dialog open={mostrarDialogoTickets} onOpenChange={(open) => open && setMostrarDialogoTickets(true)}>
        <DialogContent
          showCloseButton={false}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
          className="flex max-h-[92vh] w-[calc(100vw-2rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0"
        >
          <DialogHeader className="shrink-0 border-b px-6 pb-4 pt-6">
            <DialogTitle className="text-2xl">
              Tickets Generados - Total: {facturasActuales.reduce((acc, f) => acc + f.totalEntregables, 0)}
            </DialogTitle>
            <DialogDescription>
              Visualiza e imprime los tickets para entregar al cliente
            </DialogDescription>
          </DialogHeader>

          {facturasActuales.length > 0 && (
            <>
              <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
                <div className="space-y-10">
                  {facturasActuales.map((facturaActual) => (
                    <div key={facturaActual.id}>
                      <div className="bg-gray-50 border rounded-lg p-4 mb-4">
                        <h3 className="font-semibold mb-3">Resumen de Factura</h3>
                        <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_max-content]">
                          <div className="min-w-0">
                            <span className="text-gray-600">Evento:</span>
                            <p className="font-medium break-words">{facturaActual.eventoNombre}</p>
                          </div>
                          <div className="min-w-0">
                            <span className="text-gray-600">Cliente:</span>
                            <p className="font-medium break-words">{facturaActual.nombre} {facturaActual.apellido}</p>
                          </div>
                          <div className="min-w-0">
                            <span className="text-gray-600">No. Factura:</span>
                            <p className="font-medium break-all">{facturaActual.numeroFactura}</p>
                          </div>
                          <div className="min-w-0 lg:text-right">
                            <span className="text-gray-600">Monto Total:</span>
                            <p className="font-medium tabular-nums">${facturaActual.montoTotal.toFixed(2)}</p>
                          </div>
                        </div>
                      </div>

                      {facturaActual.acumulaSaldoAplicado && facturaActual.movimientosSaldo.length > 0 && (
                        <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-4 text-sm">
                          <h4 className="font-semibold text-amber-800 mb-3">Saldo por forma de pago</h4>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {facturaActual.movimientosSaldo.map((movimiento) => (
                              <div key={movimiento.metodoPagoId} className="rounded-md border border-amber-200 bg-white/70 p-3">
                                <p className="font-semibold text-amber-900">{movimiento.metodoPagoNombre}</p>
                                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-amber-800">
                                  <span>Anterior: <strong>${movimiento.saldoAnterior.toFixed(2)}</strong></span>
                                  <span>Tickets: <strong>{movimiento.ticketsGenerados}</strong></span>
                                  <span>Nuevo: <strong>${movimiento.saldoNuevo.toFixed(2)}</strong></span>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {!facturaActual.acumulaSaldoAplicado && (
                        <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
                          Esta factura no utiliza ni genera saldo acumulado. El saldo anterior del cliente se conserva intacto.
                        </div>
                      )}

                      <div>
                        <h3 className="font-semibold mb-4">Tickets de Entrega</h3>
                        {facturaActual.totalEntregables === 0 ? (
                          <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-blue-800">
                            Esta factura no generó tickets — el monto se acumuló como saldo para la próxima visita.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {Array.from({ length: facturaActual.totalEntregables }).map((_, index) => {
                              const ticket = construirTicketPos(facturaActual, index, facturaActual.totalEntregables);
                              const previewLines = construirLineasPreviewTicket(ticket);
                              return (
                                <div
                                  key={index}
                                  className="overflow-hidden rounded-md border border-slate-300 bg-slate-100 p-3 shadow-sm transition-shadow hover:shadow-md print:break-inside-avoid"
                                >
                                  <div className="mx-auto w-full max-w-[310px] bg-white px-4 py-5 text-slate-950 shadow-inner">
                                    <pre className="m-0 overflow-hidden whitespace-pre-wrap break-words font-mono text-[11px] leading-5 tracking-normal">{previewLines.join('\n')}</pre>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="grid shrink-0 grid-cols-3 gap-2 border-t bg-white px-4 py-4 sm:gap-3 sm:px-6">
                <Button
                  type="button"
                  variant="outline"
                  onClick={cerrarTicketsSinImprimir}
                  size="default"
                  className="min-w-0 whitespace-nowrap px-2 text-xs sm:px-4 sm:text-sm"
                  disabled={ticketsImpresos || marcandoImpresion || cerrandoSinImprimir || reversandoRegistro || registrandoSinImprimir}
                >
                  {cerrandoSinImprimir ? (
                    <LoaderCircle className="mr-1.5 hidden h-4 w-4 animate-spin min-[520px]:block" />
                  ) : (
                    <X className="mr-1.5 hidden h-4 w-4 min-[520px]:block" />
                  )}
                  {cerrandoSinImprimir ? 'Guardando...' : 'Cerrar sin imprimir'}
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setMostrarConfirmacionReverso(true)}
                  size="default"
                  className="min-w-0 whitespace-nowrap border-red-200 px-2 text-xs text-red-700 hover:bg-red-50 hover:text-red-800 sm:px-4 sm:text-sm"
                  disabled={ticketsImpresos || marcandoImpresion || cerrandoSinImprimir || reversandoRegistro || registrandoSinImprimir}
                >
                  {reversandoRegistro ? (
                    <LoaderCircle className="mr-1.5 hidden h-4 w-4 animate-spin min-[520px]:block" />
                  ) : (
                    <RotateCcw className="mr-1.5 hidden h-4 w-4 min-[520px]:block" />
                  )}
                  Reversar registro
                </Button>
                <Button
                  onClick={imprimirTickets}
                  size="default"
                  className="min-w-0 whitespace-nowrap bg-blue-600 px-2 text-xs hover:bg-blue-700 sm:px-4 sm:text-sm"
                  disabled={
                    ticketsImpresos ||
                    marcandoImpresion ||
                    cerrandoSinImprimir ||
                    reversandoRegistro ||
                    registrandoSinImprimir ||
                    facturasActuales.every((f) => f.totalEntregables === 0)
                  }
                >
                  {marcandoImpresion ? (
                    <LoaderCircle className="mr-1.5 hidden h-4 w-4 animate-spin min-[520px]:block" />
                  ) : (
                    <Printer className="mr-1.5 hidden h-4 w-4 min-[520px]:block" />
                  )}
                  {ticketsImpresos ? 'Tickets impresos' : marcandoImpresion ? 'Enviando...' : 'Imprimir tickets'}
                </Button>
                {user?.rol === 'Admin' && mostrarOpcionPdfAdmin && !ticketsImpresos && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={imprimirTicketsEnPdf}
                    size="default"
                    className="col-span-3 w-full border-blue-300 text-blue-700 hover:bg-blue-50 hover:text-blue-800"
                    disabled={marcandoImpresion || cerrandoSinImprimir || reversandoRegistro || registrandoSinImprimir || facturasActuales.every((f) => f.totalEntregables === 0)}
                  >
                    <FileDown className="w-5 h-5 mr-2" />
                    Imprimir/Guardar PDF
                  </Button>
                )}
                {user?.rol === 'Admin' && !ticketsImpresos && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setMostrarConfirmacionSinImprimir(true)}
                    size="default"
                    className="col-span-3 w-full whitespace-normal border-amber-300 text-xs text-amber-800 hover:bg-amber-50 hover:text-amber-900 sm:text-sm"
                    disabled={marcandoImpresion || cerrandoSinImprimir || reversandoRegistro || registrandoSinImprimir}
                  >
                    <ClipboardCheck className="mr-2 h-4 w-4 shrink-0" />
                    Registrar sin imprimir (tickets ya entregados en contingencia)
                  </Button>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={mostrarConfirmacionPdf} onOpenChange={(open) => !confirmandoPdf && setMostrarConfirmacionPdf(open)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirmar PDF guardado</AlertDialogTitle>
            <AlertDialogDescription>
              Confirma únicamente si imprimiste o guardaste correctamente todos los tickets en PDF. Esta acción finalizará el registro y marcará los tickets como impresos.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={confirmandoPdf}>Volver a imprimir</AlertDialogCancel>
            <Button type="button" onClick={confirmarPdfGuardado} disabled={confirmandoPdf}>
              {confirmandoPdf && <LoaderCircle className="w-4 h-4 mr-2 animate-spin" />}
              Confirmar PDF guardado
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={mostrarConfirmacionSinImprimir}
        onOpenChange={(open) => !registrandoSinImprimir && setMostrarConfirmacionSinImprimir(open)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Registrar sin imprimir</AlertDialogTitle>
            <AlertDialogDescription>
              Usa esta opción solo si los tickets de esta factura ya se entregaron en papel durante una contingencia.
              La factura y el saldo del cliente quedan registrados como siempre y los tickets se marcan como
              impresos, pero no se enviará nada a la impresora.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={registrandoSinImprimir}>Cancelar</AlertDialogCancel>
            <Button
              type="button"
              className="bg-amber-600 hover:bg-amber-700"
              onClick={registrarSinImprimir}
              disabled={registrandoSinImprimir}
            >
              {registrandoSinImprimir && <LoaderCircle className="w-4 h-4 mr-2 animate-spin" />}
              Confirmar registro sin imprimir
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={mostrarConfirmacionReverso} onOpenChange={setMostrarConfirmacionReverso}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reversar registro</AlertDialogTitle>
            <AlertDialogDescription>
              Se eliminarán las facturas recién registradas, sus métodos de pago y los movimientos de saldo asociados. El saldo del cliente volverá al valor anterior al registro.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label htmlFor="motivoReverso">Motivo del reverso</Label>
            <Textarea
              id="motivoReverso"
              value={motivoReverso}
              onChange={(event) => setMotivoReverso(event.target.value)}
              placeholder="Ejemplo: error en número de factura o monto registrado"
              disabled={reversandoRegistro}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={reversandoRegistro}>Cancelar</AlertDialogCancel>
            <Button
              type="button"
              className="bg-red-600 hover:bg-red-700"
              onClick={reversarRegistroActual}
              disabled={reversandoRegistro}
            >
              {reversandoRegistro && <LoaderCircle className="w-4 h-4 mr-2 animate-spin" />}
              Confirmar reverso
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
