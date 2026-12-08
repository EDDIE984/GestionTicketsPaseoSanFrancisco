// Cálculo de tickets compartido por Registro (en línea) y el aplicativo de
// contingencia (sin internet). Funciones puras: no dependen de React ni de
// Supabase. Cualquier cambio aquí afecta a ambos flujos.

export interface ReglaCalculo {
  id: string;
  categoria_id: string;
  aplica_todos: boolean;
  acumula_saldo: boolean;
  evento_regla_locales: Array<{ local_id: string }>;
  valor_minimo: number;
  valor_maximo: number;
  activo: boolean;
}

export interface EventoCalculo<R extends ReglaCalculo = ReglaCalculo> {
  valor_minimo: number;
  valor_maximo: number;
  evento_reglas_calculo: R[];
}

export interface LocalCalculo {
  id: string;
  categoria_id: string;
}

export interface MetodoCalculo {
  id: string;
  monto: number;
  cuponNumero?: number;
}

// Regla aplicable: excepción por local > excepción por categoría > general.
export function resolverParametrosCalculo<R extends ReglaCalculo>(
  evento: EventoCalculo<R> | undefined,
  locales: LocalCalculo[],
  localSeleccionadoId: string,
) {
  const local = locales.find((item) => item.id === localSeleccionadoId);
  const reglas = (evento?.evento_reglas_calculo ?? []).filter((regla) => regla.activo);
  const reglaLocal = reglas.find((regla) => !regla.aplica_todos && regla.evento_regla_locales.some((item) => item.local_id === localSeleccionadoId));
  const reglaCategoria = reglas.find((regla) => regla.aplica_todos && regla.categoria_id === local?.categoria_id);
  const regla = reglaLocal ?? reglaCategoria ?? null;

  return {
    regla,
    categoriaId: local?.categoria_id ?? '',
    valorMinimo: regla?.valor_minimo ?? evento?.valor_minimo ?? 0,
    valorMaximo: regla?.valor_maximo ?? evento?.valor_maximo ?? 0,
    acumulaSaldo: regla?.acumula_saldo ?? true,
  };
}

export function origenReglaCalculo(regla: ReglaCalculo | null): 'general' | 'categoria' | 'local' {
  if (!regla) return 'general';
  return regla.aplica_todos ? 'categoria' : 'local';
}

// Tickets por método de pago con saldo acumulado. En contingencia se llama con
// saldosActuales = {} (sin saldo previo): el saldoNuevo resultante es el
// sobrante que se sumará al saldo del cliente al subir los registros.
export function calcularResultadoMetodos<M extends MetodoCalculo>(
  evento: { valor_minimo: number; valor_maximo: number } | undefined,
  metodos: M[],
  saldosActuales: Record<string, number>,
  acumulaSaldo = true,
) {
  const valorMinimo = evento?.valor_minimo ?? 0;
  const valorMaximo = evento?.valor_maximo ?? 0;
  const montoFactura = metodos.reduce((total, metodo) => total + metodo.monto, 0);

  if (!valorMinimo || valorMinimo <= 0 || !Number.isFinite(montoFactura) || montoFactura <= 0) {
    return {
      tickets: 0,
      saldosNuevos: { ...saldosActuales },
      excedenteDescartado: 0,
      metodos: metodos.map((metodo) => ({ ...metodo, entregablesCalculados: 0 })) as Array<M & {
        entregablesCalculados: number;
        saldoAnterior?: number;
        saldoNuevo?: number;
      }>,
    };
  }

  const montoPermitido = valorMaximo > 0 ? Math.min(montoFactura, valorMaximo) : montoFactura;
  const excedenteDescartado = valorMaximo > 0 ? Math.max(montoFactura - valorMaximo, 0) : 0;
  let montoPermitidoRestante = montoPermitido;
  let tickets = 0;
  const saldosNuevos = { ...saldosActuales };

  const metodosCalculados = metodos.map((metodo) => {
    const montoAplicable = Math.min(metodo.monto, montoPermitidoRestante);
    montoPermitidoRestante = Math.max(montoPermitidoRestante - montoAplicable, 0);
    const saldoMetodo = saldosActuales[metodo.id] ?? 0;
    const saldoAplicable = acumulaSaldo ? saldoMetodo : 0;
    const montoDisponible = montoAplicable + saldoAplicable;
    const multiplicador = Math.max(metodo.cuponNumero ?? 1, 1);
    const ticketsBase = Math.floor(montoDisponible / valorMinimo);
    const ticketsMetodo = ticketsBase * multiplicador;
    tickets += ticketsMetodo;

    if (acumulaSaldo) {
      const unidadesBaseConsumidas = Math.ceil(ticketsMetodo / multiplicador);
      saldosNuevos[metodo.id] = Math.max(montoDisponible - (unidadesBaseConsumidas * valorMinimo), 0);
    }

    return {
      ...metodo,
      entregablesCalculados: ticketsMetodo,
      saldoAnterior: saldoMetodo,
      saldoNuevo: parseFloat((saldosNuevos[metodo.id] ?? saldoMetodo).toFixed(2)),
    };
  });

  return {
    tickets,
    saldosNuevos: Object.fromEntries(
      Object.entries(saldosNuevos).map(([metodoId, saldo]) => [metodoId, parseFloat(saldo.toFixed(2))]),
    ),
    excedenteDescartado: parseFloat(excedenteDescartado.toFixed(2)),
    metodos: metodosCalculados as Array<M & {
      entregablesCalculados: number;
      saldoAnterior?: number;
      saldoNuevo?: number;
    }>,
  };
}

// Locales habilitados para una campaña (categorías generales, categorías con
// regla y locales con excepción propia).
export function filtrarLocalesPorEvento<L extends LocalCalculo>(
  evento: (EventoCalculo & { evento_categorias: Array<{ categoria_id: string }> }) | undefined,
  locales: L[],
) {
  if (!evento) return locales;
  const categoriasGenerales = new Set(evento.evento_categorias.map((item) => item.categoria_id));
  const reglasActivas = evento.evento_reglas_calculo.filter((regla) => regla.activo);
  const categoriasConRegla = new Set(reglasActivas.filter((regla) => regla.aplica_todos).map((regla) => regla.categoria_id));
  const localesConRegla = new Set(reglasActivas.flatMap((regla) => regla.evento_regla_locales.map((item) => item.local_id)));
  return locales.filter((local) =>
    categoriasGenerales.has(local.categoria_id) || categoriasConRegla.has(local.categoria_id) || localesConRegla.has(local.id),
  );
}

export function generarNumeroTicket(numeroFactura: string, indice: number) {
  return `${numeroFactura}-${String(indice + 1).padStart(4, '0')}`;
}

// Muestra solo los últimos 3 dígitos de la cédula en el ticket.
export function ocultarCedula(cedula: string) {
  if (cedula.length <= 3) return cedula;
  return 'X'.repeat(cedula.length - 3) + cedula.slice(-3);
}

export function formatearFechaHoraTicket(value?: string) {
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
}

// Mismo formato y validación de número de factura que Registro.
export const FACTURA_FORMAT_REGEX = /^\d{3}-\d{3}-\d{9}$/;
export const FACTURA_FORMAT_LABEL = '001-001-000000397';

export function formatearNumeroFactura(value: string) {
  const digitos = value.replace(/\D/g, '').slice(0, 15);
  return [digitos.slice(0, 3), digitos.slice(3, 6), digitos.slice(6, 15)].filter(Boolean).join('-');
}
