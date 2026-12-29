'use client';
// src/Paginas/FmcEjecucionV3P/index.tsx
//
// (2026-12-28) «Ejecución V3» — dashboard del módulo FMC que compara los
// pedidos V3 (TMS/Siscore, espejo acumulado en PostgreSQL) contra la PLANEACIÓN
// VIGENTE por ruta (/FmcPlaneacion). Solo equipo Integra (sin CLIENTE_FMC).
//
//   - KPIs: total, % en ruta, fuera de ruta lógica, sin ruta mapeada, sin planeación.
//   - Gráficos (recharts): estados por CEDI (apiladas), distribución de Δ días,
//     evolución % en ruta entre cargas y serie diaria preferente vs fuera.
//   - Tabla paginada con badge de estado y Δ días vs la fecha planeada cercana.
//   - El estado NO se guarda: el backend lo calcula en cada consulta contra la
//     planeación actual (si se mueve una ruta en el tablero, cambia el análisis).

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import Swal from 'sweetalert2';
import {
  FaChevronLeft, FaChevronRight, FaSearch, FaTable, FaChartBar, FaFileExcel,
} from 'react-icons/fa';
import {
  ResponsiveContainer, BarChart, Bar, Line, XAxis, YAxis,
  CartesianGrid, Tooltip, Legend, ComposedChart,
} from 'recharts';
import { FaSync } from 'react-icons/fa';
import HeaderModulo from '@/Componentes/HeaderModulo';
import { cargarPedidosV3DesdeApiStream } from '@/Funciones/ApiPedidos/apiPedidosV3';
import type { ProgressEvent } from '@/Funciones/ApiPedidos/apiPedidosV3';
import {
  listarCargasV3, listarPedidosV3, obtenerResumenV3, exportarEjecucionV3Excel,
} from '@/Funciones/ApiPedidos/apiFmc';
import type { CargaV3, PedidoV3Row, ResumenEjecucionV3 } from '@/Funciones/ApiPedidos/apiFmc';
import '../FmcPacientesP/estilos.css';
import { nombreCedi, ordenarCedis } from '../FmcPlaneacionP/componentes/cedis';
import './estilos.css';

// Mismos perfiles que PERFILES_LECTURA del backend (sin CLIENTE_FMC: expone
// datos operativos del TMS de todos los CEDIs).
const PERFILES_AUTORIZADOS = ['ADMIN', 'OPERATIVO', 'CONTROL', 'COORDINADOR', 'ANALISTA'];

const ESTADOS_V3: Record<string, { etiqueta: string; clase: string }> = {
  EN_RUTA:              { etiqueta: 'En ruta',           clase: 'EV3-badge--en-ruta' },
  FUERA_DE_RUTA_LOGICA: { etiqueta: 'Fuera de ruta',     clase: 'EV3-badge--fuera' },
  SIN_RUTA_MAPEADA:     { etiqueta: 'Sin ruta mapeada',  clase: 'EV3-badge--sin-ruta' },
  SIN_PLANEACION:       { etiqueta: 'Sin planeación',    clase: 'EV3-badge--sin-planeacion' },
  SIN_FECHA_PREFERENTE: { etiqueta: 'Sin f. preferente', clase: 'EV3-badge--sin-fecha' },
};

// (2026-12-28) Cumplimiento vs el TIEMPO — según fecha_entrega del TMS:
// entregado (a tiempo / tarde), vencido sin entregar (preferente pasada) o
// en tiempo (pendiente con plazo vigente).
const ENTREGAS_V3: Record<string, { etiqueta: string; clase: string }> = {
  ENTREGADO_A_TIEMPO:   { etiqueta: 'Entregado',    clase: 'EV3-badge--ent-ok' },
  ENTREGADO_TARDE:      { etiqueta: 'Tarde',        clase: 'EV3-badge--ent-tarde' },
  VENCIDO_SIN_ENTREGAR: { etiqueta: 'Vencido',      clase: 'EV3-badge--ent-vencido' },
  EN_TIEMPO:            { etiqueta: 'En tiempo',    clase: 'EV3-badge--ent-tiempo' },
  SIN_FECHA:            { etiqueta: 'Sin fecha',    clase: 'EV3-badge--sin-fecha' },
};

const COLORS: Record<string, string> = {
  en_ruta: '#2e7d32',
  fuera_de_ruta_logica: '#ef6c00',
  sin_ruta_mapeada: '#78909c',
  sin_planeacion: '#f9a825',
};

