import { BrowserRouter, Routes, Route, Navigate } from 'react-router';
import { GlobalToaster } from '@/app/components/GlobalToaster';
import { Layout } from '@/app/components/Layout';
import { Dashboard } from '@/app/pages/Dashboard';
import { ConfigDashboard } from '@/app/pages/ConfigDashboard';
import { UsuariosCRUD } from '@/app/pages/crud/UsuariosCRUD';
import { CategoriasCRUD } from '@/app/pages/crud/CategoriasCRUD';
import { LocalesCRUD } from '@/app/pages/crud/LocalesCRUD';
import { CuponesCRUD } from '@/app/pages/crud/CuponesCRUD';
import { EntregablesCRUD } from '@/app/pages/crud/EntregablesCRUD';
import { MetodosPagoCRUD } from '@/app/pages/crud/MetodosPagoCRUD';
import { EventosCampanas } from '@/app/pages/EventosCampanas';
import { Parametrizaciones } from '@/app/pages/Parametrizaciones';
import { ConsultaCedulaConfig } from '@/app/pages/ConsultaCedulaConfig';
import { ImpresoraPOS } from '@/app/pages/ImpresoraPOS';
import { FacturasAdmin } from '@/app/pages/FacturasAdmin';
import { ManualImpresoraPOS } from '@/app/pages/ManualImpresoraPOS';
import { Registro } from '@/app/pages/Registro';
import { Consentimiento } from '@/app/pages/Consentimiento';
import { Reporteria } from '@/app/pages/Reporteria';
import { Trafico } from '@/app/pages/Trafico';
import { Login } from '@/app/pages/Login';
import { useAuth } from '@/app/components/AuthContext';
import { ProtegidoPorContingencia } from '@/app/components/ContingenciaContext';
import { ContingenciaBloqueo } from '@/app/pages/crud/ContingenciaBloqueo';
import { ContingenciaSubida } from '@/app/pages/crud/ContingenciaSubida';

export default function App() {
  const { user, loading, login, logout } = useAuth();

  if (loading) {
    return (
      <>
        <GlobalToaster />
        <div className="flex min-h-screen items-center justify-center bg-white text-sm text-slate-500">
          Cargando sesión...
        </div>
      </>
    );
  }

  if (!user) {
    return (
      <>
        <GlobalToaster />
        <BrowserRouter>
          <Routes>
            <Route path="consentimiento/:token" element={<Consentimiento />} />
            <Route path="*" element={<Login onLogin={login} />} />
          </Routes>
        </BrowserRouter>
      </>
    );
  }

  // Rutas para admin
  const adminRoutes = (
    <Route path="/" element={<Layout logout={logout} user={user} />}>
      <Route index element={<Dashboard />} />
      <Route path="configuracion" element={<ConfigDashboard />} />
      <Route path="configuracion/usuarios" element={<UsuariosCRUD />} />
      <Route path="configuracion/categorias" element={<CategoriasCRUD />} />
      <Route path="configuracion/locales" element={<ProtegidoPorContingencia titulo="Locales"><LocalesCRUD /></ProtegidoPorContingencia>} />
      <Route path="configuracion/cupones" element={<ProtegidoPorContingencia titulo="Cupones"><CuponesCRUD /></ProtegidoPorContingencia>} />
      <Route path="configuracion/entregables" element={<EntregablesCRUD />} />
      <Route path="configuracion/metodos-pago" element={<ProtegidoPorContingencia titulo="Métodos de pago"><MetodosPagoCRUD /></ProtegidoPorContingencia>} />
      <Route path="configuracion/eventos-campanas" element={<ProtegidoPorContingencia titulo="Eventos y campañas"><EventosCampanas /></ProtegidoPorContingencia>} />
      <Route path="configuracion/parametrizaciones" element={<Parametrizaciones />} />
      <Route path="configuracion/consulta-cedula" element={<ConsultaCedulaConfig />} />
      <Route path="configuracion/facturas" element={<ProtegidoPorContingencia titulo="Facturas"><FacturasAdmin /></ProtegidoPorContingencia>} />
      <Route path="configuracion/impresora-pos" element={<ImpresoraPOS />} />
      <Route path="configuracion/impresora-pos/manual" element={<ManualImpresoraPOS />} />
      <Route path="configuracion/contingencia" element={<ContingenciaSubida />} />
      {/* Siempre registrada para Admin: la pantalla muestra un aviso si no es el supervisor
          y el servidor rechaza cualquier acción de otro usuario. */}
      <Route path="configuracion/contingencia/bloqueo" element={<ContingenciaBloqueo />} />
      <Route path="registro" element={<ProtegidoPorContingencia titulo="Registro"><Registro /></ProtegidoPorContingencia>} />
      <Route path="eventos" element={<Navigate to="/configuracion/eventos-campanas" replace />} />
      <Route path="reporteria" element={<Reporteria />} />
      <Route path="trafico" element={<Trafico />} />
    </Route>
  );

  // Rutas para usuario normal
  const userRoutes = (
    <Route path="/" element={<Layout logout={logout} user={user} />}>
      <Route index element={<Navigate to="/registro" replace />} />
      <Route path="registro" element={<ProtegidoPorContingencia titulo="Registro"><Registro /></ProtegidoPorContingencia>} />
      <Route path="*" element={<Navigate to="/registro" replace />} />
    </Route>
  );

  return (
    <>
      <GlobalToaster />
      <BrowserRouter>
        <Routes>
          <Route path="consentimiento/:token" element={<Consentimiento />} />
          {user.rol === 'Admin' ? adminRoutes : userRoutes}
        </Routes>
      </BrowserRouter>
    </>
  );
}
