'use client';
import { Fragment, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import {
  FaMapMarkerAlt, FaSearch, FaFileExcel, FaCalendarAlt, FaUndo, FaTimes, FaBan,
  FaChevronRight, FaChevronDown,
} from 'react-icons/fa';
import HeaderModulo from '@/Componentes/HeaderModulo';
import { usoVehiculoSolicitado, badgeUsoVehiculo, cumpleFiltroUsoVehiculo } from '@/Funciones/usoVehiculoSolicitado';
import { compararValorColumna } from '@/Funciones/ordenTabla';
import { trackAccion } from '@/Funciones/telemetriaApp';
import logo from '@/Imagenes/albatros.png';
import Swal from 'sweetalert2';
import './estilos.css';
import { hogarPorPerfil } from '@/Funciones/hogarPorPerfil';

interface HistoricoDoc {
  _id: string;
  planilla: string;
  consecutivo: string;
  pedido_vulcano: string;
  regional: string;
  piezas: number;
  peso_real: number;
  ruta: string;
  tipo_vehiculo: string;
  municipio_destino: string;
  cliente_origen: string;
  codigo_pedido: string;
  total_solicitado: number;
  tarifa_calculada: number;
  tarifa_base: number;
  diferencia: number;
  estado: string;
  fecha_preaprobado: string;
  fecha_creacion: string;
  fecha_movimiento_historico: string;
  placa: string;
  tipo_veh_sicetac: string;
  peso_sicetac: number;
  requiere_descargue: number;
  punto_adicional: number;
  desvio: number;
  aforo: number;
  cantidad_pedidos: number;
  cantidad_destinos: number;
  causal: string;
  ahorro?: number;
  observacion?: string;
  // (2026-12-09) Cajas de FRESENIUS MEDICAL CARE × tarifa vigente al guardarlo
  // (VALOR_CAJA_MEDICAL en el backend). Los históricos previos no lo traen.
  valor_planeado_medical?: number | null;
  [key: string]: any;
}

const COLS = 31;

// Parseo tolerante a formato es-CO ("$1.234,56" -> 1234.56) y a números puros.
const parseNumeroTolerante = (v: any): number => {
  if (typeof v === 'number') return v;
  if (v === null || v === undefined) return 0;
  const s = String(v).replace(/[^0-9,.]/g, '').replace(/\./g, '').replace(',', '.');
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
};

// Sub-tabla de pedidos del modal de detalle. Aplana registros_detalle; si el documento
// es una fusión, toma los detalles de cada planilla original y añade la columna "Planilla".
const DetallePedidosModal: React.FC<{ doc: HistoricoDoc }> = ({ doc }) => {
  const esFusionada = !!doc.fusion_info?.es_fusionada;
  const filas: { reg: any; origen: string | null }[] = [];
  if (esFusionada) {
    (doc.fusion_info?.datos_originales || []).forEach((orig: any) => {
      (orig.registros_detalle || []).forEach((reg: any) => filas.push({ reg, origen: orig.planilla }));
    });
  } else {
    (doc.registros_detalle || []).forEach((reg: any) => filas.push({ reg, origen: null }));
  }

  if (!filas.length) {
    return <div className="HP-modalEmpty">Sin detalle de pedidos.</div>;
  }
  const totalPiezas = filas.reduce((acc, f) => acc + parseNumeroTolerante(f.reg['Piezas']), 0);
  const totalPeso = filas.reduce((acc, f) => acc + parseNumeroTolerante(f.reg['Peso Real']), 0);
  const colSpanTotales = esFusionada ? 5 : 4;

  return (
    <div className="HP-subTableWrap">
      <table className="HP-subTable">
        <thead>
          <tr>
            <th style={{ width: '32px' }}>#</th>
            {esFusionada && <th>Planilla</th>}
            <th>Código Pedido / Guía</th>
            <th>Nombre</th>
            <th>Municipio</th>
            <th style={{ textAlign: 'right' }}>Piezas</th>
            <th style={{ textAlign: 'right' }}>Peso Real</th>
          </tr>
        </thead>
        <tbody>
          {filas.map((f, i) => (
            <tr key={i}>
              <td style={{ color: '#94a3b8' }}>{i + 1}</td>
              {esFusionada && <td style={{ fontFamily: 'monospace', color: '#475569' }}>{f.origen}</td>}
              <td style={{ fontFamily: 'monospace' }}>{f.reg['Codigo Pedido'] || f.reg['Guia'] || '-'}</td>
              <td>{f.reg['Nombre'] || '-'}</td>
              <td>{f.reg['Municipio Destino'] || '-'}</td>
              <td style={{ textAlign: 'right' }}>{f.reg['Piezas'] ?? '-'}</td>
              <td style={{ textAlign: 'right' }}>{f.reg['Peso Real'] ?? '-'}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={colSpanTotales} style={{ textAlign: 'right' }}>Totales ({filas.length} pedidos)</td>
            <td style={{ textAlign: 'right' }}>{totalPiezas.toLocaleString('es-CO')}</td>
            <td style={{ textAlign: 'right' }}>{totalPeso.toLocaleString('es-CO', { maximumFractionDigits: 2 })}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
};

// Sub-tabla que se despliega al expandir una planilla con el botón ">" (igual que en
// SolicitudVehiculos): detalle por guía AGRUPADO POR CLIENTE con subtotales de piezas/peso.
// El cliente de cada fila es el de la propia guía (Entidad del Excel de Siscore,
// 'Cliente Origen'); si la guía no lo trae, cae al cliente_origen de su planilla/original.
// En fusiones, cada fila muestra además de qué planilla original viene.
const DetallePlanillaExpandida: React.FC<{ doc: HistoricoDoc }> = ({ doc }) => {
  const esFusionada = !!doc.fusion_info?.es_fusionada;
  const SIN_CLIENTE = 'Sin cliente';

  const filas: { cliente: string; planilla: string | null; reg: any }[] = [];
  if (esFusionada) {
    (doc.fusion_info?.datos_originales || []).forEach((orig: any) => {
      const cliBase = orig.cliente_origen && orig.cliente_origen !== '-' ? orig.cliente_origen : SIN_CLIENTE;
      (orig.registros_detalle || []).forEach((reg: any) => {
        const cliGuia = reg['Cliente Origen'];
        filas.push({ cliente: cliGuia && cliGuia !== '-' ? cliGuia : cliBase, planilla: orig.planilla, reg });
      });
    });
  } else {
    const cliBase = doc.cliente_origen && doc.cliente_origen !== '-' ? doc.cliente_origen : SIN_CLIENTE;
    (doc.registros_detalle || []).forEach((reg: any) => {
      const cliGuia = reg['Cliente Origen'];
      filas.push({ cliente: cliGuia && cliGuia !== '-' ? cliGuia : cliBase, planilla: null, reg });
    });
  }

  if (!filas.length) {
    return (
      <div style={{ padding: '8px 12px', color: '#666', fontSize: '0.85rem' }}>
        Sin detalle de pedidos disponible para esta planilla.
      </div>
    );
  }

  // Agrupar por cliente preservando el orden de aparición (estilo tabla dinámica).
  const grupos: { cliente: string; filas: typeof filas; piezas: number; peso: number }[] = [];
  const indiceGrupo: Record<string, number> = {};
  filas.forEach((f) => {
    if (!(f.cliente in indiceGrupo)) {
      indiceGrupo[f.cliente] = grupos.length;
      grupos.push({ cliente: f.cliente, filas: [], piezas: 0, peso: 0 });
    }
    const g = grupos[indiceGrupo[f.cliente]];
    g.filas.push(f);
    g.piezas += parseNumeroTolerante(f.reg['Piezas']);
    g.peso += parseNumeroTolerante(f.reg['Peso Real']);
  });

  const totalPiezas = grupos.reduce((acc, g) => acc + g.piezas, 0);
  const totalPeso = grupos.reduce((acc, g) => acc + g.peso, 0);
  const numColumnas = esFusionada ? 7 : 6;
  const colSpanIzq = numColumnas - 2;
  let contador = 0;

  return (
    <div style={{ padding: '4px 8px' }}>
      <div style={{ maxHeight: '360px', overflowY: 'auto' }}>
        <table className="HP-subTable">
          <thead>
            <tr>
              <th style={{ width: '32px' }}>#</th>
              {esFusionada && <th>Planilla</th>}
              <th>Código Pedido / Guía</th>
              <th>Nombre</th>
              <th>Municipio</th>
              <th style={{ textAlign: 'right' }}>Piezas</th>
              <th style={{ textAlign: 'right' }}>Peso Real</th>
            </tr>
          </thead>
          <tbody>
            {grupos.map((g) => (
              <Fragment key={g.cliente}>
                {/* Cabecera del grupo: nombre del cliente + piezas/peso del grupo */}
                <tr style={{ background: '#f0fdfa' }}>
                  <td colSpan={colSpanIzq} style={{ padding: '6px 10px', color: '#004d40', fontWeight: 700 }}>
                    ▾ {g.cliente}
                  </td>
                  <td colSpan={2} style={{ padding: '6px 10px', textAlign: 'right', color: '#005f56', fontWeight: 600, fontSize: '0.8rem' }}>
                    {g.piezas.toLocaleString('es-CO')} pz · {g.peso.toLocaleString('es-CO', { maximumFractionDigits: 2 })} kg
                  </td>
                </tr>
                {g.filas.map((f) => {
                  contador += 1;
                  return (
                    <tr key={`${g.cliente}-${contador}`}>
                      <td style={{ color: '#94a3b8' }}>{contador}</td>
                      {esFusionada && <td style={{ fontFamily: 'monospace', color: '#475569' }}>{f.planilla || '-'}</td>}
                      <td style={{ fontFamily: 'monospace' }}>{f.reg['Codigo Pedido'] || f.reg['Guia'] || '-'}</td>
                      <td>{f.reg['Nombre'] || '-'}</td>
                      <td>{f.reg['Municipio Destino'] || '-'}</td>
                      <td style={{ textAlign: 'right' }}>{f.reg['Piezas'] ?? '-'}</td>
                      <td style={{ textAlign: 'right' }}>{f.reg['Peso Real'] ?? '-'}</td>
                    </tr>
                  );
                })}
                {/* Subtotal del grupo */}
                <tr style={{ background: '#f8fafc' }}>
                  <td colSpan={colSpanIzq} style={{ padding: '4px 10px', textAlign: 'right', color: '#64748b', fontStyle: 'italic', fontSize: '0.8rem' }}>
                    Subtotal {g.cliente}
                  </td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: '#475569' }}>{g.piezas.toLocaleString('es-CO')}</td>
                  <td style={{ textAlign: 'right', fontWeight: 600, color: '#475569' }}>{g.peso.toLocaleString('es-CO', { maximumFractionDigits: 2 })}</td>
                </tr>
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr style={{ borderTop: '2px solid #cbd5e1' }}>
              <td colSpan={colSpanIzq} style={{ padding: '6px 10px', textAlign: 'right', fontWeight: 700, color: '#004d40' }}>
                TOTAL ({filas.length} pedidos)
              </td>
              <td style={{ textAlign: 'right', fontWeight: 700, color: '#004d40' }}>{totalPiezas.toLocaleString('es-CO')}</td>
              <td style={{ textAlign: 'right', fontWeight: 700, color: '#004d40' }}>{totalPeso.toLocaleString('es-CO', { maximumFractionDigits: 2 })}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};

const HistoricoPedidosP: React.FC = () => {
  const router = useRouter();
  const [perfil, setPerfil] = useState('');
  const [centroDistribucion, setCentroDistribucion] = useState('');
  const [planillas, setPlanillas] = useState<HistoricoDoc[]>([]);
  const [cargando, setCargando] = useState(true);
  const [busqueda, setBusqueda] = useState('');
  const [regionalSeleccionada, setRegionalSeleccionada] = useState('');

  // "Hoy" en zona Colombia (America/Bogota). Antes se usaba new Date().toISOString(),
  // que devuelve la fecha UTC: a partir de las 7 pm Colombia (00:00 UTC) saltaba al día
  // siguiente y ocultaba los pedidos de hoy.
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const [fechaInicio, setFechaInicio] = useState(hoy);
  const [fechaFin, setFechaFin] = useState(hoy);
  // Filtro de % de uso ('' todos, 'lt30', 'lt80', 'gte80'): se aplica al Buscar.
  const [filtroUso, setFiltroUso] = useState('');
  // Columna de orden activa: {campo, dir} | null (null = orden del servidor).
  const [orden, setOrden] = useState<{ campo: string; dir: 'asc' | 'desc' } | null>(null);
  const [descargando, setDescargando] = useState(false);
  // Documento del histórico cuyo detalle se muestra en el modal (al clic en el consecutivo).
  const [modalDoc, setModalDoc] = useState<HistoricoDoc | null>(null);
  // Planillas con la fila de detalle (clientes/pedidos) expandida con el botón ">" (clave: _id).
  const [expandidas, setExpandidas] = useState<Record<string, boolean>>({});

  // Mapa {USUARIO: nombre} para mostrar el NOMBRE de las personas (no usernames) en la
  // trazabilidad. Se consulta una vez al montar; si falla, quedan los campos *_nombre
  // del backend y, como último recurso, el username.
  const [nombresUsuarios, setNombresUsuarios] = useState<Record<string, string>>({});
  useEffect(() => {
    const API = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://127.0.0.1:8000';
    fetch(`${API}/siscore/nombres-usuarios`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d && typeof d === 'object') setNombresUsuarios(d); })
      .catch(() => { /* sin conexión: queda el fallback *_nombre / username */ });
  }, []);
  // Resuelve username → nombre de la persona (case-insensitive); si no está en el
  // mapa devuelve el valor tal cual (ya puede ser un nombre o un username desconocido).
  const nombrePersona = (username?: string | null): string => {
    const u = (username || '').trim();
    if (!u) return '-';
    return nombresUsuarios[u.toUpperCase()] || u;
  };

  const toggleExpand = (id: string) =>
    setExpandidas(prev => ({ ...prev, [id]: !prev[id] }));

  // Cerrar el modal con la tecla Escape.
  useEffect(() => {
    if (!modalDoc) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setModalDoc(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [modalDoc]);

  useEffect(() => {
    const perfilCookie = document.cookie.match(/(^| )perfilPedidosCookie=([^;]+)/)?.[2] || '';
    const regionalCookie = document.cookie.match(/(^| )regionalPedidosCookie=([^;]+)/)?.[2] || '';

    if (!perfilCookie) { router.replace('/LoginUsuario'); return; }
    // (2026-11-30) Perfil ADICIONAL VISUALIZADOR (por-USUARIO): el usuario con
    // otro perfil principal (p. ej. FINANCIERO) entra AQUÍ en modo VISUALIZADOR
    // — solo lectura, mismo tratamiento que el perfil principal de ese nombre.
    let perfilEfectivo = perfilCookie;
    if (!['ADMIN', 'ANALISTA', 'CONTROL', 'COORDINADOR', 'OPERATIVO', 'VISUALIZADOR'].includes(perfilCookie)) {
      let adicional = false;
      try {
        const info = document.cookie.match(/(^| )usuarioInfoPedidosCookie=([^;]+)/)?.[2];
        const parseado = info ? (JSON.parse(decodeURIComponent(info)) as { perfiles_adicionales?: string[] }) : null;
        adicional = (parseado?.perfiles_adicionales || []).map(p => p.toUpperCase()).includes('VISUALIZADOR');
      } catch { /* sin info */ }
      if (!adicional) { router.replace(hogarPorPerfil()); return; }
      perfilEfectivo = 'VISUALIZADOR';
    }

    setPerfil(perfilEfectivo);

    const CEDI_MAP: Record<string, string> = { 'CO04': 'BARRANQUILLA', 'CO05': 'CALI', 'CO06': 'BUCARAMANGA', 'CO07': 'FUNZA', 'CO09': 'MEDELLIN' };
    if (regionalCookie.startsWith('CO')) {
      setCentroDistribucion(CEDI_MAP[regionalCookie] || regionalCookie);
    } else {
      setCentroDistribucion(regionalCookie);
    }

    cargarHistorico(hoy, hoy, perfilEfectivo, regionalCookie.startsWith('CO') ? CEDI_MAP[regionalCookie] || regionalCookie : regionalCookie);
  }, [router]);

  const cargarHistorico = async (fInicio: string, fFin: string, perfilVal?: string, centroVal?: string, regionalVal?: string, usoVal?: string) => {
    setCargando(true);
    try {
      const API = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://127.0.0.1:8000';
      const params = new URLSearchParams({ fecha_inicio: fInicio, fecha_fin: fFin });
      if (perfilVal) params.set('perfil', perfilVal);
      if (centroVal) params.set('centro_distribucion', centroVal);
      if (regionalVal) params.set('regional', regionalVal);

      const response = await fetch(`${API}/siscore/historico?${params}`);
      if (response.ok) {
        const data = await response.json();
        // El filtro de % de uso se aplica aquí (lado cliente) para que solo
        // tome efecto al presionar Buscar, igual que los demás filtros.
        const docs: HistoricoDoc[] = data.planillas || [];
        setPlanillas(usoVal
          ? docs.filter(p => cumpleFiltroUsoVehiculo(usoVehiculoSolicitado(p.peso_real, p.tipo_veh_sicetac, p.tipo_vehiculo), usoVal))
          : docs);
      }
    } catch (error) {
      console.error('Error al cargar historico:', error);
    } finally {
      setCargando(false);
    }
  };

  const handleBuscar = () => {
    cargarHistorico(fechaInicio, fechaFin, perfil, centroDistribucion, regionalSeleccionada, filtroUso);
  };

  const handleDescargarExcel = async () => {
    if (planillas.length === 0) {
      Swal.fire('Info', 'No hay datos para descargar', 'info');
      return;
    }

    trackAccion('export_excel', { origen: 'historico_pedidos' });
    setDescargando(true);
    try {
      Swal.fire({ title: 'Generando Excel...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

      const API = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://127.0.0.1:8000';
      const response = await fetch(`${API}/siscore/historico/exportar-excel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fecha_inicio: fechaInicio,
          fecha_fin: fechaFin,
          perfil,
          centro_distribucion: centroDistribucion,
          regional: regionalSeleccionada || null,
          busqueda: busqueda || null
        })
      });

      if (!response.ok) throw new Error('Error al generar Excel');

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `historico_${fechaInicio}_${fechaFin}.xlsx`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      Swal.fire('✅ Éxito', 'Excel generado exitosamente', 'success');
    } catch (error) {
      Swal.fire('Error', 'Error al generar el Excel', 'error');
    } finally {
      setDescargando(false);
    }
  };

  // ADMIN y ANALISTA: devuelve una planilla del histórico a SolicitudVehiculos.
  // Quita el pedido Vulcano y la deja en APROBADO (operación inversa a asignar pedido).
  const handleDevolverASolicitud = async (p: HistoricoDoc) => {
    const result = await Swal.fire({
      title: '¿Devolver a SolicitudVehiculos?',
      html: `<div style="text-align:left;font-size:0.9rem;line-height:1.6">
        <p>Planilla: <b>${p.planilla}</b></p>
        <p>Consecutivo: <b>${p.consecutivo || '-'}</b></p>
        <p>Pedido Vulcano actual: <b>${p.pedido_vulcano || '-'}</b></p>
        <p style="margin-top:10px;color:#b45309">Se quitará el pedido Vulcano y la planilla volverá a
        SolicitudVehiculos en estado <b>APROBADO</b>.</p>
      </div>`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#d97706',
      cancelButtonColor: '#6b7280',
      confirmButtonText: 'Sí, devolver',
      cancelButtonText: 'Cancelar',
      input: 'text',
      inputPlaceholder: 'Motivo del retroceso (opcional)',
      inputAttributes: { maxlength: '200' },
    });

    if (!result.isConfirmed) return;

    try {
      Swal.fire({ title: 'Devolviendo...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

      const API = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://127.0.0.1:8000';
      const usuario = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/)?.[2] || 'admin';
      const response = await fetch(`${API}/siscore/retroceder-a-solicitud`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planilla: p.planilla,
          usuario,
          motivo: (result.value as string) || null,
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setPlanillas(prev => prev.filter(x => x._id !== p._id));
        Swal.fire('✅ Devuelta', data.mensaje || `Planilla ${p.planilla} devuelta a SolicitudVehiculos`, 'success');
      } else {
        Swal.fire('Error', data.detail || 'No se pudo devolver la planilla', 'error');
      }
    } catch (error) {
      Swal.fire('Error', 'Error de conexión al devolver la planilla', 'error');
    }
  };

  const handleAnularPlanilla = async (p: HistoricoDoc) => {
    const result = await Swal.fire({
      title: '¿Anular planilla?',
      html: `<div style="text-align:left;font-size:0.9rem;line-height:1.6">
        <p>Planilla: <b>${p.planilla}</b></p>
        <p>Consecutivo: <b>${p.consecutivo || '-'}</b></p>
        <p>Pedido Vulcano actual: <b>${p.pedido_vulcano || '-'}</b></p>
        <p style="margin-top:10px;color:#b91c1c">La planilla se <b>anulará definitivamente</b> y se moverá a
        <b> Pedidos Anulados</b>. Esta acción es permanente y queda registrada con el causal y el usuario.</p>
      </div>`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#dc2626',
      cancelButtonColor: '#6b7280',
      confirmButtonText: 'Sí, anular',
      cancelButtonText: 'Cancelar',
      input: 'textarea',
      inputPlaceholder: 'Causal de la anulación (obligatorio)',
      inputAttributes: { maxlength: '300' },
      inputValidator: (v) => (!v || !v.trim()) && 'Debes ingresar un causal para anular la planilla',
    });

    if (!result.isConfirmed) return;

    try {
      Swal.fire({ title: 'Anulando...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

      const API = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://127.0.0.1:8000';
      const usuario = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/)?.[2] || 'admin';
      const response = await fetch(`${API}/siscore/anular-planilla`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planilla: p.planilla,
          usuario,
          causal: (result.value as string).trim(),
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        setPlanillas(prev => prev.filter(x => x._id !== p._id));
        Swal.fire('✅ Anulada', data.mensaje || `Planilla ${p.planilla} anulada`, 'success');
      } else {
        Swal.fire('Error', data.detail || 'No se pudo anular la planilla', 'error');
      }
    } catch (error) {
      Swal.fire('Error', 'Error de conexión al anular la planilla', 'error');
    }
  };

  const planillasFiltradas = planillas.filter(p =>
    (p.consecutivo || '').toLowerCase().includes(busqueda.toLowerCase()) ||
    (p.planilla || '').toLowerCase().includes(busqueda.toLowerCase()) ||
    (p.pedido_vulcano || '').toLowerCase().includes(busqueda.toLowerCase()) ||
    (p.ruta || '').toLowerCase().includes(busqueda.toLowerCase()) ||
    (p.municipio_destino || '').toLowerCase().includes(busqueda.toLowerCase()) ||
    (p.regional || '').toLowerCase().includes(busqueda.toLowerCase())
  );

  // ── Orden por columna (clic en el título, como el filtro de Excel) ────────
  // asc → desc → orden original. Nulos/vacíos siempre al final.
  const valorOrden = (p: HistoricoDoc, campo: string): string | number | null => {
    switch (campo) {
      case 'consecutivo': return p.consecutivo || '';
      case 'planilla': return p.planilla || '';
      case 'pedido': return p.pedido_vulcano || '';
      case 'fecha': return p.fecha_preaprobado || p.fecha_creacion || '';
      case 'uso': return usoVehiculoSolicitado(p.peso_real, p.tipo_veh_sicetac, p.tipo_vehiculo);
      case 'estado': return p.estado || '';
      case 'total': return fmtVal(p.total_solicitado);
      case 'diferencia': return p.diferencia !== undefined && p.diferencia !== null
        ? fmtVal(p.diferencia)
        : fmtVal(p.total_solicitado) - fmtVal(p.tarifa_calculada);
      case 'vl_medical': return p.valor_planeado_medical ?? null;
      case 'regional': return p.regional || '';
      case 'placa': return p.placa || '';
      case 'piezas': return fmtVal(p.piezas);
      case 'peso': return fmtVal(p.peso_real);
      case 'peso_sic': return fmtVal(p.peso_sicetac ?? p.peso_real);
      case 'cant_pedidos': return fmtVal(p.cantidad_pedidos);
      case 'ruta': return p.ruta || '';
      case 'tipo': return p.tipo_vehiculo || '';
      case 'tipo_sic': return p.tipo_veh_sicetac || '';
      case 'flete_teo': return fmtVal(p.tarifa_calculada);
      case 'flete_sol': return fmtVal(p.tarifa_base || p.tarifa_calculada);
      case 'descargue': return fmtVal(p.requiere_descargue as any);
      case 'pto': return fmtVal(p.punto_adicional as any);
      case 'desvio': return fmtVal(p.desvio as any);
      case 'aforo': return fmtVal(p.aforo);
      case 'municipio': return p.municipio_destino || '';
      case 'cliente': return p.cliente_origen || '';
      case 'cant_destinos': return fmtVal(p.cantidad_destinos);
      case 'codigo': return p.codigo_pedido || '';
      case 'causal': return p.causal || '';
      case 'ahorro': return p.ahorro ?? null;
      case 'observacion': return p.observacion || '';
      default: return null;
    }
  };

  const planillasOrdenadas = orden
    ? [...planillasFiltradas].sort((x, y) => {
        const va = valorOrden(x, orden.campo);
        const vb = valorOrden(y, orden.campo);
        if (va == null || vb == null) return compararValorColumna(va, vb);
        const c = compararValorColumna(va, vb);
        return orden.dir === 'asc' ? c : -c;
      })
    : planillasFiltradas;

  const toggleOrden = (campo: string) =>
    setOrden(o => (o?.campo !== campo ? { campo, dir: 'asc' } : o.dir === 'asc' ? { campo, dir: 'desc' } : null));

  const flechaOrden = (campo: string) => (orden?.campo === campo ? (orden.dir === 'asc' ? ' ▲' : ' ▼') : '');

  const thOrden = (campo: string, etiqueta: string, title?: string) => (
    <th
      onClick={() => toggleOrden(campo)}
      style={{ cursor: 'pointer', userSelect: 'none' }}
      title={title || 'Clic para ordenar (ascendente/descendente)'}
    >
      {etiqueta}{flechaOrden(campo)}
    </th>
  );

  const formatDate = (val: any) => {
    if (!val) return '-';
    // FastAPI + pymongo (tz_aware=False) devuelven las fechas Mongo como ISO SIN zona hororia
    // (p.ej. '2026-06-25T21:28:43.718000'). El servidor corre en UTC, así que ese valor es UTC.
    // Si no se marca como UTC, new Date() lo interpreta como hora LOCAL del navegador y la
    // conversión a Colombia queda mal (mostraba 21:28 en vez de 16:28). Por eso añadimos 'Z'
    // cuando el string no trae offset, y luego formateamos a America/Bogota (UTC-5).
    let s: string;
    if (val instanceof Date) {
      s = val.toISOString();
    } else {
      s = String(val).trim();
      if (s && !/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
    }
    const d = new Date(s);
    if (isNaN(d.getTime())) return String(val);
    const partes = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(d);
    const g = (t: string) => partes.find(p => p.type === t)?.value ?? '00';
    return `${g('day')}-${g('month')}-${g('year')} ${g('hour')}:${g('minute')}`;
  };

  const fmtVal = (val: any): number => {
    if (typeof val === 'number') return val;
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const fmtRecargo = (val: any, fallbackIfTrue: number): string => {
    if (typeof val === 'number') return `$${val.toLocaleString('es-CO')}`;
    if (val === true || val === 'SI') return `$${fallbackIfTrue.toLocaleString('es-CO')}`;
    return '$0';
  };

  // Par etiqueta/valor para el grid de detalle del modal. `alerta` pinta el cuadro
  // en rojo (se usa para la Diferencia cuando es superior a cero).
  const Campo = (label: string, valor: any, alerta = false) => (
    <div className={`HP-modalField${alerta ? ' HP-modalFieldAlerta' : ''}`}>
      <span className="HP-modalLabel">{label}</span>
      <span className="HP-modalValue">{valor === undefined || valor === null || valor === '' ? '-' : valor}</span>
    </div>
  );

  // Detalle legible de una entrada del historial_cambios: UN CAMBIO POR LÍNEA
  // (campo: anterior → nuevo) + causal, motivo de devolución y observación de
  // aprobación en líneas propias. Cada línea parte el texto dentro de su ancho.
  const DetalleCambio = ({ h }: { h: any }) => {
    const campos = Array.isArray(h?.campos_modificados) ? h.campos_modificados.filter((c: any) => c?.campo) : [];
    const vacio = (v: any) => (v === '' || v === undefined || v === null ? 'vacío' : String(v));
    return (
      <div className="HP-cambioLineas">
        {campos.map((c: any, i: number) => (
          <div key={i} className="HP-cambioLinea">
            <span className="HP-cambioCampo">{c.campo}</span>
            {': '}
            <span>{vacio(c.valor_anterior)}</span>
            {' → '}
            <span className="HP-cambioValNuevo">{vacio(c.valor_nuevo)}</span>
          </div>
        ))}
        {h?.causal && <div className="HP-cambioLinea HP-cambioMeta">Causal: {h.causal}</div>}
        {h?.motivo && <div className="HP-cambioLinea HP-cambioMeta HP-cambioMotivo">Motivo: {h.motivo}</div>}
        {h?.observacion_aprobacion && (
          <div className="HP-cambioLinea HP-cambioMeta HP-cambioObs">Observación: {h.observacion_aprobacion}</div>
        )}
        {campos.length === 0 && !h?.causal && !h?.motivo && !h?.observacion_aprobacion && '-'}
      </div>
    );
  };

  return (
    <div className="HP-layout">
      <HeaderModulo titulo="Historial de Pedidos" />

      <main className="HP-main">
        <div className="HP-header">
          <h1 className="HP-title">Historial de Pedidos</h1>
          <span className="HP-subtitle">{planillas.length} registro{planillas.length !== 1 ? 's' : ''} encontrado{planillas.length !== 1 ? 's' : ''}</span>
        </div>

        {/* Filtros */}
        <div className="HP-filtros">
          <div className="HP-filtroGroup">
            <FaCalendarAlt className="HP-filtroIcon" />
            <label>Desde</label>
            <input type="date" className="HP-dateInput" value={fechaInicio} onChange={e => setFechaInicio(e.target.value)} />
            <label>Hasta</label>
            <input type="date" className="HP-dateInput" value={fechaFin} onChange={e => setFechaFin(e.target.value)} />
            {['ADMIN', 'ANALISTA', 'COORDINADOR', 'CONTROL', 'VISUALIZADOR'].includes(perfil) && (
              <select
                className="HP-dateInput"
                style={{ minWidth: '150px' }}
                value={regionalSeleccionada}
                onChange={e => setRegionalSeleccionada(e.target.value)}
              >
                <option value="">Todas las regionales</option>
                {['JUAN MINA', 'YUMBO', 'BUCARAMANGA', 'FUNZA', 'GIRARDOTA'].map(r => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            )}
            <select
              className="HP-dateInput"
              style={{ minWidth: '130px' }}
              value={filtroUso}
              onChange={e => setFiltroUso(e.target.value)}
              title="% de uso del vehículo — se aplica al presionar Buscar"
            >
              <option value="">% Uso: todos</option>
              <option value="lt30">Uso menor a 30%</option>
              <option value="lt80">Uso menor a 80%</option>
              <option value="gte80">Uso 80% o más</option>
            </select>
            <button className="HP-btn HP-btnPrimary" onClick={handleBuscar}>
              <FaSearch /> Buscar
            </button>
          </div>
          <div className="HP-filtroGroup">
            <div className="HP-searchBox">
              <FaSearch className="HP-searchIcon" />
              <input
                type="text"
                className="HP-searchInput"
                placeholder="Buscar consecutivo, planilla, pedido, ruta..."
                value={busqueda}
                onChange={e => setBusqueda(e.target.value)}
              />
            </div>
            <button className="HP-btn HP-btnExcel" onClick={handleDescargarExcel} disabled={descargando || planillas.length === 0}>
              <FaFileExcel /> {descargando ? 'Descargando...' : 'Descargar Excel'}
            </button>
          </div>
        </div>

        {/* Tabla */}
        {cargando ? (
          <div className="HP-loading">
            <div className="HP-spinner" />
            <span>Cargando historial...</span>
          </div>
        ) : (
          <div className="HP-tableContainer">
            <table className="HP-table">
              <thead>
                <tr>
                  <th style={{ width: '44px' }} title="Ver clientes y pedidos de la planilla"></th>
                  {thOrden('consecutivo', 'Consecutivo')}
                  {thOrden('planilla', 'Planilla')}
                  {thOrden('pedido', 'Pedido Vulcano')}
                  {thOrden('fecha', 'Fecha Preaprobado')}
                  {thOrden('uso', '% Uso', 'Peso real ÷ tope del tipo solicitado')}
                  {thOrden('estado', 'Estado')}
                  {thOrden('total', 'Total Solicitado')}
                  {thOrden('diferencia', 'Diferencia')}
                  {thOrden('vl_medical', 'Vl. Planeado MC', 'Cajas de Fresenius Medical Care que llevaba el vehículo × tarifa vigente al guardarlo')}
                  {thOrden('regional', 'Regional')}
                  {thOrden('placa', 'Placa')}
                  {thOrden('piezas', 'Piezas')}
                  {thOrden('peso', 'Peso Real')}
                  {thOrden('peso_sic', 'Peso SICETAC')}
                  {thOrden('cant_pedidos', 'Cant. Pedidos')}
                  {thOrden('ruta', 'Ruta')}
                  {thOrden('tipo', 'Tipo Vehículo')}
                  {thOrden('tipo_sic', 'Vehículo SICETAC')}
                  {thOrden('flete_teo', 'Flete Teórico')}
                  {thOrden('flete_sol', 'Flete Solicitado')}
                  {thOrden('descargue', 'Descargue')}
                  {thOrden('pto', 'Punto Adic.')}
                  {thOrden('desvio', 'Desvío')}
                  {thOrden('aforo', 'Aforo')}
                  {thOrden('municipio', 'Municipio Principal')}
                  {thOrden('cliente', 'Cliente Origen')}
                  {thOrden('cant_destinos', 'Cant. Destinos')}
                  {thOrden('codigo', 'Código Pedido')}
                  {thOrden('causal', 'Observaciones')}
                  {thOrden('ahorro', 'Ahorro')}
                  {thOrden('observacion', 'Obs. Ahorro')}
                  {['ADMIN', 'ANALISTA'].includes(perfil) && <th>Acciones</th>}
                </tr>
              </thead>
              <tbody>
                {planillasFiltradas.length === 0 ? (
                  <tr>
                    <td colSpan={COLS + 1 + (['ADMIN', 'ANALISTA'].includes(perfil) ? 1 : 0)} className="HP-empty">No se encontraron registros</td>
                  </tr>
                ) : (
                  planillasOrdenadas.map(p => {
                    const totalSolicitado = fmtVal(p.total_solicitado);
                    const fleteTeorico = fmtVal(p.tarifa_calculada);
                    const diferencia = p.diferencia !== undefined && p.diferencia !== null
                      ? fmtVal(p.diferencia)
                      : totalSolicitado - fleteTeorico;
                    const diferenciaColor = diferencia > 0 ? '#b91c1c' : diferencia < 0 ? '#15803d' : '#666';
                    return (
                      <Fragment key={p._id}>
                      <tr>
                        <td style={{ textAlign: 'center' }}>
                          <button
                            onClick={() => toggleExpand(p._id)}
                            className="HP-btnAction"
                            title={expandidas[p._id] ? 'Ocultar clientes y pedidos de la planilla' : 'Ver clientes y pedidos de la planilla'}
                            style={{ background: '#475569' }}
                          >
                            {expandidas[p._id] ? <FaChevronDown /> : <FaChevronRight />}
                          </button>
                        </td>
                        <td className="HP-cellMono" style={{ fontWeight: 700, color: '#004d40' }}>
                          <button
                            className="HP-consecutivoLink"
                            onClick={() => p.consecutivo && setModalDoc(p)}
                            title="Ver detalle de la planilla"
                            disabled={!p.consecutivo}
                          >
                            {p.consecutivo || '-'}
                          </button>
                        </td>
                        <td>{p.planilla}</td>
                        <td style={{ fontWeight: 600, color: '#2563eb' }}>{p.pedido_vulcano || '-'}</td>
                        <td style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'nowrap' }}>{formatDate(p.fecha_preaprobado || p.fecha_creacion)}</td>
                        {/* % de uso: peso real ÷ tope del tipo solicitado (semáforo de costo-operación). */}
                        {(() => {
                          const usoVeh = usoVehiculoSolicitado(p.peso_real, p.tipo_veh_sicetac, p.tipo_vehiculo);
                          return (
                            <td title="Peso real ÷ tope del tipo solicitado">
                              {usoVeh == null ? '—' : (
                                <span style={badgeUsoVehiculo(usoVeh)}>{Math.round(usoVeh)}%</span>
                              )}
                            </td>
                          );
                        })()}
                        <td>
                          <span style={{
                            padding: '2px 8px',
                            borderRadius: '12px',
                            fontSize: '0.7rem',
                            fontWeight: 700,
                            background: p.estado === 'APROBADO' ? '#dcfce7' : p.estado === 'REQUIERE_APROBACION_COORDINADOR' ? '#fef3c7' : p.estado === 'REQUIERE_APROBACION_CONTROL' ? '#fee2e2' : '#e0f2fe',
                            color: p.estado === 'APROBADO' ? '#15803d' : p.estado === 'REQUIERE_APROBACION_COORDINADOR' ? '#b45309' : p.estado === 'REQUIERE_APROBACION_CONTROL' ? '#dc2626' : '#0369a1',
                          }}>
                            {p.estado === 'REQUIERE_APROBACION_COORDINADOR' ? 'COORDINADOR' :
                             p.estado === 'REQUIERE_APROBACION_CONTROL' ? 'CONTROL' :
                             p.estado || 'PREAPROBADO'}
                          </span>
                        </td>
                        <td style={{ fontWeight: 'bold', color: '#005f56', background: '#dcfce7' }}>${totalSolicitado.toLocaleString('es-CO')}</td>
                        <td style={{ fontWeight: 'bold', color: diferenciaColor }}>
                          {diferencia > 0 ? `+$${diferencia.toLocaleString('es-CO')}` : diferencia < 0 ? `-$${Math.abs(diferencia).toLocaleString('es-CO')}` : '$0'}
                        </td>
                        {/* (2026-12-09) Valor planeado Medical congelado al guardar;
                            los históricos previos al cambio muestran '—'. */}
                        <td style={{ fontWeight: 600, color: '#005f56', whiteSpace: 'nowrap' }}>
                          {p.valor_planeado_medical != null ? `$${fmtVal(p.valor_planeado_medical).toLocaleString('es-CO')}` : '—'}
                        </td>
                        <td style={{ fontWeight: 'bold' }}>{p.regional || '-'}</td>
                        <td style={{ fontWeight: 600 }}>{p.placa || 'NA'}</td>
                        <td>{p.piezas || 0}</td>
                        <td>{fmtVal(p.peso_real).toLocaleString('es-CO')}</td>
                        <td>{fmtVal(p.peso_sicetac ?? p.peso_real).toLocaleString('es-CO')}</td>
                        <td>{p.cantidad_pedidos || '-'}</td>
                        <td>{p.ruta || '-'}</td>
                        <td>{p.tipo_vehiculo || '-'}</td>
                        <td>{p.tipo_veh_sicetac || p.tipo_vehiculo || '-'}</td>
                        <td>${fleteTeorico.toLocaleString('es-CO')}</td>
                        <td>
                          <span style={{ fontWeight: 600, color: '#005f56' }}>
                            ${fmtVal(p.tarifa_base || p.tarifa_calculada).toLocaleString('es-CO')}
                          </span>
                        </td>
                        <td>{fmtRecargo(p.requiere_descargue, 50000)}</td>
                        <td>{fmtRecargo(p.punto_adicional, 80000)}</td>
                        <td>{fmtRecargo(p.desvio, 100000)}</td>
                        <td style={{ fontWeight: 600 }}>{p.aforo ? `$${fmtVal(p.aforo).toLocaleString('es-CO')}` : '$0'}</td>
                        <td>{p.municipio_destino || '-'}</td>
                        <td className="HP-truncate" title={p.cliente_origen}>{p.cliente_origen || '-'}</td>
                        <td style={{ textAlign: 'center', fontWeight: 600, color: '#005f56' }}>{p.cantidad_destinos || '-'}</td>
                        <td className="HP-truncate" title={p.codigo_pedido}>{p.codigo_pedido || '-'}</td>
                        <td className="HP-truncate" title={p.causal || ''} style={{ maxWidth: '150px', fontSize: '0.85rem', color: '#666' }}>{p.causal || '-'}</td>
                        <td style={{ fontWeight: 700, color: p.ahorro ? '#047857' : undefined, textAlign: 'right', whiteSpace: 'nowrap' }} title={p.observacion || ''}>
                          {p.ahorro ? `$${fmtVal(p.ahorro).toLocaleString('es-CO')}` : '-'}
                        </td>
                        <td className="HP-truncate" title={p.observacion || ''} style={{ maxWidth: '160px', fontSize: '0.85rem', color: '#666' }}>{p.observacion || '-'}</td>
                        {['ADMIN', 'ANALISTA'].includes(perfil) && (
                          <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>
                            <button
                              className="HP-btnAction"
                              title="Devolver a SolicitudVehiculos (quita el pedido Vulcano)"
                              style={{ background: '#d97706' }}
                              onClick={() => handleDevolverASolicitud(p)}
                            >
                              <FaUndo />
                            </button>
                            {perfil === 'ADMIN' && (
                              <button
                                className="HP-btnAction"
                                title="Anular planilla (la mueve a Pedidos Anulados)"
                                style={{ background: '#dc2626', marginLeft: '4px' }}
                                onClick={() => handleAnularPlanilla(p)}
                              >
                                <FaBan />
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                      {expandidas[p._id] && (
                        <tr className="HP-detalleRow">
                          <td colSpan={COLS + 1 + (['ADMIN', 'ANALISTA'].includes(perfil) ? 1 : 0)}>
                            <DetallePlanillaExpandida doc={p} />
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </main>

      <footer className="HP-footer">
        <div className="HP-footerInner">
          <div className="HP-footerBrand">
            <Image src={logo} alt="Integra" height={28} />
            <span>Integra Cadena de Servicios S.A.S.</span>
          </div>
          <div className="HP-footerLinks">
            <span className="HP-footerLink">Integra Technologies @ {new Date().getFullYear()} – GAMP 5 & ALCOA+</span>
            <span className="HP-footerLink"><FaMapMarkerAlt /> Colombia</span>
          </div>
          <span className="HP-footerCopy">© {new Date().getFullYear()} Integra</span>
        </div>
      </footer>

      {modalDoc && (
        <div className="HP-modalOverlay" onClick={() => setModalDoc(null)}>
          <div className="HP-modalBox" onClick={(e) => e.stopPropagation()}>
            {/* Cabecera */}
            <div className="HP-modalHeader">
              <div>
                <h2 className="HP-modalTitle">{modalDoc.consecutivo}</h2>
                <div className="HP-modalSubtitle">
                  Planilla: <b>{modalDoc.planilla || '-'}</b>
                  {modalDoc.pedido_vulcano ? <> · Pedido Vulcano: <b>{modalDoc.pedido_vulcano}</b></> : null}
                  {' · '}Estado: <b>{modalDoc.estado || 'PREAPROBADO'}</b>
                </div>
              </div>
              <button className="HP-modalClose" onClick={() => setModalDoc(null)} title="Cerrar (Esc)">
                <FaTimes />
              </button>
            </div>

            {/* Datos principales */}
            <div className="HP-modalSection">Datos de la planilla</div>
            <div className="HP-modalGrid">
              {Campo('Regional', modalDoc.regional)}
              {Campo('Ruta', modalDoc.ruta)}
              {Campo('Placa', modalDoc.placa || 'NA')}
              {Campo('Tipo Vehículo', modalDoc.tipo_vehiculo)}
              {Campo('Tipo Veh SICETAC', modalDoc.tipo_veh_sicetac || modalDoc.tipo_vehiculo)}
              {Campo('Piezas', modalDoc.piezas)}
              {Campo('Peso Real', fmtVal(modalDoc.peso_real).toLocaleString('es-CO'))}
              {Campo('Peso SICETAC', fmtVal(modalDoc.peso_sicetac ?? modalDoc.peso_real).toLocaleString('es-CO'))}
              {Campo('% Uso Vehículo', (() => {
                const usoVeh = usoVehiculoSolicitado(modalDoc.peso_real, modalDoc.tipo_veh_sicetac, modalDoc.tipo_vehiculo);
                return usoVeh == null ? '-' : (
                  <span style={badgeUsoVehiculo(usoVeh)}>{Math.round(usoVeh)}%</span>
                );
              })())}
              {Campo('Cant. Pedidos', modalDoc.cantidad_pedidos)}
              {Campo('Cant. Destinos', modalDoc.cantidad_destinos)}
              {Campo('Municipio Principal', modalDoc.municipio_destino)}
              {Campo('Cliente Origen', modalDoc.cliente_origen)}
            </div>
            <div className="HP-modalGrid" style={{ marginTop: '0.25rem' }}>
              {Campo('Códigos Pedido', modalDoc.codigo_pedido)}
              {Campo('Causal', modalDoc.causal)}
            </div>
            <div className="HP-modalField" style={{ marginTop: '0.5rem' }}>
              <span className="HP-modalLabel">Todos los Municipios</span>
              <span className="HP-modalValue">{modalDoc.municipios_destino_lista || '-'}</span>
            </div>

            {/* Fletes y recargos */}
            <div className="HP-modalSection">Fletes y recargos</div>
            <div className="HP-modalGrid">
              {Campo('Tarifa calculada (teórico)', `$${fmtVal(modalDoc.tarifa_calculada).toLocaleString('es-CO')}`)}
              {Campo('Tarifa base', `$${fmtVal(modalDoc.tarifa_base || modalDoc.tarifa_calculada).toLocaleString('es-CO')}`)}
              {Campo('Total solicitado', `$${fmtVal(modalDoc.total_solicitado).toLocaleString('es-CO')}`)}
              {Campo('Diferencia', `$${fmtVal(modalDoc.diferencia).toLocaleString('es-CO')}`, fmtVal(modalDoc.diferencia) > 0)}
              {Campo('Vl. Planeado Medical', modalDoc.valor_planeado_medical != null ? `$${fmtVal(modalDoc.valor_planeado_medical).toLocaleString('es-CO')}` : '—')}
              {Campo('Descargue', fmtRecargo(modalDoc.requiere_descargue, 50000))}
              {Campo('Punto adicional', fmtRecargo(modalDoc.punto_adicional, 80000))}
              {Campo('Desvío', fmtRecargo(modalDoc.desvio, 100000))}
              {Campo('Aforo', modalDoc.aforo ? `$${fmtVal(modalDoc.aforo).toLocaleString('es-CO')}` : '$0')}
            </div>

            {/* Ahorro y observación */}
            <div className="HP-modalSection">Ahorro y observación</div>
            <div className="HP-modalGrid">
              {Campo('Ahorro', modalDoc.ahorro ? `$${fmtVal(modalDoc.ahorro).toLocaleString('es-CO')}` : '$0')}
            </div>
            <div className="HP-modalField" style={{ marginTop: '0.25rem' }}>
              <span className="HP-modalLabel">Observación del ahorro</span>
              <span className="HP-modalValue">{modalDoc.observacion || '-'}</span>
            </div>

            {/* Fechas y responsables. «Registrado por» y «Asignó Pedido Vulcano» viven
                aquí porque el registro y la asignación NO generan entrada en el
                historial_cambios (aprobaciones, ediciones y devoluciones sí). */}
            <div className="HP-modalSection">Fechas y responsables</div>
            <div className="HP-modalGrid">
              {Campo('Creación', formatDate(modalDoc.fecha_creacion))}
              {Campo('Preaprobado', formatDate(modalDoc.fecha_preaprobado))}
              {Campo('Movimiento a histórico', formatDate(modalDoc.fecha_movimiento_historico))}
              {Campo('Registrado por', nombrePersona(modalDoc.usuario_registro_nombre || modalDoc.usuario_registro))}
              {Campo('Asignó Pedido Vulcano', nombrePersona(modalDoc.usuario_pedido_vulcano_nombre || modalDoc.usuario_pedido_vulcano))}
            </div>

            {/* Planillas originales (si es fusión) */}
            {modalDoc.fusion_info?.es_fusionada && (
              <>
                <div className="HP-modalSection">Planillas originales de la fusión</div>
                <div className="HP-subTableWrap">
                  <table className="HP-subTable">
                    <thead>
                      <tr>
                        <th>Planilla</th>
                        <th>Consecutivo</th>
                        <th>Ruta</th>
                        <th>Municipio</th>
                        <th style={{ textAlign: 'right' }}>Piezas</th>
                        <th style={{ textAlign: 'right' }}>Peso Real</th>
                        <th>Pedido Vulcano</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(modalDoc.fusion_info?.datos_originales || []).map((o: any, i: number) => (
                        <tr key={i}>
                          <td style={{ fontFamily: 'monospace' }}>{o.planilla || '-'}</td>
                          <td style={{ fontFamily: 'monospace', color: '#475569' }}>{o.consecutivo || '-'}</td>
                          <td>{o.ruta || '-'}</td>
                          <td>{o.municipio_destino || '-'}</td>
                          <td style={{ textAlign: 'right' }}>{o.piezas ?? '-'}</td>
                          <td style={{ textAlign: 'right' }}>{fmtVal(o.peso_real).toLocaleString('es-CO')}</td>
                          <td style={{ fontFamily: 'monospace', color: '#2563eb' }}>{o.pedido_vulcano || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            {/* Detalle de pedidos */}
            <div className="HP-modalSection">Detalle de pedidos</div>
            <DetallePedidosModal doc={modalDoc} />

            {/* Historial de cambios (timeline de modificaciones y cambios de estado) */}
            {(modalDoc.historial_cambios?.length ?? 0) > 0 && (
              <>
                <div className="HP-modalSection">Historial de cambios ({modalDoc.historial_cambios.length})</div>
                <div className="HP-cambiosWrap">
                  <table className="HP-subTable">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Usuario</th>
                        <th>Acción</th>
                        <th className="HP-detalleCambio">Detalle</th>
                      </tr>
                    </thead>
                    <tbody>
                      {/* Se muestra del MÁS RECIENTE al más viejo (en Mongo se
                          almacenan en orden cronológico, con append al final). */}
                      {[...modalDoc.historial_cambios].reverse().map((h: any, i: number) => (
                        <tr key={i}>
                          <td data-label="Fecha" style={{ whiteSpace: 'nowrap' }}>{formatDate(h?.fecha)}</td>
                          <td data-label="Usuario">{nombrePersona(h?.usuario_nombre || h?.usuario)}</td>
                          <td data-label="Acción">{h?.accion || '-'}</td>
                          <td data-label="Detalle" className="HP-detalleCambio"><DetalleCambio h={h} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default HistoricoPedidosP;
