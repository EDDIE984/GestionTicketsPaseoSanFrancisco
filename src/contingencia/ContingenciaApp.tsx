import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Loader2, LogIn, WifiOff } from 'lucide-react';
import logo from '@/images/LogoPSFBlanco.svg';
import { Button } from '@/app/components/ui/button';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
import {
  cerrarSesion,
  iniciarSesion,
  leerSesion,
  obtenerEstado,
  type EstadoLocal,
  type UsuarioContingencia,
} from '@/contingencia/api';
import { PanelContingencia } from '@/contingencia/PanelContingencia';
import { CargarRespaldo, formatearFechaCorta } from '@/contingencia/comunes';

function PantallaAcceso({ estado, onIngreso, onRecargar }: {
  estado: EstadoLocal | null;
  onIngreso: (usuario: UsuarioContingencia) => void;
  onRecargar: () => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [ingresando, setIngresando] = useState(false);
  const sinConfig = !estado?.config;

  const ingresar = async (event: React.FormEvent) => {
    event.preventDefault();
    setIngresando(true);
    try {
      const { usuario } = await iniciarSesion(email.trim(), password);
      onIngreso(usuario);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo ingresar');
    } finally {
      setIngresando(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="bg-slate-900 px-8 py-6 text-center">
          <img src={logo} alt="Paseo San Francisco" className="mx-auto h-16 w-auto" />
          <div className="mt-4 inline-flex items-center gap-2 rounded-full bg-amber-400 px-3 py-1 text-xs font-bold uppercase tracking-wide text-slate-950">
            <WifiOff className="h-3.5 w-3.5" /> Modo contingencia
          </div>
          <p className="mt-2 text-xs text-white/60">
            {estado?.config
              ? `Configuración del ${formatearFechaCorta(estado.config.fecha)} · PC ${estado.pc_id}`
              : `PC ${estado?.pc_id ?? ''}`}
          </p>
        </div>

        <div className="space-y-5 p-8">
          {estado?.bloqueo && (
            <div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{estado.bloqueo}</span>
            </div>
          )}

          {sinConfig ? (
            <div className="space-y-3 text-center">
              <p className="text-sm text-slate-600">
                Pide al administrador el archivo de configuración del día y cárgalo aquí.
              </p>
              <CargarRespaldo onCargado={onRecargar} variante="default" />
            </div>
          ) : (
            <form onSubmit={ingresar} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email">Correo</Label>
                <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="password">Contraseña</Label>
                <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
              <Button type="submit" className="w-full" disabled={ingresando}>
                {ingresando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <LogIn className="mr-2 h-4 w-4" />}
                Ingresar
              </Button>
              {estado?.bloqueo && (
                <div className="border-t pt-4 text-center">
                  <CargarRespaldo onCargado={onRecargar} />
                </div>
              )}
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export function ContingenciaApp() {
  const [estado, setEstado] = useState<EstadoLocal | null>(null);
  const [usuario, setUsuario] = useState<UsuarioContingencia | null>(() => leerSesion()?.usuario ?? null);
  const [errorConector, setErrorConector] = useState(false);

  const recargarEstado = useCallback(async () => {
    try {
      setEstado(await obtenerEstado());
      setErrorConector(false);
    } catch {
      setErrorConector(true);
    }
  }, []);

  useEffect(() => {
    void recargarEstado();
    const intervalo = window.setInterval(recargarEstado, 60_000);
    return () => window.clearInterval(intervalo);
  }, [recargarEstado]);

  if (errorConector) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 p-6 text-center">
        <div className="max-w-md rounded-xl bg-white p-8 shadow">
          <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-red-600" />
          <h1 className="text-lg font-semibold">No responde la consola de impresión</h1>
          <p className="mt-2 text-sm text-slate-600">Verifica que la consola POS esté iniciada en esta PC y vuelve a intentar.</p>
          <Button className="mt-4" onClick={() => void recargarEstado()}>Reintentar</Button>
        </div>
      </div>
    );
  }

  if (!estado) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Cargando...
      </div>
    );
  }

  if (!usuario) {
    return <PantallaAcceso estado={estado} onIngreso={setUsuario} onRecargar={() => void recargarEstado()} />;
  }

  return (
    <PanelContingencia
      usuario={usuario}
      estado={estado}
      onRecargarEstado={recargarEstado}
      onSalir={async () => {
        await cerrarSesion().catch(() => {});
        setUsuario(null);
      }}
      onSesionExpirada={() => setUsuario(null)}
    />
  );
}
