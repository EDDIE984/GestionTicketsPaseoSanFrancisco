import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ShieldAlert } from 'lucide-react';
import { fetchEstadoContingencia, type EstadoContingencia } from '@/lib/api/contingencia';

interface ContingenciaContextType {
  estado: EstadoContingencia;
  refrescar: () => Promise<void>;
}

const ContingenciaContext = createContext<ContingenciaContextType>({
  estado: { activo: false },
  refrescar: async () => {},
});

const INTERVALO_MS = 30_000;

export function ContingenciaProvider({ children }: { children: ReactNode }) {
  const [estado, setEstado] = useState<EstadoContingencia>({ activo: false });

  const refrescar = useCallback(async () => {
    try {
      setEstado(await fetchEstadoContingencia());
    } catch {
      // Sin conexión: se conserva el último estado conocido.
    }
  }, []);

  useEffect(() => {
    void refrescar();
    const intervalo = window.setInterval(refrescar, INTERVALO_MS);
    window.addEventListener('focus', refrescar);
    return () => {
      window.clearInterval(intervalo);
      window.removeEventListener('focus', refrescar);
    };
  }, [refrescar]);

  return (
    <ContingenciaContext.Provider value={{ estado, refrescar }}>
      {children}
    </ContingenciaContext.Provider>
  );
}

export function useContingencia() {
  return useContext(ContingenciaContext);
}

function formatearFecha(valor?: string | null) {
  if (!valor) return '';
  return new Date(valor).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' });
}

export function BannerContingencia() {
  const { estado } = useContingencia();
  if (!estado.activo) return null;

  return (
    <div className="flex items-center gap-3 border-b border-red-700 bg-red-600 px-6 py-2.5 text-sm text-white" role="alert">
      <ShieldAlert className="h-4 w-4 shrink-0" />
      <p>
        <span className="font-semibold">Sistema en modo contingencia.</span>{' '}
        El registro de facturas y los cambios de configuración están bloqueados
        {estado.activado_en ? ` desde ${formatearFecha(estado.activado_en)}` : ''}.
        Reportería y Tráfico siguen disponibles.
      </p>
    </div>
  );
}

// Envuelve las pantallas que escriben en tablas bloqueadas. El bloqueo real lo
// aplica la base de datos (triggers); esta pantalla evita que el operador lo
// descubra a mitad de un registro.
export function ProtegidoPorContingencia({ children, titulo }: { children: ReactNode; titulo?: string }) {
  const { estado } = useContingencia();
  if (!estado.activo) return <>{children}</>;

  return (
    <div className="flex min-h-[70vh] items-center justify-center p-6">
      <div className="w-full max-w-lg rounded-xl border border-red-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-red-50">
          <ShieldAlert className="h-6 w-6 text-red-600" />
        </div>
        <h2 className="text-xl font-semibold text-slate-950">
          {titulo ?? 'Pantalla bloqueada'} por modo contingencia
        </h2>
        <p className="mt-3 text-sm leading-6 text-slate-600">
          Mientras el centro comercial trabaja sin internet, las facturas se registran en el
          aplicativo de contingencia de cada PC. Esta pantalla se habilitará cuando el
          administrador suba los registros y se desactive el bloqueo.
        </p>
        {estado.motivo && (
          <p className="mt-4 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-500">
            Motivo: {estado.motivo}
            {estado.activado_en ? ` · desde ${formatearFecha(estado.activado_en)}` : ''}
          </p>
        )}
      </div>
    </div>
  );
}
