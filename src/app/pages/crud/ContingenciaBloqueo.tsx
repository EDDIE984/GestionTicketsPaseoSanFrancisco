import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { History, Loader2, Lock, LockOpen, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/app/components/AuthContext';
import { useContingencia } from '@/app/components/ContingenciaContext';
import { Button } from '@/app/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/app/components/ui/card';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
import { Textarea } from '@/app/components/ui/textarea';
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/app/components/ui/table';
import {
  cambiarBloqueoContingencia,
  ContingenciaSinLotesError,
  esSupervisorContingencia,
  fetchBloqueoContingencia,
  SUPERVISOR_CONTINGENCIA_EMAIL,
  type EstadoContingencia,
  type HistorialContingencia,
} from '@/lib/api/contingencia';
import { ContingenciaRespaldo } from '@/app/pages/crud/ContingenciaRespaldo';

function formatearFecha(valor?: string | null) {
  if (!valor) return '—';
  return new Date(valor).toLocaleString('es-EC', { dateStyle: 'medium', timeStyle: 'short' });
}

export function ContingenciaBloqueo() {
  const { user } = useAuth();
  const { refrescar: refrescarBanner } = useContingencia();
  const [estado, setEstado] = useState<EstadoContingencia>({ activo: false });
  const [historial, setHistorial] = useState<HistorialContingencia[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [password, setPassword] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [confirmarForzado, setConfirmarForzado] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const data = await fetchBloqueoContingencia();
      setEstado(data.estado);
      setHistorial(data.historial);
      setErrorCarga(null);
    } catch (error) {
      setErrorCarga(error instanceof Error ? error.message : 'No se pudo consultar el estado');
    } finally {
      setCargando(false);
    }
  }, []);

  const esSupervisor = esSupervisorContingencia(user?.email);

  useEffect(() => {
    if (esSupervisor) void cargar();
  }, [cargar, esSupervisor]);

  if (!esSupervisor) {
    return (
      <div className="p-8">
        <Card className="mx-auto max-w-lg">
          <CardContent className="py-8 text-center text-sm text-slate-600">
            Esta pantalla es exclusiva del usuario {SUPERVISOR_CONTINGENCIA_EMAIL}.
          </CardContent>
        </Card>
      </div>
    );
  }

  const accion = estado.activo ? 'desactivar' : 'activar';

  const ejecutar = async (forzar = false) => {
    if (!password.trim()) {
      toast.error('Ingresa tu contraseña para confirmar');
      return;
    }
    if (accion === 'activar' && !motivo.trim()) {
      toast.error('Indica el motivo de la activación');
      return;
    }
    if (forzar && !motivo.trim()) {
      toast.error('Indica el motivo para desactivar sin registros subidos');
      return;
    }

    setEnviando(true);
    try {
      const { estado: nuevo } = await cambiarBloqueoContingencia({
        email: user?.email ?? '',
        password,
        accion,
        motivo: motivo.trim() || undefined,
        forzar,
      });
      setEstado(nuevo);
      setMotivo('');
      setPassword('');
      setConfirmarForzado(false);
      toast.success(accion === 'activar' ? 'Modo contingencia activado: plataforma bloqueada' : 'Modo contingencia desactivado: plataforma habilitada');
      await Promise.all([cargar(), refrescarBanner()]);
    } catch (error) {
      if (error instanceof ContingenciaSinLotesError) {
        setConfirmarForzado(true);
        return;
      }
      toast.error(error instanceof Error ? error.message : 'No se pudo completar la acción');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 p-6 lg:p-8">
      <div className="mb-6">
        <h1 className="text-3xl font-semibold text-slate-950">Modo contingencia</h1>
        <p className="mt-2 text-slate-600">
          Bloqueo de la plataforma web mientras el centro comercial trabaja sin internet. Acción exclusiva de {SUPERVISOR_CONTINGENCIA_EMAIL}.
        </p>
      </div>

      {errorCarga && (
        <div className="mb-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">{errorCarga}</div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <Card className={`xl:col-span-2 ${estado.activo ? 'border-red-200' : 'border-emerald-200'}`}>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm text-slate-600">Estado actual</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {cargando ? (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" /> Consultando...
              </div>
            ) : (
              <>
                <div className={`flex items-center gap-3 rounded-lg p-4 ${estado.activo ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-800'}`}>
                  {estado.activo ? <ShieldAlert className="h-8 w-8 shrink-0" /> : <ShieldCheck className="h-8 w-8 shrink-0" />}
                  <div>
                    <div className="text-lg font-semibold">{estado.activo ? 'Plataforma bloqueada' : 'Operación normal'}</div>
                    <div className="text-xs opacity-80">
                      {estado.activo ? 'Modo contingencia activo' : 'El modo contingencia está desactivado'}
                    </div>
                  </div>
                </div>
                <dl className="grid grid-cols-3 gap-y-2 text-sm">
                  {estado.activo ? (
                    <>
                      <dt className="text-slate-500">Desde</dt>
                      <dd className="col-span-2 text-slate-900">{formatearFecha(estado.activado_en)}</dd>
                      <dt className="text-slate-500">Motivo</dt>
                      <dd className="col-span-2 text-slate-900">{estado.motivo || '—'}</dd>
                    </>
                  ) : (
                    <>
                      <dt className="text-slate-500">Última vez</dt>
                      <dd className="col-span-2 text-slate-900">{formatearFecha(estado.desactivado_en)}</dd>
                    </>
                  )}
                </dl>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="xl:col-span-3">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              {estado.activo ? <LockOpen className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              {estado.activo ? 'Desactivar el bloqueo' : 'Activar el bloqueo'}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm leading-6 text-slate-600">
              {estado.activo
                ? 'Desactiva cuando el administrador confirme que subió los registros de todas las PC. La plataforma vuelve a operar normalmente.'
                : 'Activa cuando el administrador comunique el corte de internet. Se bloquea el registro de facturas, la eliminación de facturas, los saldos y los cambios de campañas, cupones, locales y métodos de pago.'}
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="motivo-contingencia">Motivo {estado.activo ? '(opcional)' : ''}</Label>
              <Textarea
                id="motivo-contingencia"
                value={motivo}
                onChange={(event) => setMotivo(event.target.value)}
                placeholder={estado.activo ? 'Ej.: Se restableció el internet y se subieron los registros de las 4 PC' : 'Ej.: Corte de internet del proveedor desde las 10:15'}
                rows={3}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password-contingencia">Tu contraseña</Label>
              <Input
                id="password-contingencia"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void ejecutar();
                }}
              />
              <p className="text-xs text-slate-500">Se solicita para confirmar que eres tú quien realiza la acción.</p>
            </div>
            <Button
              type="button"
              onClick={() => void ejecutar()}
              disabled={enviando || cargando}
              className={estado.activo ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-red-600 hover:bg-red-700'}
            >
              {enviando && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {estado.activo ? 'Desactivar modo contingencia' : 'Activar modo contingencia'}
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="mt-6">
        <ContingenciaRespaldo email={user?.email ?? ''} />
      </div>

      <Card className="mt-6">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <History className="h-4 w-4" /> Historial
          </CardTitle>
        </CardHeader>
        <CardContent>
          {historial.length === 0 ? (
            <p className="text-sm text-slate-500">Todavía no hay activaciones registradas.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Acción</TableHead>
                  <TableHead>Usuario</TableHead>
                  <TableHead>Motivo</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {historial.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="whitespace-nowrap">{formatearFecha(item.created_at)}</TableCell>
                    <TableCell>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${item.accion === 'activar' ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700'}`}>
                        {item.accion === 'activar' ? 'Activó' : item.forzado ? 'Desactivó (sin registros)' : 'Desactivó'}
                      </span>
                    </TableCell>
                    <TableCell>{item.usuarios?.nombre ?? '—'}</TableCell>
                    <TableCell className="max-w-md text-slate-600">{item.motivo || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={confirmarForzado} onOpenChange={setConfirmarForzado}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>No se ha subido ningún registro</AlertDialogTitle>
            <AlertDialogDescription>
              Desde que se activó la contingencia no se ha subido ningún archivo de registros. Si alguna PC registró
              facturas durante el corte, sus saldos no se actualizarán hasta que se suban. ¿Deseas desactivar de todas formas?
              Debes indicar el motivo.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Textarea
            value={motivo}
            onChange={(event) => setMotivo(event.target.value)}
            placeholder="Ej.: Falsa alarma, ninguna PC registró facturas"
            rows={3}
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={enviando}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={enviando || !motivo.trim()}
              onClick={(event) => {
                event.preventDefault();
                void ejecutar(true);
              }}
              className="bg-red-600 hover:bg-red-700"
            >
              Desactivar sin registros
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
