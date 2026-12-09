import { useEffect, useState } from 'react';
import { ArrowLeft, IdCard, LoaderCircle, Save, Search } from 'lucide-react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { useAuth } from '@/app/components/AuthContext';
import { Button } from '@/app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/app/components/ui/card';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
import { Switch } from '@/app/components/ui/switch';
import { CONSULTA_CEDULA_TIMEOUT, consultarCedula } from '@/lib/api/cedula';
import {
  CONFIGURACION_SISTEMA_DEFAULT,
  fetchConfiguracionSistema,
  saveConfiguracionSistema,
  TIMEOUT_CEDULA_MAX_SEGUNDOS,
  TIMEOUT_CEDULA_MIN_SEGUNDOS,
} from '@/lib/api/configuracion-sistema';

interface ResultadoPrueba {
  ok: boolean;
  mensaje: string;
  milisegundos: number;
}

export function ConsultaCedulaConfig() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [activa, setActiva] = useState(CONFIGURACION_SISTEMA_DEFAULT.consulta_cedula_activa);
  const [timeoutSegundos, setTimeoutSegundos] = useState(
    String(CONFIGURACION_SISTEMA_DEFAULT.consulta_cedula_timeout_segundos)
  );
  const [actualizadoEn, setActualizadoEn] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [probando, setProbando] = useState(false);
  const [cedulaPrueba, setCedulaPrueba] = useState('');
  const [resultadoPrueba, setResultadoPrueba] = useState<ResultadoPrueba | null>(null);

  useEffect(() => {
    fetchConfiguracionSistema()
      .then((config) => {
        setActiva(config.consulta_cedula_activa);
        setTimeoutSegundos(String(config.consulta_cedula_timeout_segundos));
        setActualizadoEn(config.updated_at);
      })
      .finally(() => setCargando(false));
  }, []);

  const validarTimeout = (): number | null => {
    const valor = Number(timeoutSegundos);
    if (!Number.isInteger(valor) || valor < TIMEOUT_CEDULA_MIN_SEGUNDOS || valor > TIMEOUT_CEDULA_MAX_SEGUNDOS) {
      toast.error(
        `El tiempo máximo debe ser un número entero entre ${TIMEOUT_CEDULA_MIN_SEGUNDOS} y ${TIMEOUT_CEDULA_MAX_SEGUNDOS} segundos`
      );
      return null;
    }
    return valor;
  };

  const guardar = async () => {
    const segundos = validarTimeout();
    if (segundos === null) return;

    setGuardando(true);
    try {
      const saved = await saveConfiguracionSistema(
        { consulta_cedula_activa: activa, consulta_cedula_timeout_segundos: segundos },
        user?.id
      );
      setActualizadoEn(saved.updated_at);
      toast.success(
        activa
          ? 'Consulta de cédula activada. Los cambios aplican al volver a abrir Registro.'
          : 'Consulta de cédula desactivada. Los clientes nuevos se ingresarán manualmente.'
      );
    } catch {
      toast.error('No se pudo guardar. Verifica que la tabla configuracion_sistema exista en Supabase.');
    } finally {
      setGuardando(false);
    }
  };

  const probar = async () => {
    const segundos = validarTimeout();
    if (segundos === null) return;
    const cedula = cedulaPrueba.trim();
    if (!cedula) {
      toast.error('Ingresa una cédula para la prueba');
      return;
    }

    setProbando(true);
    setResultadoPrueba(null);
    const inicio = performance.now();
    try {
      const datos = await consultarCedula(cedula, { timeoutMs: segundos * 1000 });
      const milisegundos = Math.round(performance.now() - inicio);
      setResultadoPrueba(
        datos?.nombre
          ? { ok: true, mensaje: `Respondió: ${datos.nombre}`, milisegundos }
          : { ok: false, mensaje: 'Respondió sin datos para esa cédula', milisegundos }
      );
    } catch (error) {
      const milisegundos = Math.round(performance.now() - inicio);
      const esTimeout = error instanceof Error && error.message === CONSULTA_CEDULA_TIMEOUT;
      setResultadoPrueba({
        ok: false,
        mensaje: esTimeout
          ? `No respondió dentro de ${segundos} s. En Registro se pediría ingresar los datos manualmente.`
          : 'El servicio respondió con error o no está disponible.',
        milisegundos,
      });
    } finally {
      setProbando(false);
    }
  };

  const procesando = cargando || guardando;

  return (
    <div className="p-8">
      {procesando && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-white/60 backdrop-blur-[2px]">
          <div className="flex min-w-64 items-center gap-3 rounded-lg border border-slate-200 bg-white px-5 py-4 shadow-lg">
            <LoaderCircle className="h-6 w-6 animate-spin text-blue-600" />
            <span className="text-sm font-medium text-slate-800">
              {guardando ? 'Guardando configuración...' : 'Cargando configuración...'}
            </span>
          </div>
        </div>
      )}

      <button
        onClick={() => navigate('/configuracion')}
        className="mb-4 flex items-center gap-2 text-gray-600 hover:text-gray-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Volver a Configuración
      </button>

      <div className="mb-6 flex items-start justify-between gap-4">
        <div>
          <h1 className="mb-2 text-3xl text-gray-900">Consulta de cédula</h1>
          <p className="text-gray-600">
            Define si Registro consulta los datos del cliente en el webservice de cédulas.
          </p>
        </div>
        <div className="hidden rounded-lg bg-blue-50 p-3 text-blue-600 md:block">
          <IdCard className="h-6 w-6" />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Configuración</CardTitle>
            <CardDescription>
              Solo se consulta el webservice cuando la cédula no está registrada en la base.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="flex items-start justify-between gap-4 rounded-lg border border-gray-200 p-4">
              <div>
                <Label htmlFor="consultaActiva" className="text-base">
                  Consultar datos del cliente en el webservice
                </Label>
                <p className="mt-1 text-sm text-gray-600">
                  Si está desactivado, los clientes nuevos se ingresan manualmente.
                </p>
              </div>
              <Switch id="consultaActiva" checked={activa} onCheckedChange={setActiva} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="timeoutCedula">Tiempo máximo de espera (segundos)</Label>
              <Input
                id="timeoutCedula"
                type="number"
                min={TIMEOUT_CEDULA_MIN_SEGUNDOS}
                max={TIMEOUT_CEDULA_MAX_SEGUNDOS}
                value={timeoutSegundos}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setTimeoutSegundos(e.target.value)}
                className="max-w-32"
              />
              <p className="text-sm text-gray-600">
                Si el servicio no responde en este tiempo, Registro deja de esperar y pide ingresar los datos
                manualmente. El usuario también puede pulsar «Ingresar manualmente» en cualquier momento.
              </p>
            </div>

            <div className="flex items-center justify-between gap-4">
              <span className="text-xs text-gray-500">
                {actualizadoEn ? `Última actualización: ${new Date(actualizadoEn).toLocaleString('es-EC')}` : ''}
              </span>
              <Button onClick={guardar} disabled={procesando}>
                <Save className="mr-2 h-4 w-4" />
                Guardar
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Probar el servicio</CardTitle>
            <CardDescription>
              Mide cuánto tarda el webservice antes de activarlo. Usa el tiempo máximo indicado a la izquierda.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex gap-2">
              <Input
                value={cedulaPrueba}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setCedulaPrueba(e.target.value)}
                placeholder="Número de cédula"
              />
              <Button variant="outline" onClick={probar} disabled={probando}>
                {probando ? (
                  <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Search className="mr-2 h-4 w-4" />
                )}
                Probar consulta
              </Button>
            </div>

            {resultadoPrueba && (
              <div
                className={`rounded-lg border p-4 text-sm ${
                  resultadoPrueba.ok
                    ? 'border-green-200 bg-green-50 text-green-800'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
                }`}
              >
                <p className="font-medium">{resultadoPrueba.mensaje}</p>
                <p className="mt-1">Tiempo de respuesta: {(resultadoPrueba.milisegundos / 1000).toFixed(1)} s</p>
              </div>
            )}

            <p className="text-xs text-gray-500">
              La consulta usa la ruta /api/consulta-cedula, disponible en Vercel o con «npx vercel dev».
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
