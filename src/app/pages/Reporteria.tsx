import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import * as XLSX from 'xlsx';
import { Card, CardContent, CardHeader, CardTitle } from '@/app/components/ui/card';
import { Label } from '@/app/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/app/components/ui/select';
import { Button } from '@/app/components/ui/button';
import { Calendar as CalendarPicker } from '@/app/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/app/components/ui/popover';
import { es } from 'date-fns/locale';
import { Input } from '@/app/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/app/components/ui/tabs';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/app/components/ui/table';
import {
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import {
  Calendar,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  Download,
  DollarSign,
  FileSpreadsheet,
  Info,
  Loader2,
  Receipt,
  ShoppingCart,
  Store,
  Ticket,
  TrendingUp,
} from 'lucide-react';
import {
  fetchEventosReporteria,
  fetchFacturasReporteria,
  type ReporteriaEvento,
  type ReporteriaFactura,
} from '@/lib/api/reporteria';

const meses = [
  { valor: 0, nombre: 'enero' },
  { valor: 1, nombre: 'febrero' },
  { valor: 2, nombre: 'marzo' },
  { valor: 3, nombre: 'abril' },
  { valor: 4, nombre: 'mayo' },
  { valor: 5, nombre: 'junio' },
  { valor: 6, nombre: 'julio' },
  { valor: 7, nombre: 'agosto' },
  { valor: 8, nombre: 'septiembre' },
  { valor: 9, nombre: 'octubre' },
  { valor: 10, nombre: 'noviembre' },
  { valor: 11, nombre: 'diciembre' },
];

const COLORS = ['#0f766e', '#2563eb', '#c2410c', '#9333ea', '#ca8a04', '#4f46e5'];
const diasDelMes = Array.from({ length: 31 }, (_, i) => i + 1);

function getFiltroHoy() {
  const hoy = new Date();
  return {
    year: hoy.getFullYear(),
    month: hoy.getMonth(),
    day: String(hoy.getDate()),
  };
}

function formatMiles(value: number | string | null | undefined, decimals = 0) {
  const parsed = parseNumber(value);
  const fixed = parsed.toFixed(decimals);
  const [integerPart, decimalPart] = fixed.split('.');
  const integerWithThousands = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return decimalPart ? `${integerWithThousands},${decimalPart}` : integerWithThousands;
}

function formatMoney(value: number | string | null | undefined) {
  return `$ ${formatMiles(value, 2)}`;
}

function parseNumber(value: number | string | null | undefined) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function aplicarFormatoNumericoExcel(
  worksheet: XLSX.WorkSheet,
  rows: Array<Record<string, unknown>>,
  columnName: string,
  format: string
) {
  if (rows.length === 0) return;
  const columnIndex = Object.keys(rows[0]).indexOf(columnName);
  if (columnIndex < 0) return;

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const cellAddress = XLSX.utils.encode_cell({ c: columnIndex, r: rowIndex + 1 });
    const cell = worksheet[cellAddress];
    if (!cell) continue;
    cell.t = 'n';
    cell.z = format;
  }
}

function getDateParts(dateValue: string) {
  const [year, month, day] = dateValue.slice(0, 10).split('-').map(Number);

  if (!year || !month || !day) return null;

  return {
    year,
    month: month - 1,
    day,
  };
}

const ECUADOR_TIME_ZONE = 'America/Guayaquil';

// fecha_registro es un TIMESTAMPTZ en UTC; hay que llevarlo a hora de Ecuador
// (UTC-5, sin horario de verano) antes de extraer el día calendario, de lo
// contrario una factura grabada de noche cae en el día siguiente.
function getDatePartsEnEcuador(dateValue: string | null | undefined) {
  if (!dateValue) return null;

  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return null;

  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: ECUADOR_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const year = Number(partes.find((p) => p.type === 'year')?.value);
  const month = Number(partes.find((p) => p.type === 'month')?.value);
  const day = Number(partes.find((p) => p.type === 'day')?.value);

  if (!year || !month || !day) return null;

  return {
    year,
    month: month - 1,
    day,
  };
}

// ---- Búsqueda por rango de fechas (corte continuo dentro de la vigencia) ----

type ModoFiltro = 'mesDia' | 'rango';
type RangoFechas = { desde: string | null; hasta: string | null };

const RANGO_VACIO: RangoFechas = { desde: null, hasta: null };

