import { ArrowLeft, CheckCircle2, Download, Monitor, Printer, RefreshCcw, RotateCcw, Settings, ShieldCheck, Terminal, TriangleAlert, WifiOff } from 'lucide-react';
import { useNavigate } from 'react-router';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/app/components/ui/card';
import { Badge } from '@/app/components/ui/badge';

const pasosMac = [
  'Conecta la Epson TM-T20 por USB y enciéndela.',
  'Instala la impresora en macOS desde Ajustes del Sistema > Impresoras y escáneres.',
  'Confirma que el nombre de la impresora sea EPSON_TM_T20III.',
  'Desde Configuración > Impresora POS descarga el instalador para macOS.',
  'Abre el archivo .dmg y ejecuta Instalar.command.',
  'Regresa a Configuración > Impresora POS y presiona Actualizar.',
  'Presiona Ticket de prueba y confirma que la impresora corte el papel.',
  'El aplicativo de contingencia se abre en el navegador con la dirección http://127.0.0.1:3010/contingencia (guárdala en favoritos).',
];

const pasosWindows = [
  'Conecta la impresora POS por USB y enciéndela.',
  'Instala el driver de la Epson desde Windows.',
  'Verifica en Impresoras y escáneres que la impresora aparezca instalada.',
  'Verifica que Node.js LTS esté instalado (las cajas que ya imprimen lo tienen).',
  'Descarga el instalador para Windows (.zip) desde Configuración > Impresora POS.',
  'Clic derecho sobre el .zip > Extraer todo. Abre la carpeta extraída PaseoTicketPrinter.',
  'Doble clic en Instalar.bat y espera el mensaje final; presiona una tecla para cerrar la ventana.',
  'Confirma que en el escritorio apareció el acceso directo "Tickets - Contingencia".',
  'Regresa al sistema y presiona Actualizar en Impresora POS.',
  'Presiona Ticket de prueba y valida la impresión.',
];

const pasosActualizacionContingencia = [
  'Esta actualización se hace PC por PC. Las cajas que todavía no se actualizan siguen registrando e imprimiendo con normalidad.',
  'En la PC a actualizar, entra al sistema con tu usuario > Configuración > Impresora POS y descarga el instalador de Windows (.zip).',
  'Descomprime el .zip y ejecuta Instalar.bat, igual que la instalación anterior. No hace falta desinstalar nada antes.',
  'Revisa que en el escritorio aparezca el acceso directo "Tickets - Contingencia". Ese acceso abre en el navegador la dirección http://127.0.0.1:3010/contingencia (también puedes escribirla directamente).',
  'Vuelve al sistema, inicia sesión y registra o imprime una factura normal: debe funcionar igual que antes.',
  'Abre la carpeta %LOCALAPPDATA%\\PaseoTicketPrinterData\\contingencia (pégala en la barra del Explorador de archivos). Unos segundos después de iniciar sesión debe aparecer config.json. Si aparece, esa PC ya está lista para trabajar sin internet.',
  'Opcional: desconecta el cable de red, abre "Tickets - Contingencia" (o http://127.0.0.1:3010/contingencia en el navegador), inicia sesión con tu mismo usuario y registra una factura de prueba para ver que imprime. Vuelve a conectar el cable al terminar.',
];

const avisosContingencia = [
  'Activar el bloqueo por contingencia afecta a TODAS las cajas al mismo tiempo (comparten la base de datos). Si quieres probarlo, hazlo fuera del horario de atención.',
  'El bloqueo solo lo activa y desactiva el usuario edison.sosa@onewayec.com.',
  'Los registros de contingencia se guardan en PaseoTicketPrinterData, fuera de la carpeta de instalación: reinstalar el conector no los borra.',
];

