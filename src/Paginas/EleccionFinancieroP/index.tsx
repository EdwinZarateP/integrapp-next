'use client';

/**
 * Pantalla de elección del perfil FINANCIERO (2026-11-24): tras el login no
 * cae directo en Otros Costos — elige entre Otros Costos y el Módulo
 * Financiero. No rompe nada: Otros Costos sigue intacto y los demás flujos
 * del perfil FINANCIERO no cambian.
 * (2026-11-30) Tercera tarjeta para quien tenga el perfil ADICIONAL
 * VISUALIZADOR (checkbox por-USUARIO en GestionUsuarios): portal «Mis
 * Indicadores» en solo lectura. Los demás FINANCIERO no la ven.
 *
 * (2026-12-11) SIN USO: el FINANCIERO aterriza en la Torre de Control
 * (/Modulos) con el menú restringido a sus módulos, que cubre lo que esta
 * pantalla ofrecía. Cualquiera que entre por URL se redirige al hub. Se
 * conserva el código por si hay que reactivarla.
 */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { FaChartLine, FaCoins, FaFileInvoiceDollar, FaSignOutAlt } from 'react-icons/fa';
import { LOGO_INTEGRA } from '@/Funciones/logoIntegra';
import './estilos.css';

export default function EleccionFinancieroP() {
  const router = useRouter();
  const [nombre, setNombre] = useState('');
  const [esVisualizadorAdicional, setEsVisualizadorAdicional] = useState(false);

  useEffect(() => {
    const info = document.cookie.match(/(^| )usuarioInfoPedidosCookie=([^;]+)/)?.[2];
    if (info) {
      try {
        const parseado = JSON.parse(decodeURIComponent(info)) as { nombre?: string; perfiles_adicionales?: string[] };
        setNombre(parseado.nombre ?? '');
        setEsVisualizadorAdicional(
          (parseado.perfiles_adicionales || []).map(p => p.toUpperCase()).includes('VISUALIZADOR'),
        );
      } catch { /* sin info */ }
    }
    // La elección vive ahora en el menú de la Torre de Control: SIEMPRE al hub
    // (sin sesión, su guard manda al login).
    router.replace('/Modulos');
  }, [router]);

  const irAOtrosCostos = () => {
    // (2026-11-25) Otros Costos ya es módulo propio (header HeaderModulo) y su
    // guard lee solo usuario/perfil — pero SE CONSERVA la cookie MEDICAL_CARE:
    // si el FINANCIERO navega desde Otros Costos a Estado de Vehículos (que
    // sigue en el portal Medical Care), la necesita. Inocua para Otros Costos.
    document.cookie = 'clientePedidosCookie=MEDICAL_CARE; path=/; max-age=1209600';
    router.push('/OtrosCostos');
  };

  const irAFinanciero = () => router.push('/Financiero');

  // (2026-11-30) Solo con el adicional VISUALIZADOR: hub de indicadores (de
  // ahí entra al portal «Mis Indicadores», solo lectura).
  const irAIndicadores = () => router.push('/indicadores');

  const cerrarSesion = () => {
    document.cookie.split(';').forEach((c) => {
      const nombre_ = c.split('=')[0].trim();
      if (nombre_.endsWith('PedidosCookie')) document.cookie = `${nombre_}=; path=/; max-age=0`;
    });
    window.localStorage.removeItem('baseUsuarioAccessToken');
    window.localStorage.removeItem('finAccessToken');
    router.push('/LoginUsuario');
  };

  return (
    <div className="EF-fondo">
      <header className="EF-header">
        <Image src={LOGO_INTEGRA} width={201} height={40} alt="Integra ONE" priority />
        {nombre && <span className="EF-usuario">Hola, {nombre.split(' ')[0]}</span>}
        <button className="EF-salir" onClick={cerrarSesion}><FaSignOutAlt /> Cerrar sesión</button>
      </header>

      <main className="EF-main">
        <h1>¿A dónde quieres entrar?</h1>
        <div className="EF-tarjetas">
          <button className="EF-tarjeta" onClick={irAOtrosCostos}>
            <span className="EF-icono EF-iconoNaranja"><FaCoins /></span>
            <span className="EF-titulo">Otros Costos</span>
            <span className="EF-desc">Solicitudes de costos adicionales, aprobaciones y pagos</span>
          </button>
          <button className="EF-tarjeta" onClick={irAFinanciero}>
            <span className="EF-icono EF-iconoVerde"><FaFileInvoiceDollar /></span>
            <span className="EF-titulo">Módulo Financiero</span>
            <span className="EF-desc">Requisiciones, traslados, viajes, facturas DIAN y tesorería</span>
          </button>
          {esVisualizadorAdicional && (
            <button className="EF-tarjeta" onClick={irAIndicadores}>
              <span className="EF-icono EF-iconoVerde"><FaChartLine /></span>
              <span className="EF-titulo">Indicadores</span>
              <span className="EF-desc">Dashboards de operación y por cliente (solo lectura)</span>
            </button>
          )}
        </div>
      </main>

      <footer className="EF-footer">
        <span>© {new Date().getFullYear()} Integra Cadena de Servicios S.A.S. · Colombia</span>
      </footer>
    </div>
  );
}