// Clave "YYYY-MM-DD" comparable como string; month viene en base 0.
function toFechaKey(parts: { year: number; month: number; day: number } | null) {
  if (!parts) return null;
  return `${parts.year}-${String(parts.month + 1).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

// Date local (medianoche) para el Calendar, evitando desfases de zona horaria.
function keyToDate(key: string) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function dateToKey(date: Date) {
  return toFechaKey({ year: date.getFullYear(), month: date.getMonth(), day: date.getDate() }) as string;
}

function getHoyKeyEcuador() {
  return toFechaKey(getDatePartsEnEcuador(new Date().toISOString()));
}

function getVigenciaKeys(evento: ReporteriaEvento | undefined): RangoFechas {
  if (!evento) return RANGO_VACIO;
  return {
    desde: toFechaKey(getDatePartsEnEcuador(evento.fecha_inicio)),
    hasta: toFechaKey(getDatePartsEnEcuador(evento.fecha_fin)),
  };
}

function formatFechaKey(key: string | null, opciones: Intl.DateTimeFormatOptions) {
  if (!key) return '';
  return keyToDate(key).toLocaleDateString('es-EC', opciones);
}

const FORMATO_CORTO: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' };
const FORMATO_LARGO: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long', year: 'numeric' };

function contarDias(desde: string, hasta: string) {
  const ms = keyToDate(hasta).getTime() - keyToDate(desde).getTime();
  return Math.round(ms / 86_400_000) + 1;
}

function formatDate(dateValue: string | null | undefined) {
  if (!dateValue) return '';
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return dateValue;
  return date.toLocaleString('es-EC', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getConsentimiento(factura: ReporteriaFactura) {
  const consentimiento = factura.clientes?.formularios_consentimiento;
  if (!consentimiento) return null;
  return Array.isArray(consentimiento) ? consentimiento[0] ?? null : consentimiento;
}

function getClienteNombre(factura: ReporteriaFactura) {
  return `${factura.clientes?.nombre ?? ''} ${factura.clientes?.apellido ?? ''}`.trim();
}

function getMetodosPago(factura: ReporteriaFactura) {
  return factura.factura_metodos_pago
    .map((metodo) => `${metodo.metodos_pago?.nombre ?? 'Sin método'} ${formatMoney(metodo.monto)}`)
    .join(' | ');
}

function getCupones(factura: ReporteriaFactura) {
  return factura.factura_metodos_pago
    .filter((metodo) => metodo.cupones?.nombre)
    .map((metodo) => `${metodo.cupones?.nombre} x${metodo.cupon_numero ?? 0}`)
    .join(' | ');
}

function renderCategoriaLegend(
  props: { payload?: Array<{ color?: string; payload?: { nombre?: string; value?: number; porcentaje?: number } }> }
) {
  const payload = props.payload ?? [];

  return (
    <div className="mt-3 grid gap-2 text-xs text-slate-700 sm:grid-cols-2">
      {payload.map((entry) => (
        <div key={entry.payload?.nombre} className="flex min-w-0 items-center gap-2">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-sm"
            style={{ backgroundColor: entry.color }}
          />
          <span className="min-w-0 flex-1 truncate">{entry.payload?.nombre}</span>
          <span className="shrink-0 font-medium text-slate-900">
            {formatMiles(entry.payload?.porcentaje ?? 0, 2)}%
          </span>
        </div>
      ))}
    </div>
  );
}

// ---- Campo de fecha: se puede escribir (dd/mm/aaaa) o elegir en el calendario ----

function keyToTextoFecha(key: string | null) {
  return key ? `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}` : '';
}

function textoFechaToKey(texto: string) {
  const match = texto.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;
  const [day, month, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const fecha = new Date(year, month - 1, day);
  // Descarta fechas inexistentes como 31/02/2026.
  if (fecha.getFullYear() !== year || fecha.getMonth() !== month - 1 || fecha.getDate() !== day) return null;
  if (year < 2000 || year > 2100) return null;
  return dateToKey(fecha);
}

// Inserta las barras automáticamente mientras se escribe: 16112026 -> 16/11/2026.
function aplicarMascaraFecha(texto: string) {
  const digitos = texto.replace(/\D/g, '').slice(0, 8);
  if (digitos.length <= 2) return digitos;
  if (digitos.length <= 4) return `${digitos.slice(0, 2)}/${digitos.slice(2)}`;
  return `${digitos.slice(0, 2)}/${digitos.slice(2, 4)}/${digitos.slice(4)}`;
}

function CampoFecha({
  id,
  label,
  valor,
  onChange,
  vigencia,
  minimo,
}: {
  id: string;
  label: string;
  valor: string | null;
  onChange: (key: string) => void;
  vigencia: RangoFechas;
  minimo?: string | null;
}) {
  const [texto, setTexto] = useState(keyToTextoFecha(valor));
  const [error, setError] = useState(false);
  const [abierto, setAbierto] = useState(false);

  useEffect(() => {
    setTexto(keyToTextoFecha(valor));
    setError(false);
  }, [valor]);

  const confirmarTexto = () => {
    if (texto === keyToTextoFecha(valor)) {
      setError(false);
      return;
    }
    const key = textoFechaToKey(texto);
    if (!key) {
      setError(true);
      return;
    }
    setError(false);
    onChange(key);
  };

  const seleccionarDia = (dia: Date | undefined) => {
    if (!dia) return;
    onChange(dateToKey(dia));
    setAbierto(false);
  };

  const mesInicial = valor ? keyToDate(valor) : vigencia.desde ? keyToDate(vigencia.desde) : new Date();

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-slate-500">
        {label}
      </Label>
      <div className="relative">
        <Input
          id={id}
          value={texto}
          inputMode="numeric"
          placeholder="dd/mm/aaaa"
          aria-invalid={error}
          autoComplete="off"
          className="h-10 bg-white pr-11 tabular-nums"
          onChange={(event) => {
            setTexto(aplicarMascaraFecha(event.target.value));
            setError(false);
          }}
          onBlur={confirmarTexto}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              confirmarTexto();
            }
          }}
        />
        <Popover open={abierto} onOpenChange={setAbierto}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`Abrir calendario: ${label}`}
              className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            >
              <Calendar className="h-4 w-4" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-0" align="end">
            <CalendarPicker
              mode="single"
              locale={es}
              defaultMonth={mesInicial}
              selected={valor ? keyToDate(valor) : undefined}
              onSelect={seleccionarDia}
              disabled={minimo ? { before: keyToDate(minimo) } : undefined}
              modifiers={
                vigencia.desde && vigencia.hasta
                  ? { vigencia: { from: keyToDate(vigencia.desde), to: keyToDate(vigencia.hasta) } }
                  : undefined
              }
              modifiersClassNames={{
                vigencia: 'font-semibold text-teal-700 aria-selected:text-primary-foreground',
              }}
            />
            <div className="flex items-center justify-between gap-3 border-t px-3 py-2">
              {vigencia.desde && vigencia.hasta ? (
                <span className="flex items-center gap-1.5 text-xs text-slate-500">
                  <span className="h-2 w-2 rounded-full bg-teal-600" />
                  Días de vigencia
                </span>
              ) : (
                <span />
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 text-xs"
                onClick={() => seleccionarDia(new Date())}
              >
                Hoy
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>
      {error && (
        <p className="text-xs text-red-600">Fecha no válida. Usa el formato dd/mm/aaaa.</p>
      )}
    </div>
  );
}

export function Reporteria() {
  const filtroHoy = getFiltroHoy();
  const [eventos, setEventos] = useState<ReporteriaEvento[]>([]);
  const [facturas, setFacturas] = useState<ReporteriaFactura[]>([]);
  const [campaniaSeleccionada, setCampaniaSeleccionada] = useState('');
  const [anioSeleccionado, setAnioSeleccionado] = useState<number | null>(filtroHoy.year);
  const [mesesSeleccionados, setMesesSeleccionados] = useState<number[]>([filtroHoy.month]);
  const [diaDesde, setDiaDesde] = useState(filtroHoy.day);
  const [diaHasta, setDiaHasta] = useState(filtroHoy.day);
  const [modoFiltro, setModoFiltro] = useState<ModoFiltro>('mesDia');
  const [rangoFechas, setRangoFechas] = useState<RangoFechas>(RANGO_VACIO);
  const [cargandoEventos, setCargandoEventos] = useState(true);
  const [cargandoFacturas, setCargandoFacturas] = useState(false);

  useEffect(() => {
    fetchEventosReporteria()
      .then((data) => {
        setEventos(data);
        setCampaniaSeleccionada(data[0]?.id ?? '');
      })
      .catch(() => toast.error('Error al cargar campañas para reportería'))
      .finally(() => setCargandoEventos(false));
  }, []);

  useEffect(() => {
    if (!campaniaSeleccionada) {
      setFacturas([]);
      return;
    }

    setCargandoFacturas(true);
    fetchFacturasReporteria(campaniaSeleccionada)
      .then(setFacturas)
      .catch(() => {
        setFacturas([]);
        toast.error('Error al cargar facturas de la campaña');
      })
      .finally(() => setCargandoFacturas(false));
  }, [campaniaSeleccionada]);

  const toggleMes = (mes: number) => {
    setMesesSeleccionados((prev) =>
      prev.includes(mes) ? prev.filter((m) => m !== mes) : [...prev, mes],
    );
  };

  const handleCampaniaChange = (eventoId: string) => {
    const hoy = getFiltroHoy();
    setCampaniaSeleccionada(eventoId);
    setAnioSeleccionado(hoy.year);
    setMesesSeleccionados([hoy.month]);
    setDiaDesde(hoy.day);
    setDiaHasta(hoy.day);
    setRangoFechas(getVigenciaKeys(eventos.find((evento) => evento.id === eventoId)));
  };

  const vigencia = useMemo(
    () => getVigenciaKeys(eventos.find((evento) => evento.id === campaniaSeleccionada)),
    [eventos, campaniaSeleccionada],
  );

  const handleModoFiltroChange = (modo: ModoFiltro) => {
    setModoFiltro(modo);
    if (modo === 'rango' && (!rangoFechas.desde || !rangoFechas.hasta)) {
      setRangoFechas(vigencia);
    }
  };

  // Si "desde" queda después de "hasta" (o al revés), se ajusta la otra fecha.
  const handleFechaDesdeChange = (key: string) => {
    setRangoFechas((prev) => ({ desde: key, hasta: prev.hasta && prev.hasta < key ? key : prev.hasta ?? key }));
  };

  const handleFechaHastaChange = (key: string) => {
    setRangoFechas((prev) => ({ desde: prev.desde && prev.desde > key ? key : prev.desde ?? key, hasta: key }));
  };

  const rangoFueraDeVigencia =
    !!rangoFechas.desde &&
    !!rangoFechas.hasta &&
    !!vigencia.desde &&
    !!vigencia.hasta &&
    (rangoFechas.desde < vigencia.desde || rangoFechas.hasta > vigencia.hasta);

  const hoyKey = getHoyKeyEcuador();
  const hoyDentroDeVigencia =
    !!hoyKey && !!vigencia.desde && !!vigencia.hasta && hoyKey >= vigencia.desde && hoyKey <= vigencia.hasta;

  const resumenFiltroRango = useMemo(() => {
    if (!rangoFechas.desde || !rangoFechas.hasta) {
      return 'Escribe o selecciona una fecha de inicio y una fecha de fin.';
    }
    const dias = contarDias(rangoFechas.desde, rangoFechas.hasta);
    if (rangoFechas.desde === rangoFechas.hasta) {
      return `Se incluyen únicamente las facturas registradas el ${formatFechaKey(rangoFechas.desde, FORMATO_LARGO)}.`;
    }
    return `Se incluyen las facturas registradas desde el ${formatFechaKey(rangoFechas.desde, FORMATO_LARGO)} hasta el ${formatFechaKey(rangoFechas.hasta, FORMATO_LARGO)} (${formatMiles(dias)} días, rango continuo).`;
  }, [rangoFechas]);

  const handleDiaDesdeChange = (value: string) => {
    setDiaDesde(value);
    if (value !== 'todos' && diaHasta !== 'todos' && Number(value) > Number(diaHasta)) {
      setDiaHasta(value);
    }
  };

  const handleDiaHastaChange = (value: string) => {
    setDiaHasta(value);
    if (value !== 'todos' && diaDesde !== 'todos' && Number(value) < Number(diaDesde)) {
      setDiaDesde(value);
    }
  };

  const resumenFiltroDias = useMemo(() => {
    const nombresMeses = meses
      .filter((mes) => mesesSeleccionados.includes(mes.valor))
      .map((mes) => mes.nombre);
    const mesesTexto = nombresMeses.length > 0 ? nombresMeses.join(' y ') : 'todos los meses';

    if (diaDesde === 'todos' && diaHasta === 'todos') {
      return `Se incluyen todos los días de ${mesesTexto}.`;
    }
    if (diaDesde === diaHasta) {
      return `Se incluye únicamente el día ${diaDesde} de ${mesesTexto}. No es un rango continuo entre meses.`;
    }
    if (diaDesde === 'todos') {
      return `Se incluyen los días 1 al ${diaHasta} dentro de cada mes seleccionado: ${mesesTexto}.`;
    }
    if (diaHasta === 'todos') {
      return `Se incluyen los días ${diaDesde} al final dentro de cada mes seleccionado: ${mesesTexto}.`;
    }
    return `Se incluyen los días ${diaDesde} al ${diaHasta} dentro de cada mes seleccionado: ${mesesTexto}.`;
  }, [mesesSeleccionados, diaDesde, diaHasta]);

  const facturasFiltradas = useMemo(() => {
    if (modoFiltro === 'rango') {
      if (!rangoFechas.desde || !rangoFechas.hasta) return [];
      const { desde: desdeKey, hasta: hastaKey } = rangoFechas;
      return facturas.filter((factura) => {
        const key = toFechaKey(getDatePartsEnEcuador(factura.fecha_registro));
        return !!key && key >= desdeKey && key <= hastaKey;
      });
    }

    const desde = diaDesde === 'todos' ? null : Number(diaDesde);
    const hasta = diaHasta === 'todos' ? null : Number(diaHasta);

    return facturas.filter((factura) => {
      const dateParts = getDatePartsEnEcuador(factura.fecha_registro);
      if (!dateParts) return mesesSeleccionados.length === 0 && desde === null && hasta === null;
      const { year, month, day } = dateParts;
      if (anioSeleccionado !== null && year !== anioSeleccionado) return false;
      if (mesesSeleccionados.length > 0 && !mesesSeleccionados.includes(month)) return false;
      if (desde !== null && day < desde) return false;
      if (hasta !== null && day > hasta) return false;
      return true;
    });
  }, [facturas, anioSeleccionado, mesesSeleccionados, diaDesde, diaHasta, modoFiltro, rangoFechas]);

  const kpis = useMemo(() => {
    const totalFacturas = facturasFiltradas.length;
    const montoTotal = facturasFiltradas.reduce((sum, f) => sum + parseNumber(f.monto_total), 0);
    const totalEntregables = facturasFiltradas.reduce((sum, f) => sum + parseNumber(f.total_entregables), 0);
    const compradoresUnicos = new Set(facturasFiltradas.map((f) => f.clientes?.cedula).filter(Boolean)).size;
    const conConsentimiento = facturasFiltradas.filter((f) => getConsentimiento(f)?.acepta_proteccion_datos).length;

    return {
      ticketPromedio: totalFacturas > 0 ? montoTotal / totalFacturas : 0,
      compradoresUnicos,
      facturasTotal: totalFacturas,
      canjeTotal: totalEntregables,
      montoTotal,
      conConsentimiento,
    };
  }, [facturasFiltradas]);

  const datosCanjeLocal = useMemo(() => {
    const grupos = facturasFiltradas.reduce((acc, factura) => {
      const local = factura.locales?.nombre ?? 'Sin local';
      acc[local] = (acc[local] ?? 0) + parseNumber(factura.monto_total);
      return acc;
    }, {} as Record<string, number>);

    return Object.entries(grupos)
      .map(([nombre, total]) => ({ nombre, total }))
      .sort((a, b) => b.total - a.total);
  }, [facturasFiltradas]);

  const datosCanjeCategoria = useMemo(() => {
    const grupos = facturasFiltradas.reduce((acc, factura) => {
      const categoria = factura.locales?.categorias?.nombre ?? 'Sin categoría';
      acc[categoria] = (acc[categoria] ?? 0) + parseNumber(factura.total_entregables);
      return acc;
    }, {} as Record<string, number>);

    const total = Object.values(grupos).reduce((sum, value) => sum + value, 0);

    return Object.entries(grupos).map(([nombre, value]) => ({
      nombre,
      value,
      porcentaje: total > 0 ? Number(((value / total) * 100).toFixed(2)) : 0,
    }));
  }, [facturasFiltradas]);

  const datosCanjesDias = useMemo(() => {
    const desde = diaDesde === 'todos' ? 1 : Number(diaDesde);
    const hasta = diaHasta === 'todos' ? 31 : Number(diaHasta);

    return diasDelMes.filter((dia) => dia >= desde && dia <= hasta).map((dia) => {
      const total = facturasFiltradas
        .filter((factura) => getDatePartsEnEcuador(factura.fecha_registro)?.day === dia)
        .reduce((sum, factura) => sum + parseNumber(factura.total_entregables), 0);
      return { dia, total };
    });
  }, [facturasFiltradas, diaDesde, diaHasta]);

  // En modo rango el eje X es la fecha calendario real (16/11, 17/11 … 16/12),
  // para no sumar en la misma barra el día 20 de meses distintos.
  const datosCanjesFechas = useMemo(() => {
    if (modoFiltro !== 'rango' || !rangoFechas.desde || !rangoFechas.hasta) return [];

    const totalesPorFecha = facturasFiltradas.reduce((acc, factura) => {
      const key = toFechaKey(getDatePartsEnEcuador(factura.fecha_registro));
      if (key) acc[key] = (acc[key] ?? 0) + parseNumber(factura.total_entregables);
      return acc;
    }, {} as Record<string, number>);

    const datos: Array<{ dia: string; total: number }> = [];
    const cursor = keyToDate(rangoFechas.desde);
    const fin = keyToDate(rangoFechas.hasta);
    while (cursor <= fin) {
      const key = dateToKey(cursor);
      datos.push({
        dia: `${String(cursor.getDate()).padStart(2, '0')}/${String(cursor.getMonth() + 1).padStart(2, '0')}`,
        total: totalesPorFecha[key] ?? 0,
      });
      cursor.setDate(cursor.getDate() + 1);
    }
    return datos;
  }, [facturasFiltradas, modoFiltro, rangoFechas]);

  const rowsExcel = useMemo(() => {
    return facturasFiltradas.map((factura) => {
      const consentimiento = getConsentimiento(factura);
      const entregablesPorMetodo = factura.factura_metodos_pago
        .map((metodo) => `${metodo.metodos_pago?.nombre ?? 'Sin método'}: ${formatMiles(metodo.entregables_calculados)}`)
        .join(' | ');

      return {
        Campaña: factura.eventos_campanas?.nombre ?? '',
        Local: factura.locales?.nombre ?? '',
        Categoría: factura.locales?.categorias?.nombre ?? '',
        Cliente: getClienteNombre(factura),
        'RUC o cédula': factura.clientes?.cedula ?? '',
        Mail: factura.clientes?.correo ?? '',
        Teléfono: factura.clientes?.telefono ?? '',
        Dirección: factura.clientes?.direccion ?? '',
        Género: factura.clientes?.genero ?? '',
        Factura: factura.numero_factura,
        'Monto factura': parseNumber(factura.monto_total),
        'Fecha emisión': factura.fecha_emision,
        'Fecha creación': formatDate(factura.fecha_registro),
        'Total entregables': parseNumber(factura.total_entregables),
        'Tipo de regla': factura.regla_calculo_origen === 'local' ? 'Excepción por local' : factura.regla_calculo_origen === 'categoria' ? 'Excepción por categoría' : 'General',
        'Valor mínimo aplicado': factura.valor_minimo_aplicado ?? factura.eventos_campanas?.valor_minimo ?? '',
        'Valor máximo aplicado': factura.valor_maximo_aplicado ?? factura.eventos_campanas?.valor_maximo ?? '',
        'Acumula saldo': factura.acumula_saldo_aplicado === false ? 'No' : 'Sí',
        'Tickets impresos': factura.tickets_impresos ? 'Sí' : 'No',
        'Fecha impresión': formatDate(factura.tickets_impresos_at),
        'Política protección de datos': consentimiento?.acepta_proteccion_datos ? 'Sí' : 'No',
        'Acepta publicidad': consentimiento?.acepta_publicidad ? 'Sí' : 'No',
        'Fecha aceptación': formatDate(consentimiento?.fecha_aceptacion),
        'Correo consentimiento enviado': formatDate(consentimiento?.correo_enviado_at),
        'Formulario enviado': formatDate(consentimiento?.formulario_enviado_at),
        'Métodos de pago': getMetodosPago(factura),
        Cupones: getCupones(factura),
        'Entregables por método': entregablesPorMetodo,
        Cajero: factura.usuarios?.nombre ?? '',
        'Email cajero': factura.usuarios?.email ?? '',
      };
    });
  }, [facturasFiltradas]);

  const exportarExcel = () => {
    if (rowsExcel.length === 0) {
      toast.error('No hay datos para exportar con los filtros actuales');
      return;
    }

    const worksheet = XLSX.utils.json_to_sheet(rowsExcel);
    aplicarFormatoNumericoExcel(worksheet, rowsExcel, 'Monto factura', '#,##0.00');
    aplicarFormatoNumericoExcel(worksheet, rowsExcel, 'Total entregables', '#,##0');
    worksheet['!cols'] = Object.keys(rowsExcel[0]).map((key) => ({
      wch: Math.max(key.length + 2, 16),
    }));

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Detalle facturas');
    const nombreArchivo =
      modoFiltro === 'rango' && rangoFechas.desde && rangoFechas.hasta
        ? `reporteria-${rangoFechas.desde}_a_${rangoFechas.hasta}.xlsx`
        : `reporteria-${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(workbook, nombreArchivo);
    toast.success('Excel generado correctamente');
  };

  const campaniaActual = eventos.find((evento) => evento.id === campaniaSeleccionada);
  const cargando = cargandoEventos || cargandoFacturas;

  return (
    <div className="min-h-screen bg-slate-50 p-6 lg:p-8">
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-semibold text-slate-950">Reportería</h1>
          <p className="mt-2 text-slate-600">Dashboard conectado a facturas reales, clientes, locales y consentimientos.</p>
        </div>
        <Button onClick={exportarExcel} disabled={cargando || rowsExcel.length === 0} className="w-full bg-teal-700 hover:bg-teal-800 lg:w-auto">
          <Download className="mr-2 h-4 w-4" />
          Descargar Excel
        </Button>
      </div>

      <div className="grid grid-cols-12 gap-6">
        <div className="col-span-12 space-y-4 lg:col-span-3">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <TrendingUp className="h-4 w-4" />
                Campaña
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Select value={campaniaSeleccionada} onValueChange={handleCampaniaChange} disabled={cargandoEventos}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecciona campaña" />
                </SelectTrigger>
                <SelectContent>
                  {eventos.map((evento) => (
                    <SelectItem key={evento.id} value={evento.id}>
                      {evento.nombre}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {campaniaActual && (
                <p className="text-xs leading-5 text-slate-500">
                  Vigencia: {formatDate(campaniaActual.fecha_inicio)} - {formatDate(campaniaActual.fecha_fin)}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Calendar className="h-4 w-4" />
                Tipo de consulta
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div
                role="radiogroup"
                aria-label="Tipo de consulta"
                className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1"
              >
                {([
                  { valor: 'mesDia', etiqueta: 'Mes y día', icono: CalendarDays },
                  { valor: 'rango', etiqueta: 'Rango de fechas', icono: CalendarRange },
                ] as const).map(({ valor, etiqueta, icono: Icono }) => {
                  const activo = modoFiltro === valor;
                  return (
                    <button
                      key={valor}
                      type="button"
                      role="radio"
                      aria-checked={activo}
                      onClick={() => handleModoFiltroChange(valor)}
                      className={`flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-medium transition-all ${
                        activo
                          ? 'bg-white text-slate-950 shadow-sm ring-1 ring-slate-200'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      <Icono className="h-3.5 w-3.5 shrink-0" />
                      {etiqueta}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs leading-5 text-slate-500">
                {modoFiltro === 'mesDia'
                  ? 'Filtra por meses y días dentro de cada mes.'
                  : 'Corte continuo entre dos fechas dentro de la vigencia de la campaña.'}
              </p>
            </CardContent>
          </Card>

          {modoFiltro === 'mesDia' ? (
          <>
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Calendar className="h-4 w-4" />
                Mes de ingreso
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-2">
                {meses.map((mes) => (
                  <Button
                    type="button"
                    key={mes.valor}
                    variant={mesesSeleccionados.includes(mes.valor) ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => toggleMes(mes.valor)}
                    className="justify-start text-xs capitalize"
                  >
                    {mes.nombre}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Calendar className="h-4 w-4" />
                Días dentro de cada mes
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-500">Día desde</Label>
                  <Select value={diaDesde} onValueChange={handleDiaDesdeChange}>
                    <SelectTrigger>
                      <SelectValue placeholder="Desde" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todos">Todos</SelectItem>
                      {diasDelMes.map((dia) => (
                        <SelectItem key={dia} value={String(dia)}>
                          {dia}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs text-slate-500">Día hasta</Label>
                  <Select value={diaHasta} onValueChange={handleDiaHastaChange}>
                    <SelectTrigger>
                      <SelectValue placeholder="Hasta" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="todos">Todos</SelectItem>
                      {diasDelMes.map((dia) => (
                        <SelectItem key={dia} value={String(dia)}>
                          {dia}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950" role="status">
                <div className="mb-1 flex items-center gap-1.5 font-semibold">
                  <Info className="h-3.5 w-3.5" /> Así se aplicará el filtro
                </div>
                <p>{resumenFiltroDias}</p>
              </div>
              <p className="text-xs leading-5 text-slate-500">
                Por defecto se muestra hoy. Usa “Limpiar filtros” para ver todo el histórico.
              </p>
            </CardContent>
          </Card>

          <Button
            type="button"
            variant="outline"
            className="w-full"
            onClick={() => {
              setAnioSeleccionado(null);
              setMesesSeleccionados([]);
              setDiaDesde('todos');
              setDiaHasta('todos');
            }}
          >
            Limpiar filtros
          </Button>
          </>
          ) : (
          <>
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-sm">
                <CalendarRange className="h-4 w-4" />
                Rango de fechas
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {vigencia.desde && vigencia.hasta ? (
                <div className="rounded-md border border-teal-100 bg-teal-50 px-3 py-2 text-xs text-teal-900">
                  <div className="flex items-start gap-2">
                    <CalendarRange className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium uppercase tracking-wide text-teal-700">
                        Rango consultado
                      </div>
                      {rangoFechas.desde && rangoFechas.hasta ? (
                        <div className="font-semibold">
                          {formatFechaKey(rangoFechas.desde, FORMATO_CORTO)} – {formatFechaKey(rangoFechas.hasta, FORMATO_CORTO)}
                        </div>
                      ) : (
                        <div className="text-teal-800">Sin fechas seleccionadas</div>
                      )}
                    </div>
                  </div>
                  <div className="mt-1.5 border-t border-teal-100 pt-1.5 text-[11px] text-teal-800/80">
                    Vigencia de la campaña: {formatFechaKey(vigencia.desde, FORMATO_CORTO)} – {formatFechaKey(vigencia.hasta, FORMATO_CORTO)}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">Selecciona una campaña para habilitar el rango.</p>
              )}

              <div className="space-y-3">
                <CampoFecha
                  id="fecha-desde"
                  label="Fecha desde"
                  valor={rangoFechas.desde}
                  onChange={handleFechaDesdeChange}
                  vigencia={vigencia}
                />
                <CampoFecha
                  id="fecha-hasta"
                  label="Fecha hasta"
                  valor={rangoFechas.hasta}
                  onChange={handleFechaHastaChange}
                  vigencia={vigencia}
                  minimo={rangoFechas.desde}
                />
              </div>

              {rangoFueraDeVigencia && (
                <p className="flex items-start gap-1.5 text-xs leading-5 text-slate-500">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  El rango incluye días fuera de la vigencia de la campaña.
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-xs"
                  disabled={!vigencia.desde || !vigencia.hasta}
                  onClick={() => setRangoFechas(vigencia)}
                >
                  Toda la vigencia
                </Button>
                {hoyDentroDeVigencia && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-xs"
                    onClick={() => setRangoFechas({ desde: vigencia.desde, hasta: hoyKey })}
                  >
                    Hasta hoy
                  </Button>
                )}
              </div>

              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950" role="status">
                <div className="mb-1 flex items-center gap-1.5 font-semibold">
                  <Info className="h-3.5 w-3.5" /> Así se aplicará el filtro
                </div>
                <p>{resumenFiltroRango}</p>
              </div>
            </CardContent>
          </Card>

          <Button
            type="button"
            variant="outline"
            className="w-full"
            disabled={!vigencia.desde || !vigencia.hasta}
            onClick={() => setRangoFechas(vigencia)}
          >
            Restablecer a vigencia
          </Button>
          </>
          )}
        </div>

        <div className="col-span-12 space-y-6 lg:col-span-9">
          {cargando && (
            <Card>
              <CardContent className="flex items-center gap-3 py-6 text-slate-600">
                <Loader2 className="h-4 w-4 animate-spin" />
                Cargando datos reales de reportería...
              </CardContent>
            </Card>
          )}

          <Tabs defaultValue="dashboard" className="gap-4">
            <TabsList>
              <TabsTrigger value="dashboard">
                <TrendingUp className="h-4 w-4" />
                Dashboard
              </TabsTrigger>
              <TabsTrigger value="excel">
                <FileSpreadsheet className="h-4 w-4" />
                Data Excel
              </TabsTrigger>
            </TabsList>

            <TabsContent value="dashboard" className="space-y-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <Card className="border-teal-200 bg-teal-50">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-medium text-slate-600">
                      <Receipt className="h-4 w-4 text-teal-700" />
                      Ticket promedio
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-semibold text-teal-800">{formatMoney(kpis.ticketPromedio)}</div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-medium text-slate-600">
                      <ShoppingCart className="h-4 w-4 text-blue-700" />
                      Compradores únicos
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-semibold text-slate-950">{formatMiles(kpis.compradoresUnicos)}</div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-medium text-slate-600">
                      <Receipt className="h-4 w-4 text-orange-700" />
                      Facturas
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-semibold text-slate-950">{formatMiles(kpis.facturasTotal)}</div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-medium text-slate-600">
                      <Ticket className="h-4 w-4 text-indigo-700" />
                      Canje total
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-semibold text-slate-950">{formatMiles(kpis.canjeTotal)}</div>
                  </CardContent>
                </Card>

                <Card className="border-emerald-200 bg-emerald-50">
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-medium text-slate-600">
                      <DollarSign className="h-4 w-4 text-emerald-700" />
                      Valor total canje
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-semibold text-emerald-800">{formatMoney(kpis.montoTotal)}</div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center gap-2 text-sm font-medium text-slate-600">
                      <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                      Con términos
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="text-2xl font-semibold text-slate-950">{formatMiles(kpis.conConsentimiento)}</div>
                  </CardContent>
                </Card>
              </div>

              <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Store className="h-5 w-5" />
                      Canje por local
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ResponsiveContainer width="100%" height={300}>
                      <BarChart data={datosCanjeLocal.slice(0, 8)} layout="vertical" margin={{ top: 8, right: 16, bottom: 8, left: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis type="number" tickFormatter={(value) => formatMoney(value)} />
                        <YAxis dataKey="nombre" type="category" width={140} tick={{ fontSize: 9 }} interval={0} tickMargin={4} />
                        <Tooltip formatter={(value) => formatMoney(Number(value))} />
                        <Bar dataKey="total" fill="#0f766e" barSize={16} radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <TrendingUp className="h-5 w-5" />
                      Canje por categoría
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ResponsiveContainer width="100%" height={320}>
                      <PieChart>
                        <Pie
                          data={datosCanjeCategoria}
                          cx="50%"
                          cy="43%"
                          labelLine={false}
                          outerRadius={86}
                          dataKey="value"
                        >
                          {datosCanjeCategoria.map((entry, index) => (
                            <Cell key={`${entry.nombre}-${index}`} fill={COLORS[index % COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(value, _name, item) => [
                            `${formatMiles(Number(value))} entregables (${formatMiles(Number(item.payload?.porcentaje ?? 0), 2)}%)`,
                            item.payload?.nombre ?? 'Categoría',
                          ]}
                        />
                        <Legend content={renderCategoriaLegend} />
                      </PieChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              </div>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Calendar className="h-5 w-5" />
                    {modoFiltro === 'rango' ? 'Canje por fecha de ingreso' : 'Canje por día de ingreso'}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ResponsiveContainer width="100%" height={350}>
                    <BarChart data={modoFiltro === 'rango' ? datosCanjesFechas : datosCanjesDias}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="dia" tick={{ fontSize: 11 }} />
                      <YAxis tickFormatter={(value) => formatMiles(value)} />
                      <Tooltip formatter={(value) => formatMiles(Number(value))} />
                      <Legend />
                      <Bar dataKey="total" fill="#0f766e" name="Entregables" />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="excel" className="space-y-4">
              <Card>
                <CardHeader className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <CardTitle>Detalle para análisis</CardTitle>
                    <p className="mt-1 text-sm text-slate-500">
                      {formatMiles(rowsExcel.length)} registros listos para descargar según los filtros actuales.
                    </p>
                  </div>
                  <Button onClick={exportarExcel} disabled={cargando || rowsExcel.length === 0} className="bg-teal-700 hover:bg-teal-800">
                    <Download className="mr-2 h-4 w-4" />
                    Descargar Excel
                  </Button>
                </CardHeader>
                <CardContent>
                  <div className="max-h-[520px] overflow-auto rounded-md border bg-white">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Campaña</TableHead>
                          <TableHead>Local</TableHead>
                          <TableHead>Categoría</TableHead>
                          <TableHead>Cliente</TableHead>
                          <TableHead>RUC/Cédula</TableHead>
                          <TableHead>Mail</TableHead>
                          <TableHead>Teléfono</TableHead>
                          <TableHead>Factura</TableHead>
                          <TableHead>Monto</TableHead>
                          <TableHead>Entregables</TableHead>
                          <TableHead>Términos</TableHead>
                          <TableHead>Fecha aceptación</TableHead>
                          <TableHead>Fecha creación</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {facturasFiltradas.slice(0, 100).map((factura) => {
                          const consentimiento = getConsentimiento(factura);
                          return (
                            <TableRow key={factura.id}>
                              <TableCell>{factura.eventos_campanas?.nombre ?? ''}</TableCell>
                              <TableCell>{factura.locales?.nombre ?? ''}</TableCell>
                              <TableCell>{factura.locales?.categorias?.nombre ?? ''}</TableCell>
                              <TableCell>{getClienteNombre(factura)}</TableCell>
                              <TableCell>{factura.clientes?.cedula ?? ''}</TableCell>
                              <TableCell>{factura.clientes?.correo ?? ''}</TableCell>
                              <TableCell>{factura.clientes?.telefono ?? ''}</TableCell>
                              <TableCell>{factura.numero_factura}</TableCell>
                              <TableCell>{formatMoney(factura.monto_total)}</TableCell>
                              <TableCell>{formatMiles(factura.total_entregables)}</TableCell>
                              <TableCell>{consentimiento?.acepta_proteccion_datos ? 'Sí' : 'No'}</TableCell>
                              <TableCell className="whitespace-nowrap">{formatDate(consentimiento?.fecha_aceptacion)}</TableCell>
                              <TableCell>{formatDate(factura.fecha_registro)}</TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                  <Label className="mt-3 block text-xs text-slate-500">
                    La vista muestra hasta 100 filas para mantener la pantalla ágil; el Excel descarga todos los registros filtrados.
                  </Label>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}