const problemas = [
  {
    titulo: 'No aparece config.json después de actualizar',
    detalle: 'Cierra sesión y vuelve a entrar al sistema en esa PC, espera unos segundos y revisa otra vez. Si sigue sin aparecer, confirma en Impresora POS que la consola esté Conectada y reporta el caso a soporte.',
  },
  {
    titulo: 'No aparece el acceso directo "Tickets - Contingencia"',
    detalle: 'El aplicativo igual funciona: abre en el navegador http://127.0.0.1:3010/contingencia. Si la página no carga, vuelve a ejecutar Instalar.bat.',
  },
  {
    titulo: 'La consola aparece como No detectada',
    detalle: 'El conector local no está instalado o no está corriendo. Reinicia la computadora y vuelve a entrar a Impresora POS.',
  },
  {
    titulo: 'Token inválido o ausente',
    detalle: 'El instalador y el sistema no tienen el mismo token. Reinstala el conector usando el instalador vigente publicado en el sistema.',
  },
  {
    titulo: 'La cola recibe tickets pero no imprime',
    detalle: 'Revisa que la Epson esté encendida, con papel, sin error físico y configurada con el nombre correcto.',
  },
  {
    titulo: 'El ticket sale con símbolos extraños',
    detalle: 'La impresora no está recibiendo el trabajo como RAW/ESC-POS. Revisa el driver o reinstala la impresora.',
  },
];

function Paso({ index, text }: { index: number; text: string }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-slate-900 text-sm font-semibold text-white">
        {index}
      </span>
      <span className="pt-1 text-sm leading-6 text-slate-700">{text}</span>
    </li>
  );
}

