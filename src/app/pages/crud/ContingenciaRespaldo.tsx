import { useState } from 'react';
import { toast } from 'sonner';
import { FileDown, Loader2 } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/app/components/ui/card';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
import { descargarRespaldoContingencia } from '@/lib/api/contingencia';

// Archivo de respaldo de la configuración del día. Se usa cuando una PC no
// alcanzó a guardar la configuración antes del corte de internet.
export function ContingenciaRespaldo({ email }: { email: string }) {
  const [password, setPassword] = useState('');
  const [generando, setGenerando] = useState(false);

  const generar = async () => {
    if (!password.trim()) {
      toast.error('Ingresa tu contraseña para generar el archivo');
      return;
    }
    setGenerando(true);
    try {
      const config = await descargarRespaldoContingencia(email, password);
      setPassword('');
      toast.success(`Archivo de respaldo del ${config.fecha.split('-').reverse().join('/')} descargado`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo generar el archivo');
    } finally {
      setGenerando(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <FileDown className="h-4 w-4" /> Archivo de respaldo de la configuración
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm leading-6 text-slate-600">
          Si una PC no tiene la configuración de hoy (el internet se cayó antes de que ingresara a la plataforma),
          genera este archivo y envíalo al administrador para que lo cargue en el aplicativo de contingencia de esa PC.
          Es válido solo para la fecha de hoy y contiene los accesos de los usuarios: trátalo como confidencial.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="password-respaldo">Tu contraseña</Label>
            <Input
              id="password-respaldo"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void generar();
              }}
            />
          </div>
          <Button type="button" variant="outline" onClick={() => void generar()} disabled={generando}>
            {generando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileDown className="mr-2 h-4 w-4" />}
            Generar archivo de respaldo
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
