import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { FileUp, Loader2 } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { cargarArchivoRespaldo } from '@/contingencia/api';

export function formatearFechaCorta(fecha?: string | null) {
  return fecha ? fecha.split('-').reverse().join('/') : '';
}

export function CargarRespaldo({ onCargado, variante = 'outline' }: { onCargado: () => void; variante?: 'outline' | 'default' }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [cargando, setCargando] = useState(false);

  const cargar = async (archivo: File | undefined) => {
    if (!archivo) return;
    setCargando(true);
    try {
      const resultado = await cargarArchivoRespaldo(archivo);
      toast.success(
        resultado.guardada
          ? `Configuración del ${formatearFechaCorta(resultado.fecha)} cargada correctamente`
          : 'Esta PC ya tenía una configuración igual o más reciente',
      );
      onCargado();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'No se pudo cargar el archivo');
    } finally {
      setCargando(false);
      if (entrada.current) entrada.current.value = '';
    }
  };

  return (
    <>
      <input
        ref={entrada}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(event) => void cargar(event.target.files?.[0])}
      />
      <Button type="button" variant={variante} disabled={cargando} onClick={() => entrada.current?.click()}>
        {cargando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <FileUp className="mr-2 h-4 w-4" />}
        Cargar archivo de respaldo
      </Button>
    </>
  );
}