export function ManualImpresoraPOS() {
  const navigate = useNavigate();

  return (
    <div className="p-8">
      <button
        onClick={() => navigate('/configuracion/impresora-pos')}
        className="mb-4 flex items-center gap-2 text-gray-600 hover:text-gray-900"
      >
        <ArrowLeft className="h-4 w-4" />
        Volver a Impresora POS
      </button>

      <div className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="border-slate-200 bg-slate-50 text-slate-700">
              Manual operativo
            </Badge>
            <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">
              Epson POS
            </Badge>
          </div>
          <h1 className="mb-2 text-3xl text-gray-900">Instalación y configuración de impresoras</h1>
          <p className="max-w-3xl text-gray-600">
            Guía para preparar cada computadora que emitirá tickets desde el sistema.
          </p>
        </div>
        <div className="hidden rounded-lg bg-slate-950 p-4 text-white lg:block">
          <Printer className="h-7 w-7" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1fr]">
        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Monitor className="h-5 w-5" />
              macOS
            </CardTitle>
            <CardDescription>Instalación recomendada para cajas Mac.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="space-y-4">
              {pasosMac.map((paso, index) => (
                <Paso key={paso} index={index + 1} text={paso} />
              ))}
            </ol>
          </CardContent>
        </Card>

        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Monitor className="h-5 w-5" />
              Windows
            </CardTitle>
            <CardDescription>Instalación recomendada para cajas Windows.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="space-y-4">
              {pasosWindows.map((paso, index) => (
                <Paso key={paso} index={index + 1} text={paso} />
              ))}
            </ol>
          </CardContent>
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1fr]">
        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Settings className="h-5 w-5" />
              Validación final
            </CardTitle>
            <CardDescription>Antes de entregar la caja al usuario, confirma estos puntos.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {[
              ['Conector activo', 'La pantalla Impresora POS debe mostrar estado Conectada.'],
              ['Seguridad activa', 'Debe indicar Token local activo.'],
              ['Cola sin errores', 'Pendientes, Imprimiendo y Errores deben estar en cero antes de iniciar operación.'],
              ['Ticket de prueba', 'Debe imprimir y cortar un ticket desde el botón Ticket de prueba.'],
              ['Contingencia lista', 'Existe el acceso directo "Tickets - Contingencia" y, tras iniciar sesión, aparece config.json en %LOCALAPPDATA%\\PaseoTicketPrinterData\\contingencia.'],
            ].map(([titulo, detalle]) => (
              <div key={titulo} className="flex gap-3 rounded-lg border bg-white p-4">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <p className="font-medium text-slate-900">{titulo}</p>
                  <p className="text-sm text-slate-600">{detalle}</p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TriangleAlert className="h-5 w-5" />
              Errores frecuentes
            </CardTitle>
            <CardDescription>Qué revisar cuando una caja no imprime.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {problemas.map((problema) => (
              <div key={problema.titulo} className="rounded-lg border border-amber-100 bg-amber-50 p-4">
                <p className="font-medium text-amber-950">{problema.titulo}</p>
                <p className="mt-1 text-sm leading-6 text-amber-800">{problema.detalle}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card className="rounded-lg border-amber-200">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <WifiOff className="h-5 w-5 text-amber-600" />
              Actualizar una caja al modo contingencia
            </CardTitle>
            <CardDescription>
              Pasos exactos para instalar el conector nuevo (con el aplicativo para trabajar sin internet) en cada computadora Windows.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="rounded-lg border-2 border-amber-300 bg-amber-50 p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                Dirección del modo contingencia (sin internet)
              </p>
              <p className="mt-1 select-all break-all font-mono text-xl font-semibold text-amber-950">
                http://127.0.0.1:3010/contingencia
              </p>
              <p className="mt-1 text-sm text-amber-900">
                Solo funciona en una caja que ya tiene el conector nuevo instalado. Se usa con el mismo usuario y contraseña del sistema.
              </p>
            </div>
            <ol className="space-y-4">
              {pasosActualizacionContingencia.map((paso, index) => (
                <Paso key={paso} index={index + 1} text={paso} />
              ))}
            </ol>
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-4">
              {avisosContingencia.map((aviso) => (
                <p key={aviso} className="flex gap-2 text-sm leading-6 text-amber-900">
                  <TriangleAlert className="mt-1 h-4 w-4 shrink-0" />
                  {aviso}
                </p>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-lg">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <RotateCcw className="h-5 w-5" />
              Si algo sale mal en una caja
            </CardTitle>
            <CardDescription>Volver al conector anterior solo en esa computadora.</CardDescription>
          </CardHeader>
          <CardContent>
            <ol className="space-y-4">
              {[
                'Descarga el conector anterior desde el enlace de abajo.',
                'Descomprímelo y ejecuta Instalar.bat, como en cualquier instalación.',
                'Presiona Ticket de prueba en Impresora POS para confirmar que imprime.',
                'Las demás cajas no se ven afectadas. Avisa a soporte para revisar el caso.',
              ].map((paso, index) => (
                <Paso key={paso} index={index + 1} text={paso} />
              ))}
            </ol>
            <a
              href="/installers/respaldo/paseo-ticket-printer-windows-pre-contingencia.zip"
              download
              className="mt-5 flex items-center justify-center gap-2 rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              <Download className="h-4 w-4" />
              Conector anterior (Windows)
            </a>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6 rounded-lg">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Terminal className="h-5 w-5" />
            Referencia técnica
          </CardTitle>
          <CardDescription>Comandos útiles para soporte interno.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="rounded-lg bg-slate-950 p-4 text-sm text-white">
            <p className="mb-2 flex items-center gap-2 font-medium">
              <RefreshCcw className="h-4 w-4" />
              Probar conector
            </p>
            <code className="text-slate-200">curl http://127.0.0.1:3010/health</code>
          </div>
          <div className="rounded-lg bg-slate-950 p-4 text-sm text-white">
            <p className="mb-2 flex items-center gap-2 font-medium">
              <ShieldCheck className="h-4 w-4" />
              Servicio macOS
            </p>
            <code className="text-slate-200">npm run printer:install:mac</code>
          </div>
          <div className="rounded-lg bg-slate-950 p-4 text-sm text-white">
            <p className="mb-2 flex items-center gap-2 font-medium">
              <Download className="h-4 w-4" />
              Instaladores
            </p>
            <code className="text-slate-200">public/installers</code>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