// Leyenda del gráfico «Estados por CEDI» como FILTRO (clic activa/desactiva
// el filtro de estado de toda la página: tabla incluida).
const LEYENDA_A_ESTADO: Record<string, string> = {
  'En ruta': 'EN_RUTA',
  'Fuera de ruta': 'FUERA_DE_RUTA_LOGICA',
  'Sin ruta': 'SIN_RUTA_MAPEADA',
  'Sin planeación': 'SIN_PLANEACION',
};

const fmtFecha = (iso: string | null) => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

// Tooltip del badge de entrega: explica los días según la categoría.
const titleEntrega = (p: PedidoV3Row) => {
  switch (p.entrega) {
    case 'ENTREGADO_A_TIEMPO': return 'Entregado en o antes de la fecha preferente';
    case 'ENTREGADO_TARDE': return `Entregado ${p.dias_entrega} día(s) DESPUÉS de la fecha preferente`;
    case 'VENCIDO_SIN_ENTREGAR': return `Fecha preferente vencida hace ${p.dias_entrega} día(s) y sin entrega registrada`;
    case 'EN_TIEMPO': return `Pendiente: quedan ${p.dias_entrega} día(s) para la fecha preferente`;
    default: return 'Sin fecha preferente legible';
  }
};

const FmcEjecucionV3P: React.FC = () => {
  const router = useRouter();
  const [perfil, setPerfil] = useState('');
  const [listo, setListo] = useState(false);

  const [mes, setMes] = useState(() => format(new Date(), 'yyyy-MM'));
  const [idCarga, setIdCarga] = useState(0);            // 0 = última del mes (sin selector)
  const [cediFiltro, setCediFiltro] = useState('');
  const [rutaFiltro, setRutaFiltro] = useState('');
  const [estadoFiltro, setEstadoFiltro] = useState('');
  const [entregaFiltro, setEntregaFiltro] = useState('');
  const [tipoRuta, setTipoRuta] = useState('');         // '' | URBANO | OTRAS
  const [q, setQ] = useState('');

  const [resumen, setResumen] = useState<ResumenEjecucionV3 | null>(null);
  const [items, setItems] = useState<PedidoV3Row[]>([]);
  const [total, setTotal] = useState(0);
  const [rutasDisponibles, setRutasDisponibles] = useState<string[]>([]);
  const [cedisDisponibles, setCedisDisponibles] = useState<string[]>([]);
  const [cargasDisponibles, setCargasDisponibles] = useState<CargaV3[]>([]);
  const [skip, setSkip] = useState(0);
  const LIMIT = 100;

  const [cargando, setCargando] = useState(false);
  const [cargandoResumen, setCargandoResumen] = useState(false);

  // Actualización V3 desde Siscore (mismo flujo SSE de GestionPedidosV3; al
  // terminar el lote queda también en PostgreSQL y recarga el dashboard).
  const [usuario, setUsuario] = useState('');
  const [modalActualizar, setModalActualizar] = useState(false);
  const [actualizando, setActualizando] = useState(false);
  const [progresoV3, setProgresoV3] = useState<ProgressEvent | null>(null);
  const actualizandoRef = useRef(false);

  // ── Guard ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    const match = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/);
    const perfilCookie = (document.cookie.match(/(^| )perfilPedidosCookie=([^;]+)/)?.[2] || '').toUpperCase();
    if (!match || !PERFILES_AUTORIZADOS.includes(perfilCookie)) {
      router.replace('/LoginUsuario');
      return;
    }
    setUsuario(match[2] || '');
    setPerfil(perfilCookie);
    setListo(true);
  }, [router]);

  const cargarResumen = useCallback(async () => {
    setCargandoResumen(true);
    try {
      const r = await obtenerResumenV3({
        mes, ...(idCarga ? { id_carga: idCarga } : {}),
        ...(cediFiltro ? { cedi: cediFiltro } : {}),
        ...(rutaFiltro ? { ruta: rutaFiltro } : {}),
        ...(estadoFiltro ? { estado: estadoFiltro } : {}),
        ...(entregaFiltro ? { entrega: entregaFiltro } : {}),
        ...(tipoRuta ? { tipo_ruta: tipoRuta } : {}),
      });
      setResumen(r);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error cargando el resumen', 'error');
    } finally {
      setCargandoResumen(false);
    }
  }, [mes, idCarga, cediFiltro, rutaFiltro, estadoFiltro, entregaFiltro, tipoRuta]);

  const cargarPedidos = useCallback(async (skipArg = 0) => {
    setCargando(true);
    try {
      const r = await listarPedidosV3(
        {
          mes, ...(idCarga ? { id_carga: idCarga } : {}),
          ...(cediFiltro ? { cedi: cediFiltro } : {}),
          ...(rutaFiltro ? { ruta: rutaFiltro } : {}),
          ...(estadoFiltro ? { estado: estadoFiltro } : {}),
          ...(entregaFiltro ? { entrega: entregaFiltro } : {}),
          ...(tipoRuta ? { tipo_ruta: tipoRuta } : {}),
          ...(q.trim() ? { q: q.trim() } : {}),
        },
        skipArg, LIMIT,
      );
      setItems(r.items);
      setTotal(r.total);
      setRutasDisponibles(r.rutas_disponibles || []);
      setCedisDisponibles(r.cedis_disponibles || []);
      setCargasDisponibles(r.cargas_disponibles || []);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error cargando los pedidos V3', 'error');
    } finally {
      setCargando(false);
    }
  }, [mes, idCarga, cediFiltro, rutaFiltro, estadoFiltro, entregaFiltro, tipoRuta, q]);

  // Resumen: mes, carga o cualquier filtro de la barra (KPIs y gráficos
  // reflejan lo mismo que la tabla). La búsqueda q queda solo para la tabla.
  useEffect(() => { if (listo) cargarResumen(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ },
    [listo, mes, idCarga, cediFiltro, rutaFiltro, estadoFiltro, entregaFiltro, tipoRuta]);
  // Tabla: cualquier filtro cambia (vuelve a página 0).
  useEffect(() => { if (listo) { setSkip(0); cargarPedidos(0); } /* eslint-disable-next-line react-hooks/exhaustive-deps */ },
    [listo, mes, idCarga, cediFiltro, rutaFiltro, estadoFiltro, entregaFiltro, tipoRuta, q]);

  // ── Actualizar V3 desde Siscore (mismo flujo de GestionPedidosV3) ─────────
  const handleActualizarV3 = async () => {
    if (actualizandoRef.current) return;
    actualizandoRef.current = true;
    setActualizando(true);
    try {
      const r = await cargarPedidosV3DesdeApiStream(usuario, (p) => setProgresoV3(p));
      setModalActualizar(false);
      setProgresoV3(null);
      const pg = r.postgres;
      Swal.fire({
        icon: r.registros_con_errores > 0 ? 'warning' : 'success',
        title: 'V3 Actualizado',
        html: `
          <div style="text-align: left;">
            <p><b>Pedidos cargados:</b> ${r.registros_exitosos.toLocaleString('es-CO')}</p>
            <p><b>Tiempo:</b> ${r.tiempo_segundos.toFixed(1)} segundos</p>
            ${pg?.ok
              ? `<p><b>Espejo PostgreSQL:</b> carga #${pg.id_carga} (${pg.insertados} pedidos) — ya disponible en el dashboard</p>`
              : `<p style="color:#c62828;"><b>Espejo PostgreSQL:</b> no se pudo guardar (${pg?.error || 'sin detalle'})</p>`}
          </div>`,
      });
      // Recargar todo: la nueva carga queda como última del mes.
      setIdCarga(0);
      cargarResumen();
      setSkip(0);
      cargarPedidos(0);
    } catch (err: any) {
      setModalActualizar(false);
      setProgresoV3(null);
      Swal.fire('Error', err?.message || 'No se pudo conectar con la API de Siscore', 'error');
    } finally {
      actualizandoRef.current = false;
      setActualizando(false);
    }
  };

  // Al cambiar de mes se resetean los filtros dependientes de sus catálogos.
  useEffect(() => { setCediFiltro(''); setRutaFiltro(''); setEstadoFiltro(''); setEntregaFiltro(''); }, [mes]);

  // Cascada tipo de ruta → ruta: al cambiar de categoría, la ruta elegida
  // puede ya no pertenecer (ej. URBANO BOGOTA con «Otras rutas» activo) —
  // el backend además deja de listarla en el dropdown.
  useEffect(() => {
    setRutaFiltro((prev) => {
      if (!prev) return prev;
      const esUrbana = prev.includes('URBANO');
      return (tipoRuta === 'URBANO') === esUrbana ? prev : '';
    });
  }, [tipoRuta]);

  const paginaActual = Math.floor(skip / LIMIT) + 1;
  const paginas = Math.max(1, Math.ceil(total / LIMIT));
  const irAPagina = (n: number) => {
    const nuevoSkip = Math.min(Math.max(0, (n - 1) * LIMIT), (paginas - 1) * LIMIT);
    setSkip(nuevoSkip);
    cargarPedidos(nuevoSkip);
  };

  const etiquetaMes = (() => {
    try { return format(new Date(`${mes}-01T12:00:00`), 'MMMM yyyy', { locale: es }); }
    catch { return mes; }
  })();

  const cambiarMes = (delta: number) => {
    const d = new Date(`${mes}-01T12:00:00`);
    d.setMonth(d.getMonth() + delta);
    setMes(format(d, 'yyyy-MM'));
    setIdCarga(0); // la selección de carga es por mes
  };

  // Datos para gráficos
  const dataCedi = (resumen?.por_cedi || []).map((c) => ({
    cedi: nombreCedi(c.cedi),
    'En ruta': c.en_ruta,
    'Fuera de ruta': c.fuera_de_ruta_logica,
    'Sin ruta': c.sin_ruta_mapeada,
    'Sin planeación': c.sin_planeacion,
  }));
  const dataDelta = (resumen?.distribucion_delta || []).map((d) => ({
    rango: d.rango === '>7' ? '> 7 días' : `${d.rango} días`,
    total: d.total,
  }));
  const dataDiaria = (resumen?.serie_diaria || []).map((s) => ({
    fecha: s.fecha.slice(8, 10), // día
    'pedidos': s.total,
    'fuera de ruta': s.fuera,
  }));

  // % que representan fuera de ruta y sin ruta mapeada sobre el total del mes.
  const pctFuera = resumen && resumen.kpi.total > 0
    ? (resumen.kpi.fuera_de_ruta_logica * 100 / resumen.kpi.total).toFixed(1)
    : '0';
  const pctSinRuta = resumen && resumen.kpi.total > 0
    ? (resumen.kpi.sin_ruta_mapeada * 100 / resumen.kpi.total).toFixed(1)
    : '0';

  // Clic en una leyenda de «Estados por CEDI» → activa/quita el filtro de estado.
  const toggleEstadoDesdeLeyenda = (entry: any) => {
    const estado = LEYENDA_A_ESTADO[entry?.value];
    if (!estado) return;
    setEstadoFiltro((prev) => (prev === estado ? '' : estado));
  };
  // Apaga las series no seleccionadas cuando hay un filtro de estado activo.
  const opacidadSerie = (nombre: string) =>
    estadoFiltro && estadoFiltro !== LEYENDA_A_ESTADO[nombre] ? 0.15 : 1;

  // Exportar el detalle con los filtros actuales (descarga con Bearer).
  const [exportando, setExportando] = useState(false);
  const handleExportar = async () => {
    if (exportando) return;
    setExportando(true);
    try {
      await exportarEjecucionV3Excel({
        mes, ...(idCarga ? { id_carga: idCarga } : {}),
        ...(cediFiltro ? { cedi: cediFiltro } : {}),
        ...(rutaFiltro ? { ruta: rutaFiltro } : {}),
        ...(estadoFiltro ? { estado: estadoFiltro } : {}),
        ...(entregaFiltro ? { entrega: entregaFiltro } : {}),
        ...(tipoRuta ? { tipo_ruta: tipoRuta } : {}),
        ...(q.trim() ? { q: q.trim() } : {}),
      });
    } catch (err: any) {
      Swal.fire('Error', err?.message || 'No se pudo generar el Excel', 'error');
    } finally {
      setExportando(false);
    }
  };

  if (!listo) return null;

  return (
    <div className="EV3-contenedor">
      <HeaderModulo
        titulo="Ejecución V3"
        subtitulo="Pedidos V3 del TMS comparados contra la planeación de rutas FMC · el estado se recalcula contra el tablero vigente"
      />

      <div className="EV3-main">
        {/* ── Barra de filtros ─────────────────────────────────────────── */}
        <div className="EV3-filtros">
          <div className="EV3-filtroGrupo EV3-filtroGrupo--mes">
            <label>Mes</label>
            <div className="EV3-navegaMes">
              <button className="EV3-flecha" onClick={() => cambiarMes(-1)} title="Mes anterior"><FaChevronLeft /></button>
              <span className="EV3-mes">{etiquetaMes}</span>
              <button className="EV3-flecha" onClick={() => cambiarMes(1)} title="Mes siguiente"><FaChevronRight /></button>
            </div>
          </div>

          <div className="EV3-filtroGrupo">
            <label>Tipo de ruta</label>
            <select value={tipoRuta} onChange={(e) => setTipoRuta(e.target.value)} title="Clasifica por la ruta mapeada en el catálogo de divipolas">
              <option value="">TODAS</option>
              <option value="URBANO">Urbano</option>
              <option value="OTRAS">Otras rutas</option>
            </select>
          </div>

          <div className="EV3-filtroGrupo">
            <label>CEDI</label>
            <select value={cediFiltro} onChange={(e) => setCediFiltro(e.target.value)}>
              <option value="">TODOS</option>
              {ordenarCedis(cedisDisponibles).map((c) => (
                <option key={c} value={c}>{nombreCedi(c)}</option>
              ))}
            </select>
          </div>

          <div className="EV3-filtroGrupo">
            <label>Ruta (planeación)</label>
            <select value={rutaFiltro} onChange={(e) => setRutaFiltro(e.target.value)}>
              <option value="">TODAS</option>
              {rutasDisponibles.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </div>

          <div className="EV3-filtroGrupo">
            <label>Estado</label>
            <select value={estadoFiltro} onChange={(e) => setEstadoFiltro(e.target.value)}>
              <option value="">TODOS</option>
              {Object.entries(ESTADOS_V3).map(([k, v]) => <option key={k} value={k}>{v.etiqueta}</option>)}
            </select>
          </div>

          <div className="EV3-filtroGrupo">
            <label>Entrega</label>
            <select value={entregaFiltro} onChange={(e) => setEntregaFiltro(e.target.value)}
              title="Cumplimiento real según la fecha de entrega del TMS">
              <option value="">TODAS</option>
              {Object.entries(ENTREGAS_V3).map(([k, v]) => <option key={k} value={k}>{v.etiqueta}</option>)}
            </select>
          </div>

          <div className="EV3-filtroGrupo EV3-filtroGrupo--buscar">
            <label>Buscar</label>
            <div className="EV3-buscador">
              <FaSearch />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Código, cliente o divipola…"
              />
            </div>
          </div>

          <button
            className="EV3-btnActualizar"
            onClick={() => setModalActualizar(true)}
            disabled={actualizando}
            title="Consultar la API de Siscore y dejar el lote en PostgreSQL (5-7 min)"
          >
            {actualizando
              ? <><FaSync className="EV3-spin" /> Actualizando…</>
              : <><FaSync /> Actualizar V3</>}
          </button>

          <button
            className="EV3-btnExcel"
            onClick={handleExportar}
            disabled={exportando || total === 0}
            title="Descargar el detalle (con los filtros actuales) en Excel"
          >
            {exportando
              ? <><FaFileExcel /> Generando…</>
              : <><FaFileExcel /> Excel</>}
          </button>
        </div>

        {/* ── Migas de filtros activos (patrón DashboardCliente): un chip por
            filtro, clic lo quita; «Limpiar filtros» deja solo el mes. La miga
            de estado también refleja los clics en las leyendas del gráfico. */}
        {(tipoRuta || cediFiltro || rutaFiltro || estadoFiltro || entregaFiltro || q.trim()) && (
          <div className="EV3-filtrosChips">
            {tipoRuta && (
              <button type="button" className="EV3-chipFiltro" onClick={() => setTipoRuta('')}
                title="Quitar el filtro de tipo de ruta">
                <span className="EV3-chipCat">Tipo</span> {tipoRuta === 'URBANO' ? 'Urbano' : 'Otras rutas'} <span className="EV3-chipX">✕</span>
              </button>
            )}
            {cediFiltro && (
              <button type="button" className="EV3-chipFiltro" onClick={() => setCediFiltro('')}
                title={`Quitar el filtro CEDI: ${nombreCedi(cediFiltro)}`}>
                <span className="EV3-chipCat">CEDI</span> {nombreCedi(cediFiltro)} <span className="EV3-chipX">✕</span>
              </button>
            )}
            {rutaFiltro && (
              <button type="button" className="EV3-chipFiltro" onClick={() => setRutaFiltro('')}
                title={`Quitar el filtro Ruta: ${rutaFiltro}`}>
                <span className="EV3-chipCat">Ruta</span> {rutaFiltro} <span className="EV3-chipX">✕</span>
              </button>
            )}
            {estadoFiltro && (
              <button type="button" className="EV3-chipFiltro" onClick={() => setEstadoFiltro('')}
                title={`Quitar el filtro Estado: ${ESTADOS_V3[estadoFiltro]?.etiqueta || estadoFiltro}`}>
                <span className="EV3-chipCat">Estado</span> {ESTADOS_V3[estadoFiltro]?.etiqueta || estadoFiltro} <span className="EV3-chipX">✕</span>
              </button>
            )}
            {entregaFiltro && (
              <button type="button" className="EV3-chipFiltro" onClick={() => setEntregaFiltro('')}
                title={`Quitar el filtro Entrega: ${ENTREGAS_V3[entregaFiltro]?.etiqueta || entregaFiltro}`}>
                <span className="EV3-chipCat">Entrega</span> {ENTREGAS_V3[entregaFiltro]?.etiqueta || entregaFiltro} <span className="EV3-chipX">✕</span>
              </button>
            )}
            {q.trim() && (
              <button type="button" className="EV3-chipFiltro" onClick={() => setQ('')}
                title="Quitar la búsqueda (solo afecta la tabla)">
                <span className="EV3-chipCat">Búsqueda</span> {q.trim().length > 24 ? `${q.trim().slice(0, 23)}…` : q.trim()} <span className="EV3-chipX">✕</span>
              </button>
            )}
            <button type="button" className="EV3-limpiarFiltros"
              onClick={() => { setTipoRuta(''); setCediFiltro(''); setRutaFiltro(''); setEstadoFiltro(''); setEntregaFiltro(''); setQ(''); }}
              title="Quitar todos los filtros (conserva el mes)">
              Limpiar filtros
            </button>
          </div>
        )}

        {resumen?.aviso && <div className="EV3-aviso">{resumen.aviso}</div>}
        {resumen?.carga && (
          <div className="EV3-infoCarga">
            Carga <strong>#{resumen.carga.id}</strong> · {format(new Date(resumen.carga.fecha_carga), 'dd/MM/yyyy HH:mm')}
            {' '}· origen <strong>{resumen.carga.origen}</strong> ({resumen.carga.usuario || '—'})
          </div>
        )}

        {/* ── KPI cards ────────────────────────────────────────────────── */}
        {cargandoResumen && (
          <div className="EV3-kpis">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="EV3-kpi"><div className="EV3-skeleton EV3-skel--kpi" /></div>
            ))}
          </div>
        )}
        {!cargandoResumen && resumen && !resumen.aviso && (
          <div className="EV3-kpis">
            <div className="EV3-kpi EV3-kpi--total">
              <span className="EV3-kpiValor">{resumen.kpi.total.toLocaleString('es-CO')}</span>
              <span className="EV3-kpiLabel">Pedidos del mes</span>
            </div>
            <div className="EV3-kpi EV3-kpi--en-ruta">
              <span className="EV3-kpiValor">{resumen.kpi.pct_en_ruta}%</span>
              <span className="EV3-kpiLabel">En ruta ({resumen.kpi.en_ruta.toLocaleString('es-CO')})</span>
            </div>
            <div className="EV3-kpi EV3-kpi--fuera">
              <span className="EV3-kpiValor">{pctFuera}%</span>
              <span className="EV3-kpiLabel">Fuera de ruta lógica ({resumen.kpi.fuera_de_ruta_logica.toLocaleString('es-CO')})</span>
            </div>
            <div className="EV3-kpi EV3-kpi--sin-ruta">
              <span className="EV3-kpiValor">{pctSinRuta}%</span>
              <span className="EV3-kpiLabel">Sin ruta mapeada ({resumen.kpi.sin_ruta_mapeada.toLocaleString('es-CO')})</span>
            </div>
            <div className="EV3-kpi EV3-kpi--sin-planeacion">
              <span className="EV3-kpiValor">{resumen.kpi.sin_planeacion}</span>
              <span className="EV3-kpiLabel">Sin planeación</span>
            </div>
            <div className="EV3-kpi EV3-kpi--entregado">
              <span className="EV3-kpiValor">{resumen.kpi.pct_entregado ?? 0}%</span>
              <span className="EV3-kpiLabel">
                Entregados ({((resumen.kpi.ent_entregado_a_tiempo ?? 0) + (resumen.kpi.ent_entregado_tarde ?? 0)).toLocaleString('es-CO')} ·{' '}
                {(resumen.kpi.ent_entregado_tarde ?? 0).toLocaleString('es-CO')} tarde)
              </span>
            </div>
            <div className="EV3-kpi EV3-kpi--vencido">
              <span className="EV3-kpiValor">{(resumen.kpi.ent_vencido_sin_entregar ?? 0).toLocaleString('es-CO')}</span>
              <span className="EV3-kpiLabel">
                Vencidos sin entregar ({(resumen.kpi.ent_en_tiempo ?? 0).toLocaleString('es-CO')} en tiempo)
              </span>
            </div>
          </div>
        )}

        {/* ── Gráficos ─────────────────────────────────────────────────── */}
        {cargandoResumen && (
          <div className="EV3-graficos">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="EV3-card"><div className="EV3-skeleton EV3-skel--chart" /></div>
            ))}
          </div>
        )}
        {!cargandoResumen && resumen && !resumen.aviso && (
          <div className="EV3-graficos">
            <div className="EV3-card">
              <h3><FaChartBar /> Estados por CEDI <span className="EV3-leyendaHint">(clic en una leyenda para filtrar)</span></h3>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={dataCedi}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
                  <XAxis dataKey="cedi" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} onClick={toggleEstadoDesdeLeyenda} />
                  <Bar dataKey="En ruta" stackId="a" fill={COLORS.en_ruta} fillOpacity={opacidadSerie('En ruta')} />
                  <Bar dataKey="Fuera de ruta" stackId="a" fill={COLORS.fuera_de_ruta_logica} fillOpacity={opacidadSerie('Fuera de ruta')} />
                  <Bar dataKey="Sin ruta" stackId="a" fill={COLORS.sin_ruta_mapeada} fillOpacity={opacidadSerie('Sin ruta')} />
                  <Bar dataKey="Sin planeación" stackId="a" fill={COLORS.sin_planeacion} fillOpacity={opacidadSerie('Sin planeación')} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="EV3-card">
              <h3><FaChartBar /> Δ días fuera de ruta</h3>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={dataDelta}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
                  <XAxis dataKey="rango" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="total" fill={COLORS.fuera_de_ruta_logica} name="Pedidos" />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="EV3-card">
              <h3><FaChartBar /> Serie diaria: pedidos vs fuera de ruta</h3>
              <ResponsiveContainer width="100%" height={260}>
                <ComposedChart data={dataDiaria}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e0e0e0" />
                  <XAxis dataKey="fecha" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="pedidos" fill="#b0bec5" />
                  <Line type="monotone" dataKey="fuera de ruta" stroke={COLORS.fuera_de_ruta_logica} strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}

        {/* ── Top rutas fuera ──────────────────────────────────────────── */}
        {resumen && (resumen.top_rutas_fuera?.length > 0) && (
          <div className="EV3-card EV3-topRutas">
            <h3><FaTable /> Top rutas fuera de la lógica de planeación</h3>
            <table className="EV3-tablaMini">
              <thead>
                <tr><th>Ruta</th><th>CEDI</th><th>Pedidos fuera</th><th>Δ promedio (días)</th></tr>
              </thead>
              <tbody>
                {resumen.top_rutas_fuera.map((r) => (
                  <tr key={r.ruta}>
                    <td>{r.ruta}</td>
                    <td>{nombreCedi(r.cedi)}</td>
                    <td>{r.total}</td>
                    <td>{r.delta_promedio ?? '— (urbana)'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* ── Tabla de pedidos ─────────────────────────────────────────── */}
        <div className="EV3-card">
          <h3><FaTable /> Pedidos V3 ({total})</h3>
          <div className="EV3-tablaWrap">
            <table className="EV3-tabla">
              <thead>
                <tr>
                  <th>Código</th><th>Cliente</th><th>Ciudad</th><th>Divipola</th><th>Ruta (planeación)</th>
                  <th>CEDI</th><th>F. Ruta</th><th>F. Preferente</th><th>Δ días</th>
                  <th>Estado</th><th>Entrega</th><th>Piezas</th><th>Peso</th><th>Estado TMS</th><th>F. Entrega</th>
                </tr>
              </thead>
              <tbody>
                {cargando && items.length === 0 && Array.from({ length: 6 }).map((_, i) => (
                  <tr key={`skel-${i}`}>
                    <td colSpan={15}><div className="EV3-skeleton EV3-skel--fila" /></td>
                  </tr>
                ))}
                {items.length === 0 && !cargando && (
                  <tr><td colSpan={15} className="EV3-empty">Sin pedidos para los filtros seleccionados</td></tr>
                )}
                {items.map((p) => (
                  <tr key={p.id} className={p.estado === 'FUERA_DE_RUTA_LOGICA' ? 'EV3-fila--fuera' : (p.entrega === 'VENCIDO_SIN_ENTREGAR' ? 'EV3-fila--vencida' : '')}>
                    <td className="EV3-mono">{p.codigo_pedido}</td>
                    <td className="EV3-trunc" title={p.cliente_destino}>{p.cliente_destino}</td>
                    <td className="EV3-trunc" title={p.municipio_destino}>{p.municipio_destino || '—'}</td>
                    <td className="EV3-mono">{p.divipola || '—'}</td>
                    <td>{p.ruta || <span className="EV3-tenue">sin mapear</span>}</td>
                    <td>{nombreCedi(p.cedi)}</td>
                    <td>{fmtFecha(p.fecha_planeada_cercana)}</td>
                    <td>{fmtFecha(p.fecha_preferente)}</td>
                    <td className={p.estado === 'FUERA_DE_RUTA_LOGICA' ? 'EV3-delta' : ''}>
                      {p.delta_dias !== null ? `${p.delta_dias > 0 ? '+' : ''}${p.delta_dias}` : '—'}
                    </td>
                    <td>
                      <span className={`EV3-badge ${ESTADOS_V3[p.estado]?.clase || ''}`}>
                        {ESTADOS_V3[p.estado]?.etiqueta || p.estado}
                      </span>
                    </td>
                    <td>
                      <span className={`EV3-badge ${ENTREGAS_V3[p.entrega]?.clase || ''}`} title={titleEntrega(p)}>
                        {ENTREGAS_V3[p.entrega]?.etiqueta || p.entrega}
                        {p.entrega === 'ENTREGADO_TARDE' && p.dias_entrega ? ` ${p.dias_entrega}d` : ''}
                        {p.entrega === 'VENCIDO_SIN_ENTREGAR' && p.dias_entrega ? ` ${p.dias_entrega}d` : ''}
                        {p.entrega === 'EN_TIEMPO' && p.dias_entrega !== null ? ` ${p.dias_entrega}d` : ''}
                      </span>
                    </td>
                    <td>{p.piezas ?? '—'}</td>
                    <td>{p.peso_real !== null && p.peso_real !== undefined ? Number(p.peso_real).toLocaleString('es-CO') : '—'}</td>
                    <td className="EV3-trunc" title={p.estado_pedido}>{p.estado_pedido || '—'}</td>
                    <td className={p.fecha_entrega && p.fecha_preferente && p.fecha_entrega > p.fecha_preferente ? 'EV3-tarde' : ''}>
                      {fmtFecha(p.fecha_entrega)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {paginas > 1 && (
            <div className="EV3-pagination">
              <button className="EV3-pageBtn" disabled={paginaActual <= 1} onClick={() => irAPagina(1)}>«</button>
              <button className="EV3-pageBtn" disabled={paginaActual <= 1} onClick={() => irAPagina(paginaActual - 1)}>‹</button>
              <span className="EV3-pageInfo">Página {paginaActual} de {paginas} · {total} pedidos</span>
              <button className="EV3-pageBtn" disabled={paginaActual >= paginas} onClick={() => irAPagina(paginaActual + 1)}>›</button>
              <button className="EV3-pageBtn" disabled={paginaActual >= paginas} onClick={() => irAPagina(paginas)}>»</button>
            </div>
          )}
        </div>
      </div>

      {/* ── Modal Actualizar V3 desde Siscore (mismo flujo de GestionPedidosV3) ── */}
      {modalActualizar && (
        <div className="EV3-modalOverlay" onClick={() => !actualizando && setModalActualizar(false)}>
          <div className="EV3-modal" onClick={(e) => e.stopPropagation()}>
            <div className="EV3-modalHeader">
              <h2>Actualizar Pedidos V3 desde Siscore</h2>
              {!actualizando && (
                <button className="EV3-closeBtn" onClick={() => setModalActualizar(false)}>×</button>
              )}
            </div>
            <div className="EV3-modalBody">
              {actualizando ? (
                <div className="EV3-progreso">
                  <div className="EV3-spinner" />
                  <div className="EV3-progresoStage">{progresoV3?.message || 'Iniciando conexión con la API de Siscore…'}</div>
                  {progresoV3?.stage === 'processing' && progresoV3.total ? (
                    <div className="EV3-progresoStats">
                      {progresoV3.processed || 0} / {progresoV3.total} registros
                      {progresoV3.inserted !== undefined && ` · insertados: ${progresoV3.inserted}`}
                    </div>
                  ) : null}
                  <div className="EV3-progresoNota">El WS de Siscore tarda 5–7 minutos; no cierre esta ventana.</div>
                </div>
              ) : (
                <div className="EV3-modalInfo">
                  <p>Se actualizarán los pedidos V3 consumiendo directamente del API de Siscore.</p>
                  <p><strong>Rango:</strong> día 1 de hace 2 meses hasta hoy</p>
                  <p><strong>Filtros:</strong> solo fecha preferente del mes actual · sin clientes institucionales</p>
                  <p>Al terminar, el lote queda registrado en <strong>PostgreSQL</strong> y el dashboard se recarga solo.</p>
                </div>
              )}
            </div>
            {!actualizando && (
              <div className="EV3-modalFooter">
                <button className="EV3-pageBtn" onClick={() => setModalActualizar(false)}>Cancelar</button>
                <button className="EV3-btnActualizar" onClick={handleActualizarV3}>
                  <FaSync /> Actualizar
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default FmcEjecucionV3P;
