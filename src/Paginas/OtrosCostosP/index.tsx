'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import {
  FaSearch, FaFileExcel, FaCalendarAlt, FaTimes, FaPlus, FaTrash, FaSave,
  FaPaperPlane, FaCheck, FaUndo, FaBan, FaMoneyBillWave, FaEdit, FaEye, FaWallet,
  FaFileUpload, FaUniversity, FaPaperclip,
} from 'react-icons/fa';
import HeaderModulo, { type EnlaceModulo } from '@/Componentes/HeaderModulo';
import { hogarPorPerfil } from '@/Funciones/hogarPorPerfil';
import logo from '@/Imagenes/albatros.png';
import Swal from 'sweetalert2';
import {
  listarActivos, obtenerDetalleActivo, buscarPedidos, crearSolicitud, editarSolicitud,
  enviarAprobacion, aprobarSolicitud, devolverSolicitud, rechazarSolicitud,
  registrarPago, anularSolicitud, exportarExcel, marcarTramiteVulcano,
  getTiposCosto, getBancos, getTiposCuenta, getClientes, getProveedores, getAforadores, obtenerMiAlcance,
  exportarPago, importarPago, verificarManifiesto, listarPagables,
  type OtroCosto, type CostoConcepto, type ResultadoBusquedaPedidos, type PedidoEncontrado, type BancoCatalogo,
  type Adjunto,
} from '@/Funciones/ApiPedidos/otrosCostos';
import { consultarCuentaPorPlaca } from '@/Funciones/ApiPedidos/cuentasPlaca';
import { trackAccion } from '@/Funciones/telemetriaApp';
import './estilos.css';

const PERFILES_PERMITIDOS = ['ADMIN', 'OPERATIVO', 'DESPACHADOR', 'COORDINADOR', 'CONTROL', 'FINANCIERO', 'ANALISTA'];
const PERFILES_GLOBALES_OC = ['ADMIN', 'ANALISTA', 'COORDINADOR', 'CONTROL']; // ven todo + dropdown de regional
const LIMITE_COORDINADOR = 500000;
const LIMITE_VALOR_TOTAL = 5000000; // valor total máximo permitido por solicitud

// Adjuntos de la solicitud (soportes). Tope total 10 (existentes + nuevos), 10 MB
// por archivo, imágenes JPG/PNG o PDF — igual que los documentos de Vehículos.
const MAX_ADJUNTOS = 10;
const MAX_ADJUNTO_MB = 10;
const TIPOS_ADJUNTO = ['image/jpeg', 'image/jpg', 'image/png', 'application/pdf'];
const ACCEPT_ADJUNTOS = 'image/jpeg,image/jpg,image/png,application/pdf';

// Tipos de costo que EXIGEN proveedor (cargues y descargues: siempre debe ir una opción).
const TIPOS_COSTO_REQUIEREN_PROVEEDOR = ['CARGUE', 'DESCARGUE'];

// (2026-11-04) En AFORO el concepto lleva AFORADOR (nombre + teléfono, opcionales)
// en lugar de proveedor; van a la BD y a los reportes de Excel.
const TIPO_COSTO_AFORADOR = 'AFORO';

const formatTamano = (bytes: number): string => {
  const b = Number(bytes || 0);
  if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  if (b >= 1024) return `${Math.round(b / 1024)} KB`;
  return `${b} B`;
};

// (2026-12-16) El filtro de la bandeja pasó de ESTADOS a ÁREAS del flujo (quién
// tiene la pelota): el dropdown y la columna «Área» usan estas etiquetas, y el
// backend compone el filtro real (estado + tramite_vulcano + devolucion_info).
// Extrae el mensaje de error de una respuesta axios/FastAPI. FastAPI devuelve
// {detail: "..."} para HTTPException, pero para 422 de validación de pydantic
// devuelve {detail: [{loc, msg, type}, ...]} (un array). Esto lo formatea legible.
const extraerErrorApi = (e: any, fallback = 'Ocurrió un error'): string => {
  const d = e?.response?.data?.detail ?? e?.detail;
  if (!d) return e?.message || fallback;
  if (typeof d === 'string') return d;
  if (Array.isArray(d)) {
    return d.map((x: any) => {
      const campo = Array.isArray(x?.loc) ? x.loc.filter((p: any) => p !== 'body').join('.') : '';
      return campo ? `${campo}: ${x?.msg}` : (x?.msg || JSON.stringify(x));
    }).join(' • ');
  }
  return String(d);
};

// Opciones permitidas en el formulario de Otros Costos.
const TIPOS_VEHICULO_OC = ['CARRY', 'NHR', 'TURBO', 'NIES', 'SENCILLO', 'PATINETA', 'TRACTOMULA'];
const CENTROS_DISTRIBUCION_OC = ['JUAN MINA', 'YUMBO', 'BUCARAMANGA', 'GIRARDOTA', 'FUNZA'];

// Una solicitud = una planilla = un solo pedido de Vulcano. Cuenta cuántos vienen en el texto.
const contarPedidos = (texto: string): number =>
  (texto || '').split(/[,;\-/]/).map((s) => s.trim()).filter(Boolean).length;

const hoyCol = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const formatFecha = (val: any): string => {
  if (!val) return '-';
  let s: string;
  if (val instanceof Date) s = val.toISOString();
  else { s = String(val).trim(); if (s && !/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z'; }
  const d = new Date(s);
  if (isNaN(d.getTime())) return String(val);
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const g = (t: string) => partes.find((p) => p.type === t)?.value ?? '00';
  return `${g('day')}/${g('month')}/${g('year')} ${g('hour')}:${g('minute')}`;
};

const formatMoney = (v: any) => `$${Number(v || 0).toLocaleString('es-CO')}`;

const estadoBadge = (estado: string) => {
  const map: Record<string, string> = {
    borrador: 'OC-est-borrador',
    pendiente_aprobacion: 'OC-est-pendiente',
    devuelto: 'OC-est-devuelto',
    rechazado: 'OC-est-rechazado',
    aprobado: 'OC-est-aprobado',
    pagado: 'OC-est-pagado',
    anulado: 'OC-est-anulado',
  };
  const label: Record<string, string> = {
    borrador: 'Borrador', pendiente_aprobacion: 'Pendiente', devuelto: 'Devuelto',
    rechazado: 'Rechazado', aprobado: 'Aprobado', pagado: 'Pagado', anulado: 'Anulado',
  };
  return <span className={`OC-estadoBadge ${map[estado] || 'OC-est-borrador'}`}>{label[estado] || estado}</span>;
};

// (2026-12-16) «En manos de»: qué área tiene la pelota HOY y qué le toca
// hacer — el estado técnico (borrador/aprobado/...) no lo dice solo. Mismo
// criterio de áreas del tablero de indicadores (IndicadoresOtrosCostosP),
// incluida la devolución dirigida al trámite del Analista. Estados
// terminales (pagado/rechazado/anulado) no tienen responsable activo → null.
const EN_MANOS = {
  operativo: { etiqueta: 'Operativo', color: '#2a78d6' },
  aprobacion: { etiqueta: 'Coordinador · Control', color: '#eb6834' },
  tramite: { etiqueta: 'Analista', color: '#1baf7a' },
  pago: { etiqueta: 'Financiero', color: '#c98a00' },
} as const;

const enManosDe = (it: OtroCosto): { etiqueta: string; color: string; accion: string } | null => {
  if (it.estado === 'borrador') return { ...EN_MANOS.operativo, accion: 'edita y envía a aprobación' };
  if (it.estado === 'devuelto') {
    // Devolución dirigida: puede haber vuelto al trámite del Analista (para
    // corregir su registro en Vulcano) o al creador.
    return it.devolucion_info?.etapa === 'tramite'
      ? { ...EN_MANOS.tramite, accion: 'corrige su registro en Vulcano' }
      : { ...EN_MANOS.operativo, accion: 'corrige según el motivo y reenvía' };
  }
  if (it.estado === 'pendiente_aprobacion') return { ...EN_MANOS.aprobacion, accion: 'aprueba o devuelve' };
  if (it.estado === 'aprobado') {
    return it.tramite_vulcano === 'ok'
      ? { ...EN_MANOS.pago, accion: 'registra el pago' }
      : { ...EN_MANOS.tramite, accion: 'marca el trámite Vulcano OK' };
  }
  return null; // pagado / rechazado / anulado: proceso cerrado
};

const ManosDe = ({ it, className = '' }: { it: OtroCosto; className?: string }) => {
  const manos = enManosDe(it);
  if (!manos) return null;
  return (
    <div className={`OC-enManos ${className}`} title={`Le toca a ${manos.etiqueta}: ${manos.accion}`}>
      <span className="OC-enManosPunto" style={{ background: manos.color }} />
      <span className="OC-enManosTexto">
        En manos de <b>{manos.etiqueta}</b> · {manos.accion}
      </span>
    </div>
  );
};

// Celda «Área» de la tabla (2026-12-16): el RESPONSABLE de la solicitud hoy
// (ej. «Financiero»); «—» cuando el proceso está cerrado (pagada/rechazada/
// anulada). El tooltip explica qué le toca hacer.
const AreaCelda = ({ it }: { it: OtroCosto }) => {
  const manos = enManosDe(it);
  if (!manos) return <span className="OC-areaCerrada" title="Proceso cerrado — sin acción pendiente">—</span>;
  return (
    <span className="OC-areaCell" title={`Le toca a ${manos.etiqueta}: ${manos.accion}`}>
      <span className="OC-enManosPunto" style={{ background: manos.color }} />
      {manos.etiqueta}
    </span>
  );
};

interface FormState {
  consecutivo?: string;
  pedido_vulcano_original: string;
  pedido_encontrado: boolean;
  motivo_no_encontrado: string;
  datos_servicio: {
    cliente: string; centro_distribucion: string; fecha_servicio: string;
    piezas: number; peso_real: number; tipo_vehiculo: string; placa: string;
    municipio_destino: string; departamento_destino: string; transportador: string; manifiesto: string;
  };
  costos: CostoConcepto[];
  datos_bancarios: { banco: string; tipo_cuenta: string; numero_cuenta: string; tipo_id_titular: string; cedula_titular: string; nombre_titular: string };
  conductor: { nombre: string; telefono: string };
}

const formVacio = (): FormState => ({
  pedido_vulcano_original: '',
  pedido_encontrado: true,
  motivo_no_encontrado: '',
  datos_servicio: { cliente: '', centro_distribucion: '', fecha_servicio: '', piezas: 0, peso_real: 0, tipo_vehiculo: '', placa: '', municipio_destino: '', departamento_destino: '', transportador: '', manifiesto: '' },
  costos: [{ tipo_costo: '', descripcion: '', valor: 0, proveedor: '', oc_proveedor: '', aforador: '', telefono_aforador: '' }],
  datos_bancarios: { banco: '', tipo_cuenta: '', numero_cuenta: '', tipo_id_titular: 'CC', cedula_titular: '', nombre_titular: '' },
  conductor: { nombre: '', telefono: '' },
});

const OtrosCostosP: React.FC = () => {
  const router = useRouter();
  const [usuario, setUsuario] = useState('');
  const [perfil, setPerfil] = useState('');
  const [cargando, setCargando] = useState(true);
  const [items, setItems] = useState<OtroCosto[]>([]);
  const [total, setTotal] = useState(0);
  const [skip, setSkip] = useState(0);
  const limit = 25;

  // Enums
  const [tiposCosto, setTiposCosto] = useState<string[]>([]);
  const [bancos, setBancos] = useState<BancoCatalogo[]>([]);
  const [tiposCuenta, setTiposCuenta] = useState<string[]>([]);
  const [clientes, setClientes] = useState<string[]>([]);
  const [proveedores, setProveedores] = useState<string[]>([]);
  // (2026-11-04) Autocompletar del campo «Aforador» (concepto AFORO).
  const [aforadores, setAforadores] = useState<string[]>([]);
  // Alcance de aprobación por cliente del usuario (COORDINADOR/CONTROL)
  const [alcance, setAlcance] = useState<{ perfil: string; todos: boolean; clientes: string[] } | null>(null);

  // Filtros
  const [fArea, setFArea] = useState('');
  const [fFechaIni, setFFechaIni] = useState('');
  const [fFechaFin, setFFechaFin] = useState('');
  const [fPedido, setFPedido] = useState('');
  const [fPlaca, setFPlaca] = useState('');
  const [fManifiesto, setFManifiesto] = useState('');
  const [fCliente, setFCliente] = useState('');
  const [fRegional, setFRegional] = useState('');

  // Modal
  const [modalMode, setModalMode] = useState<'detalle' | 'form' | null>(null);
  const [detalle, setDetalle] = useState<OtroCosto | null>(null);
  const [form, setForm] = useState<FormState>(formVacio());
  const [motivoDevolucion, setMotivoDevolucion] = useState('');  // último motivo de devolución, para mostrarlo al editar
  const [busqueda, setBusqueda] = useState<ResultadoBusquedaPedidos | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [seleccionados, setSeleccionados] = useState<Set<string>>(new Set());
  const [guardando, setGuardando] = useState(false);
  const [mouseDownOnBackdrop, setMouseDownOnBackdrop] = useState(false);

  // Adjuntos del formulario: los ya subidos (se conservan salvo los quitados) y
  // los seleccionados en esta sesión. `adjuntosEliminados` guarda las URLs de
  // los existentes que el usuario quita: se borran de Mongo y del bucket al guardar.
  const [archivosNuevos, setArchivosNuevos] = useState<File[]>([]);
  const [adjuntosExistentes, setAdjuntosExistentes] = useState<Adjunto[]>([]);
  const [adjuntosEliminados, setAdjuntosEliminados] = useState<Set<string>>(new Set());
  const inputAdjuntosRef = useRef<HTMLInputElement | null>(null);

  // Selección de consecutivos para el archivo bancario (FINANCIERO/ADMIN)
  const [selPago, setSelPago] = useState<Set<string>>(new Set());
  const [importando, setImportando] = useState(false);
  const inputArchivoRef = useRef<HTMLInputElement | null>(null);

  // ── Acceso ────────────────────────────────────────────────────────────────
  useEffect(() => {
    const u = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/)?.[2] || '';
    const p = document.cookie.match(/(^| )perfilPedidosCookie=([^;]+)/)?.[2] || '';
    if (!u) { router.replace('/LoginUsuario'); return; }
    // (2026-11-25) El módulo ya no vive en el portal Medical Care: quien no
    // tiene perfil vuelve a SU hogar (hub /Modulos o el micro-portal suyo).
    if (!PERFILES_PERMITIDOS.includes(p)) { router.replace(hogarPorPerfil()); return; }
    setUsuario(u);
    setPerfil(p);
    getTiposCosto().then(setTiposCosto).catch(() => {});
    getBancos().then(setBancos).catch(() => {});
    getTiposCuenta().then(setTiposCuenta).catch(() => {});
    getClientes().then(setClientes).catch(() => {});
    getProveedores().then(setProveedores).catch(() => {});
    // (2026-11-04) Aforadores para el autocompletar (catálogo auto-alimentado).
    getAforadores().then(setAforadores).catch(() => {});
    // Alcance de aprobación por cliente (sólo informativo; el backend filtra y valida)
    obtenerMiAlcance(u).then(a => setAlcance((p === 'COORDINADOR' || p === 'CONTROL') ? a : null)).catch(() => {});
    cargarListado(u, p);
  }, [router]);

  const cargarListado = useCallback(async (u?: string, p?: string) => {
    const usr = u ?? usuario;
    const per = p ?? perfil;
    if (!usr) return;
    setCargando(true);
    try {
      const data = await listarActivos({
        usuario: usr,
        area: fArea || undefined,
        fecha_inicio: fFechaIni || undefined,
        fecha_fin: fFechaFin || undefined,
        pedido: fPedido || undefined,
        placa: fPlaca || undefined,
        manifiesto: fManifiesto || undefined,
        cliente: fCliente || undefined,
        regional: PERFILES_GLOBALES_OC.includes(per) ? (fRegional || undefined) : undefined,
        skip,
        limit,
      });
      setItems(data.items);
      setTotal(data.total);
    } catch (e: any) {
      Swal.fire('Error', extraerErrorApi(e, 'No se pudo cargar el listado'), 'error');
    } finally {
      setCargando(false);
    }
  }, [usuario, perfil, fArea, fFechaIni, fFechaFin, fPedido, fPlaca, fManifiesto, fCliente, fRegional, skip]);

  // Paginación: recargar el listado al cambiar de página (Siguiente/Anterior solo hacen setSkip).
  // Se omite la primera pasada porque el useEffect de acceso ya carga el listado al montar.
  // OJO: depender solo de `skip` a propósito — cargarListado se recrea con cada filtro y
  // dispararía búsquedas automáticas al teclear (los filtros se aplican con el botón Buscar).
  const cargaInicialHecha = useRef(false);
  useEffect(() => {
    if (!cargaInicialHecha.current) {
      cargaInicialHecha.current = true;
      return;
    }
    cargarListado();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skip]);

  // ── Permisos (frontend; el backend vuelve a validar) ─────────────────────
  const puedeCrear = perfil === 'ADMIN' || perfil === 'OPERATIVO' || perfil === 'DESPACHADOR';
  const puedePagar = perfil === 'ADMIN' || perfil === 'FINANCIERO';
  // Anular: ADMIN sobre cualquier solicitud (no anulada/pagada); OPERATIVO sólo
  // sobre SUS PROPIAS en borrador o devueltas (el backend re-valida igual).
  const puedeAnular = (it: { usuario_registro?: string; estado: string }) =>
    (perfil === 'ADMIN' && it.estado !== 'anulado' && it.estado !== 'pagado') ||
    (perfil === 'OPERATIVO' && it.usuario_registro === usuario && ['borrador', 'devuelto'].includes(it.estado));
  const puedeAprobar = (valor: number) =>
    perfil === 'ADMIN' || perfil === 'CONTROL' || (perfil === 'COORDINADOR' && valor <= LIMITE_COORDINADOR);
  const puedeRevision = perfil === 'ADMIN' || perfil === 'CONTROL' || perfil === 'COORDINADOR';
  const puedeMarcarTramite = perfil === 'ADMIN' || perfil === 'ANALISTA';
  // Devolver: Control/Coordinador/Admin desde pendiente; Analista/Financiero/Admin desde aprobado.
  // Devolver: Control/Coordinador desde pendiente; Financiero/Admin desde aprobado;
  // Analista solo desde aprobado CON trámite pendiente (una vez marca OK, pasa a Financiero).
  const puedeDevolver = (it: OtroCosto) =>
    (puedeRevision && it.estado === 'pendiente_aprobacion') ||
    ((perfil === 'FINANCIERO' || perfil === 'ADMIN') && it.estado === 'aprobado') ||
    (perfil === 'ANALISTA' && it.estado === 'aprobado' && it.tramite_vulcano !== 'ok');
  // Rechazar: solo desde pendiente_aprobacion (no en devuelto, que ya es del operativo).
  const puedeRechazar = (it: OtroCosto) => puedeRevision && it.estado === 'pendiente_aprobacion';
  // El operativo solo puede editar sus solicitudes en borrador o devueltas.
  // Una vez enviada a aprobación (pendiente_aprobacion) ya no le corresponde
  // editarla: el siguiente paso del flujo es el aprobador. El ADMIN sí puede
  // editar (salvo en estados cerrados aprobado/pagado/anulado).
  const puedeEditar = (it: OtroCosto) =>
    perfil === 'ADMIN'
      ? !['aprobado', 'pagado', 'anulado'].includes(it.estado)
      : ((perfil === 'OPERATIVO' || perfil === 'DESPACHADOR') && it.usuario_registro === usuario && ['borrador', 'devuelto'].includes(it.estado));

  // ── Búsqueda de pedidos ────────────────────────────────────────────────────
  const handleBuscarPedidos = async () => {
    if (!form.pedido_vulcano_original.trim()) {
      Swal.fire('Atención', 'Ingrese el pedido de Vulcano', 'warning');
      return;
    }
    if (contarPedidos(form.pedido_vulcano_original) > 1) {
      Swal.fire('Atención', 'Solo se permite un pedido de Vulcano por solicitud (una planilla).', 'warning');
      return;
    }
    setBuscando(true);
    try {
      const res = await buscarPedidos(usuario, form.pedido_vulcano_original);
      setBusqueda(res);
      const selInicial = new Set(res.pedidos_encontrados.map((p) => p._id_origen));
      setSeleccionados(selInicial);
      // Reemplaza los datos del servicio: llena si hay encontrados, limpia si no hay (para edición manual.
      aplicarSeleccionados(res.pedidos_encontrados, selInicial, res);
    } catch (e: any) {
      Swal.fire('Error', extraerErrorApi(e, 'Error en la búsqueda'), 'error');
    } finally {
      setBuscando(false);
    }
  };

  const aplicarSeleccionados = (encontrados: PedidoEncontrado[], sel: Set<string>, res?: ResultadoBusquedaPedidos) => {
    const data = res ?? busqueda;
    const elegidos = (data?.pedidos_encontrados || encontrados).filter((p) => sel.has(p._id_origen));
    const primero = elegidos[0];
    // Cada nueva búsqueda/selección REEMPLAZA los datos del servicio (no mezcla con valores previos).
    // Así, al buscar un pedido no encontrado los campos quedan limpios para diligenciarlos manualmente.
    setForm((f) => ({
      ...f,
      pedido_encontrado: elegidos.length > 0,
      datos_servicio: {
        cliente: primero?.cliente || '',
        centro_distribucion: primero?.centro_distribucion || '',
        fecha_servicio: primero?.fecha_servicio?.slice(0, 10) || '',
        piezas: elegidos.reduce((a, p) => a + Number(p.piezas || 0), 0),
        peso_real: elegidos.reduce((a, p) => a + Number(p.peso_real || 0), 0),
        tipo_vehiculo: primero?.tipo_vehiculo || '',
        placa: primero?.placa || '',
        municipio_destino: primero?.municipio_destino || '',
        departamento_destino: primero?.departamento_destino || '',
        transportador: primero?.transportador || '',
        manifiesto: primero?.manifiesto || '',
      },
    }));
  };

  const toggleSeleccion = (id: string) => {
    setSeleccionados((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      aplicarSeleccionados([], next);
      setForm((f) => ({ ...f, pedido_encontrado: next.size > 0 }));
      return next;
    });
  };

  // ── Advertencia de manifiesto ya usado (contra histórico/anulados) ─────────
  // Consulta el histórico al salir del campo Manifiesto: un manifiesto pagado no
  // debe volver a usarse en una nueva solicitud (avisa, no bloquea).
  const advertirManifiesto = async (manifiesto: string) => {
    const m = (manifiesto || '').trim();
    if (!m) return;
    try {
      const res = await verificarManifiesto(usuario, m);
      if (res.ya_usado) {
        const detalle = res.usos.map((u) =>
          `<li><b>${u.consecutivo}</b> (${u.origen === 'historico' ? 'pagada' : u.origen}, ${u.fecha_pago ? `pago ${formatFecha(u.fecha_pago)}` : 'sin fecha de pago'})</li>`,
        ).join('');
        Swal.fire({
          title: '⚠️ Manifiesto ya utilizado',
          html: `El manifiesto <b>${m}</b> ya tiene solicitudes en el histórico. Un manifiesto no debe reutilizarse:<ul style="text-align:left;margin-top:0.5rem">${detalle}</ul>Verifique el número o cancele si es un duplicado.`,
          icon: 'warning',
          confirmButtonColor: '#005f56',
          confirmButtonText: 'Entendido',
        });
      }
    } catch { /* silencioso: la advertencia no bloquea la edición */ }
  };

  // ── Autollenado desde el catálogo Cuentas por Placa ──────────────────────
  // Al salir del campo Placa: consulta el catálogo (con scope de regional) y
  // llena SOLO los campos vacíos de la sección bancaria y el conductor. Nunca
  // pisa lo ya digitado; el usuario puede corregir todo manualmente.
  const autollenarPorPlaca = async (placa: string) => {
    const p = (placa || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,6}$/.test(p)) return;
    try {
      const res = await consultarCuentaPorPlaca(usuario, p, form.datos_servicio.centro_distribucion);
      if (!res.encontrada || !res.cuenta) {
        if (res.coincidencias?.length) {
          Swal.fire({
            toast: true, position: 'top-end', icon: 'info', timer: 4000, showConfirmButton: false,
            title: 'Placa en varias regionales',
            text: `Existe en: ${res.coincidencias.map((c) => c.bodega || c.regional).join(', ')}. Diligencie manualmente o seleccione primero el centro de distribución.`,
          });
        }
        return;  // sin coincidencia: silencioso (el catálogo es opcional)
      }
      const c = res.cuenta;
      const mapa: [string, string][] = [
        ['banco', c.banco], ['tipo_cuenta', c.tipo_cuenta], ['numero_cuenta', c.numero_cuenta],
        ['cedula_titular', c.cedula], ['nombre_titular', c.nombre_beneficiario],
      ];
      // Calcular sobre el estado actual (closure): qué campos están vacíos.
      const dbActual: any = form.datos_bancarios;
      const aLlenar: Record<string, string> = {};
      let llenados = 0, omitidos = 0;
      mapa.forEach(([k, v]) => {
        if (v && !String(dbActual[k] || '').trim()) { aLlenar[k] = v; llenados++; } else omitidos++; }
      );
      const conductorNombre = (c.nombre_conductor && !String(form.conductor.nombre || '').trim())
        ? c.nombre_conductor : '';
      if (conductorNombre) llenados++;
      const conductorTelefono = (c.telefono && !String(form.conductor.telefono || '').trim())
        ? c.telefono : '';
      if (conductorTelefono) llenados++;
      if (llenados > 0) {
        setForm((f) => ({
          ...f,
          datos_bancarios: { ...f.datos_bancarios, ...aLlenar },
          conductor: (conductorNombre || conductorTelefono)
            ? { ...f.conductor, ...(conductorNombre ? { nombre: conductorNombre } : {}), ...(conductorTelefono ? { telefono: conductorTelefono } : {}) }
            : f.conductor,
        }));
      }
      Swal.fire({
        toast: true, position: 'top-end', icon: llenados > 0 ? 'success' : 'info', timer: 3000, showConfirmButton: false,
        title: llenados > 0 ? 'Datos cargados del catálogo' : 'Datos del catálogo',
        text: llenados > 0
          ? `${llenados} campo(s) autollenado(s)${omitidos ? `, ${omitidos} ya diligenciado(s) no se modificaron` : ''}. Puede editarlos.`
          : 'Todos los campos ya estaban diligenciados; no se modificó nada.',
      });
    } catch { /* silencioso: la sugerencia no bloquea la edición */ }
  };

  // ── Costos ─────────────────────────────────────────────────────────────────
  const valorTotal = form.costos.reduce((a, c) => a + (Number(c.valor) || 0), 0);

  const updateCosto = (i: number, campo: keyof CostoConcepto, value: any) => {
    setForm((f) => {
      const costos = [...f.costos];
      costos[i] = { ...costos[i], [campo]: campo === 'valor' ? Number(value) || 0 : value };
      return { ...f, costos };
    });
  };
  const addCosto = () => setForm((f) => ({ ...f, costos: [...f.costos, { tipo_costo: '', descripcion: '', valor: 0, proveedor: '', oc_proveedor: '', aforador: '', telefono_aforador: '' }] }));
  const removeCosto = (i: number) => setForm((f) => ({ ...f, costos: f.costos.length > 1 ? f.costos.filter((_, idx) => idx !== i) : f.costos }));

  // ── Abrir modales ──────────────────────────────────────────────────────────
  const abrirDetalle = async (it: OtroCosto) => {
    try {
      const d = await obtenerDetalleActivo(it.consecutivo!, usuario);
      setDetalle(d);
      setModalMode('detalle');
    } catch (e: any) {
      Swal.fire('Error', extraerErrorApi(e, 'No se pudo cargar el detalle'), 'error');
    }
  };

  const abrirNuevo = () => {
    setForm(formVacio());
    setBusqueda(null);
    setSeleccionados(new Set());
    setMotivoDevolucion('');
    setAdjuntosExistentes([]);
    setArchivosNuevos([]);
    setAdjuntosEliminados(new Set());
    setModalMode('form');
  };

  const abrirEditar = async (it: OtroCosto) => {
    try {
      const d = await obtenerDetalleActivo(it.consecutivo!, usuario);
      setForm({
        consecutivo: d.consecutivo,
        pedido_vulcano_original: d.pedido_vulcano_original,
        pedido_encontrado: d.pedido_encontrado,
        motivo_no_encontrado: d.motivo_no_encontrado,
        datos_servicio: { ...d.datos_servicio, fecha_servicio: d.datos_servicio.fecha_servicio || '' },
        costos: d.costos.length ? d.costos.map((c) => ({ ...c, proveedor: c.proveedor || '', oc_proveedor: c.oc_proveedor || '', aforador: c.aforador || '', telefono_aforador: c.telefono_aforador || '' })) : [{ tipo_costo: '', descripcion: '', valor: 0, proveedor: '', oc_proveedor: '', aforador: '', telefono_aforador: '' }],
        datos_bancarios: { ...d.datos_bancarios, tipo_id_titular: d.datos_bancarios?.tipo_id_titular || 'CC' },
        conductor: d.conductor,
      });
      // Motivo de la última devolución (para que el operativo vea por qué la devolvieron al editar).
      const ultDev = (d.historial_movimientos || []).slice().reverse().find((m: any) => m.accion === 'devolucion');
      setMotivoDevolucion(ultDev?.observacion || '');
      setDetalle(d);  // disponibiliza el estado actual (ej. 'devuelto') en el modal de edición
      setAdjuntosExistentes(d.adjuntos || []);
      setArchivosNuevos([]);
      setAdjuntosEliminados(new Set());
      setBusqueda(null);
      setSeleccionados(new Set());
      setModalMode('form');
    } catch (e: any) {
      Swal.fire('Error', extraerErrorApi(e, 'No se pudo cargar para editar'), 'error');
    }
  };

  const cerrarModal = () => {
    setModalMode(null);
    setDetalle(null);
    setMotivoDevolucion('');
    setAdjuntosExistentes([]);
    setArchivosNuevos([]);
    setAdjuntosEliminados(new Set());
  };

  // ── Adjuntos del formulario ────────────────────────────────────────────────
  const seleccionarArchivos = (e: React.ChangeEvent<HTMLInputElement>) => {
    const elegidos = Array.from(e.target.files || []);
    e.target.value = '';  // permite reelegir el mismo archivo tras quitarlo
    if (!elegidos.length) return;
    const validos: File[] = [];
    for (const f of elegidos) {
      if (!TIPOS_ADJUNTO.includes(f.type)) {
        Swal.fire('Archivo no válido', `${f.name}: formato no permitido. Solo imágenes JPG/PNG o PDF.`, 'warning');
        continue;
      }
      if (f.size > MAX_ADJUNTO_MB * 1024 * 1024) {
        Swal.fire('Archivo muy grande', `${f.name} supera el máximo de ${MAX_ADJUNTO_MB} MB.`, 'warning');
        continue;
      }
      validos.push(f);
    }
    if (!validos.length) return;
    setArchivosNuevos((prev) => {
      const disp = MAX_ADJUNTOS - adjuntosExistentes.length - prev.length;
      if (validos.length > disp) {
        Swal.fire('Límite de adjuntos', `Solo puede agregar ${disp} archivo(s) más (máximo ${MAX_ADJUNTOS} en total).`, 'warning');
      }
      return [...prev, ...validos].slice(0, MAX_ADJUNTOS - adjuntosExistentes.length);
    });
  };

  const quitarArchivoNuevo = (i: number) =>
    setArchivosNuevos((prev) => prev.filter((_, idx) => idx !== i));

  // Quitar un adjunto ya subido: desaparece del listado y su URL queda marcada
  // para que /editar lo borre de Mongo y del bucket al guardar.
  const quitarAdjuntoExistente = (a: Adjunto) => {
    setAdjuntosExistentes((prev) => prev.filter((x) => x.url !== a.url));
    setAdjuntosEliminados((prev) => new Set(prev).add(a.url));
  };

  // ── Guardar (crear/editar) ──────────────────────────────────────────────────
  const validarForm = (enviar: boolean): string | null => {
    if (!form.pedido_vulcano_original.trim()) return 'El pedido de Vulcano es obligatorio.';
    if (contarPedidos(form.pedido_vulcano_original) > 1) return 'Solo se permite un pedido de Vulcano por solicitud (una planilla).';
    if (enviar && !form.datos_servicio.manifiesto.trim()) return 'El manifiesto es obligatorio.';
    if (!form.pedido_encontrado && !form.datos_servicio.placa.trim()) return 'La placa es obligatoria cuando el pedido no se encuentra.';
    if (form.costos.length === 0) return 'Agregue al menos un concepto de costo.';
    for (const c of form.costos) {
      if (!c.tipo_costo) return 'Cada concepto debe tener tipo de costo.';
      if (!c.descripcion.trim()) return 'La descripción es obligatoria.';
      if (!(Number(c.valor) > 0)) return 'El valor de cada costo debe ser mayor que cero.';
      if (TIPOS_COSTO_REQUIEREN_PROVEEDOR.includes((c.tipo_costo || '').trim().toUpperCase()) && !(c.proveedor || '').trim()) {
        return `El proveedor es obligatorio en el concepto de ${c.tipo_costo} (cargues y descargues).`;
      }
    }
    const totalCostos = form.costos.reduce((acc, c) => acc + (Number(c.valor) || 0), 0);
    if (totalCostos > LIMITE_VALOR_TOTAL) return `El valor total (${formatMoney(totalCostos)}) supera el máximo permitido (${formatMoney(LIMITE_VALOR_TOTAL)}).`;
    if (!form.datos_bancarios.banco) return 'El banco es obligatorio.';
    if (!form.datos_bancarios.numero_cuenta.trim()) return 'El número de cuenta es obligatorio.';
    if (!['CC', 'NIT'].includes(form.datos_bancarios.tipo_id_titular)) return 'El tipo de identificación del titular debe ser CC o NIT.';
    if (!form.datos_bancarios.cedula_titular.trim()) return 'La cédula del titular es obligatoria.';
    if (!form.datos_bancarios.nombre_titular.trim()) return 'El nombre del titular es obligatorio.';
    if (!form.conductor.nombre.trim()) return 'El nombre del conductor es obligatorio.';
    return null;
  };

  const guardar = async (enviar: boolean) => {
    const err = validarForm(enviar);
    if (err) { Swal.fire('Validación', err, 'warning'); return; }
    trackAccion(form.consecutivo ? 'editar_oc' : 'crear_oc', { enviar: enviar ? 1 : 0 });
    setGuardando(true);
    try {
      const payload = {
        usuario,
        enviar,
        pedido_vulcano_original: form.pedido_vulcano_original,
        pedidos_normalizados: busqueda?.pedidos_normalizados || [],
        pedido_encontrado: form.pedido_encontrado,
        motivo_no_encontrado: form.motivo_no_encontrado,
        datos_servicio: form.datos_servicio,
        costos: form.costos,
        datos_bancarios: form.datos_bancarios,
        conductor: form.conductor,
      };
      if (form.consecutivo) {
        await editarSolicitud(
          {
            ...payload,
            consecutivo: form.consecutivo,
            adjuntos_eliminar: adjuntosEliminados.size ? [...adjuntosEliminados] : undefined,
          },
          archivosNuevos,
        );
        if (enviar) {
          Swal.fire('✅ Enviada', `Solicitud ${form.consecutivo} enviada a aprobación`, 'success');
        } else {
          Swal.fire('✅ Guardado', 'Solicitud actualizada', 'success');
        }
      } else {
        const res: any = await crearSolicitud(payload, archivosNuevos);
        if (res.manifiesto_ya_usado) {
          const usos = (res.usos_manifiesto || []).map((u: any) =>
            `<li><b>${u.consecutivo}</b> (${u.origen === 'historico' ? 'pagada' : u.origen})</li>`,
          ).join('');
          Swal.fire({
            title: '⚠️ Manifiesto ya utilizado',
            html: `Se guardó como <b>${res.consecutivo}</b>, pero el manifiesto <b>${form.datos_servicio.manifiesto}</b> ya fue usado en:<ul style="text-align:left;margin-top:0.5rem">${usos}</ul>Un manifiesto no debe reutilizarse; verifique o anule esta solicitud.`,
            icon: 'warning',
          });
        } else if (res.posible_duplicado) {
          Swal.fire({
            title: '⚠️ Posible duplicado',
            html: `Se guardó como <b>${res.consecutivo}</b>, pero existen solicitudes similares recientes. Verifique.`,
            icon: 'warning',
          });
        } else {
          Swal.fire('✅ Creada', `Solicitud ${res.consecutivo} creada`, 'success');
        }
      }
      cerrarModal();
      cargarListado();
      // (2026-11-04) El guardado pudo registrar aforadores nuevos → refresca
      // el autocompletar (best-effort).
      getAforadores().then(setAforadores).catch(() => {});
    } catch (e: any) {
      Swal.fire('Error', extraerErrorApi(e, 'No se pudo guardar'), 'error');
    } finally {
      setGuardando(false);
    }
  };

  // ── Acciones de flujo ──────────────────────────────────────────────────────
  const accion = async (
    fn: (obs: string) => Promise<any>, it: OtroCosto, titulo: string, texto: string,
    input?: 'text' | 'textarea', inputLabel?: string, required?: boolean,
  ) => {
    const cfg: any = {
      title: titulo, html: texto, icon: 'warning', showCancelButton: true,
      confirmButtonColor: '#005f56', cancelButtonColor: '#6b7280',
      confirmButtonText: 'Sí, continuar', cancelButtonText: 'Cancelar',
    };
    if (input) {
      cfg.input = input;
      cfg.inputPlaceholder = inputLabel || '';
      if (required) cfg.inputValidator = (v: string) => (!v || !v.trim()) && 'Este campo es obligatorio';
    }
    const r = await Swal.fire(cfg);
    if (!r.isConfirmed) return;
    const obs = typeof r.value === 'string' ? r.value : '';
    Swal.fire({ title: 'Procesando...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      await fn(obs);
      Swal.fire('✅ Listo', 'Acción realizada', 'success');
      cerrarModal();
      cargarListado();
    } catch (e: any) {
      Swal.fire('Error', extraerErrorApi(e, 'No se pudo realizar la acción'), 'error');
    }
  };

  // Etapa a la que volvería un retorno directo (según el punto que registró la
  // devolución). null = no hay devolución con punto de retorno.
  const describirRetorno = (it: OtroCosto): string | null => {
    const d = it.devolucion_info;
    if (!d?.estado_retorno) return null;
    if (d.estado_retorno === 'aprobado' && d.tramite_retorno === 'ok') return 'Financiero (lista para pagar)';
    if (d.estado_retorno === 'aprobado') return 'Analista (trámite Vulcano)';
    return 'aprobación';
  };

  const onEnviar = (it: OtroCosto) => {
    // Si la devolución registró un punto de retorno, el que corrige ELIGE:
    // volver directo a quien la devolvió o recorrer toda la cadena de nuevo.
    const destinoDirecto = it.estado === 'devuelto' ? describirRetorno(it) : null;
    if (destinoDirecto) {
      const d = it.devolucion_info!;
      Swal.fire({
        title: '¿Cómo enviar la solicitud?',
        html: `
          <div style="text-align:left;margin:0 0 .7rem">
            <b>${it.consecutivo}</b> fue devuelta por <b>${d.devuelto_por?.nombre || d.devuelto_por?.usuario || ''}</b>
            (${d.devuelto_por?.rol || ''}) cuando ya estaba en <b>${destinoDirecto}</b>.
          </div>
          <div style="text-align:left">
            <label style="display:block;margin-bottom:.55rem;cursor:pointer">
              <input type="radio" name="swal-env-modo" value="directo" checked>
              <b>Retorno directo a ${destinoDirecto}</b> — salta las etapas ya validadas; la revisa quien la devolvió.
            </label>
            <label style="display:block;cursor:pointer">
              <input type="radio" name="swal-env-modo" value="cadena">
              <b>Toda la cadena</b> — pasa de nuevo por aprobación → trámite → pago (si la corrección cambia algo que debe revisarse).
            </label>
          </div>`,
        icon: 'question', showCancelButton: true,
        confirmButtonColor: '#005f56', cancelButtonColor: '#6b7280',
        confirmButtonText: 'Enviar', cancelButtonText: 'Cancelar',
        focusConfirm: false,
        preConfirm: () => {
          const modo = (document.querySelector('input[name="swal-env-modo"]:checked') as HTMLInputElement | null)?.value;
          if (!modo) return Swal.showValidationMessage('Elija cómo enviarla');
          return modo;
        },
      }).then(async (r) => {
        if (!r.isConfirmed) return;
        Swal.fire({ title: 'Procesando...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        try {
          await enviarAprobacion(it.consecutivo!, usuario, '', r.value === 'directo');
          Swal.fire('✅ Listo', r.value === 'directo'
            ? `Enviada de vuelta a ${destinoDirecto}`
            : 'Enviada a aprobación (toda la cadena)', 'success');
          cerrarModal();
          cargarListado();
        } catch (e: any) {
          Swal.fire('Error', extraerErrorApi(e, 'No se pudo realizar la acción'), 'error');
        }
      });
      return;
    }
    accion(() => enviarAprobacion(it.consecutivo!, usuario), it, '¿Enviar a aprobación?', `<b>${it.consecutivo}</b> quedará pendiente de aprobación.`);
  };
  const onAprobar = (it: OtroCosto) => { trackAccion('aprobar_oc'); return accion((obs) => aprobarSolicitud(it.consecutivo!, usuario, obs), it, '¿Aprobar solicitud?', `<b>${it.consecutivo}</b> por ${formatMoney(it.valor_total)}.`, 'text', 'Observación (opcional)'); };
  // Devolución dirigida: desde la bandeja de Financiero (aprobada + trámite OK)
  // se elige a qué etapa devolver — al Analista (su registro en Vulcano) o al
  // creador (datos de la solicitud). En el resto de casos va al creador, como
  // siempre.
  const puedeDevolverATramite = (it: OtroCosto) =>
    (perfil === 'FINANCIERO' || perfil === 'ADMIN') && it.estado === 'aprobado' && it.tramite_vulcano === 'ok';
  const onDevolver = (it: OtroCosto) => {
    trackAccion('devolver_oc');
    if (puedeDevolverATramite(it)) {
      Swal.fire({
        title: '¿Devolver solicitud?',
        html: `
          <div style="text-align:left;margin:0 0 .7rem"><b>${it.consecutivo}</b> — ¿a qué etapa se devuelve?</div>
          <div style="text-align:left">
            <label style="display:block;margin-bottom:.55rem;cursor:pointer">
              <input type="radio" name="swal-dev-destino" value="tramite" checked>
              <b>Analista (trámite Vulcano)</b> — el error fue del registro en Vulcano; corrige y vuelve directo a Financiero.
            </label>
            <label style="display:block;margin-bottom:.7rem;cursor:pointer">
              <input type="radio" name="swal-dev-destino" value="operativo">
              <b>Operativo (creador)</b> — el error es de los datos de la solicitud; vuelve al creador para que los corrija.
            </label>
            <textarea id="swal-dev-motivo" class="swal2-textarea" rows="2" style="margin:0" placeholder="Motivo de devolución (obligatorio)"></textarea>
          </div>`,
        icon: 'warning', showCancelButton: true,
        confirmButtonColor: '#005f56', cancelButtonColor: '#6b7280',
        confirmButtonText: 'Sí, devolver', cancelButtonText: 'Cancelar',
        focusConfirm: false,
        preConfirm: () => {
          const destino = (document.querySelector('input[name="swal-dev-destino"]:checked') as HTMLInputElement | null)?.value;
          const motivo = ((document.getElementById('swal-dev-motivo') as HTMLTextAreaElement)?.value || '').trim();
          if (!destino) return Swal.showValidationMessage('Elija a qué etapa se devuelve');
          if (!motivo) return Swal.showValidationMessage('El motivo de devolución es obligatorio');
          return { destino, motivo };
        },
      }).then(async (r) => {
        if (!r.isConfirmed) return;
        Swal.fire({ title: 'Procesando...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        try {
          await devolverSolicitud(it.consecutivo!, usuario, r.value.motivo, r.value.destino as 'operativo' | 'tramite');
          Swal.fire('✅ Listo', r.value.destino === 'tramite'
            ? 'Devuelta al trámite del Analista; al marcar OK volverá a Financiero'
            : 'Devuelta al creador para corrección', 'success');
          cerrarModal();
          cargarListado();
        } catch (e: any) {
          Swal.fire('Error', extraerErrorApi(e, 'No se pudo realizar la acción'), 'error');
        }
      });
      return;
    }
    accion((obs) => devolverSolicitud(it.consecutivo!, usuario, obs), it, '¿Devolver solicitud?', `<b>${it.consecutivo}</b> volverá al creador para corrección.`, 'textarea', 'Motivo de devolución', true);
  };
  const onRechazar = (it: OtroCosto) => { trackAccion('rechazar_oc'); return accion((obs) => rechazarSolicitud(it.consecutivo!, usuario, obs), it, '¿Rechazar solicitud?', `<b>${it.consecutivo}</b> será rechazada.`, 'textarea', 'Motivo de rechazo', true); };
  const onAnular = (it: OtroCosto) => { trackAccion('anular_oc'); return accion((obs) => anularSolicitud(it.consecutivo!, usuario, obs), it, '¿Anular solicitud?', `<b>${it.consecutivo}</b> será anulada y movida a anulados.`, 'textarea', 'Motivo de anulación', true); };

  const onTramiteVulcano = (it: OtroCosto) => {
    trackAccion('tramite_vulcano_oc');
    const marcarOk = it.tramite_vulcano !== 'ok';
    accion(
      (obs) => marcarTramiteVulcano(it.consecutivo!, usuario, marcarOk ? 'ok' : 'pendiente', obs),
      it,
      marcarOk ? '¿Marcar trámite Vulcano OK?' : '¿Revertir trámite Vulcano?',
      `<b>${it.consecutivo}</b> ${marcarOk ? 'quedará con trámite Vulcano OK y Financiero podrá pagarlo.' : 'volverá a pendiente de trámite; Financiero no podrá pagarlo.'}`,
      'text', 'Observación (opcional)',
    );
  };

  const onPagar = (it: OtroCosto) => {
    Swal.fire({
      title: 'Registrar pago',
      html: `
        <div style="text-align:left;margin-bottom:0.75rem">
          ${formatMoney(it.valor_total)} — <b>${it.consecutivo}</b>${it.manifiesto ? ` · manifiesto <b>${it.manifiesto}</b>` : ''}
        </div>
        <input id="swal-pago-ref" class="swal2-input" style="margin:0.4rem 0" placeholder="Referencia / comprobante (opcional)">
        <input id="swal-pago-vdr" type="number" min="0" max="${it.valor_total}" step="any" class="swal2-input" style="margin:0.4rem 0" placeholder="Valor tras retenciones (opcional)">
        <textarea id="swal-pago-obs" class="swal2-textarea" style="margin:0.4rem 0" rows="2" placeholder="Observaciones del pago (opcional)"></textarea>`,
      icon: 'question', showCancelButton: true,
      confirmButtonColor: '#1d4ed8', cancelButtonColor: '#6b7280',
      confirmButtonText: 'Registrar pago', cancelButtonText: 'Cancelar',
      focusConfirm: false,
      preConfirm: () => {
        const ref = (document.getElementById('swal-pago-ref') as HTMLInputElement)?.value.trim() || '';
        const vdrRaw = (document.getElementById('swal-pago-vdr') as HTMLInputElement)?.value.trim() || '';
        const obs = (document.getElementById('swal-pago-obs') as HTMLTextAreaElement)?.value.trim() || '';
        let vdr: number | undefined;
        if (vdrRaw) {
          vdr = Number(vdrRaw.replace(/\./g, '').replace(',', '.'));
          if (isNaN(vdr) || vdr <= 0) { Swal.showValidationMessage('El valor tras retenciones debe ser un número mayor que cero.'); return false; }
          if (vdr > it.valor_total) { Swal.showValidationMessage(`El valor tras retenciones no puede exceder el total (${formatMoney(it.valor_total)}).`); return false; }
        }
        return { ref, vdr, obs };
      },
    }).then(async (r) => {
      if (!r.isConfirmed) return;
      const { ref, vdr, obs } = r.value as { ref: string; vdr?: number; obs: string };
      trackAccion('pagar_oc');
      Swal.fire({ title: 'Procesando...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
      try {
        await registrarPago({
          consecutivo: it.consecutivo!, usuario,
          referencia: ref, observaciones: obs,
          ...(vdr !== undefined ? { valor_despues_retenciones: vdr } : {}),
        });
        Swal.fire('✅ Pagado', 'Pago registrado y movido al histórico', 'success');
        cerrarModal();
        cargarListado();
      } catch (e: any) {
        Swal.fire('Error', extraerErrorApi(e, 'No se pudo registrar el pago'), 'error');
      }
    });
  };

  const onExportExcel = async () => {
    trackAccion('export_excel', { origen: 'otros_costos' });
    Swal.fire({ title: 'Generando Excel...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const blob = await exportarExcel({
        usuario,
        area: fArea || undefined,
        fecha_inicio: fFechaIni || undefined,
        fecha_fin: fFechaFin || undefined,
        pedido: fPedido || undefined,
        placa: fPlaca || undefined,
        manifiesto: fManifiesto || undefined,
        cliente: fCliente || undefined,
        regional: PERFILES_GLOBALES_OC.includes(perfil) ? (fRegional || undefined) : undefined,
        origen: 'activos',
      });
      const url = window.URL.createObjectURL(blob as unknown as Blob);
      const a = document.createElement('a');
      a.href = url; a.download = `otros_costos_${hoyCol()}.xlsx`;
      document.body.appendChild(a); a.click();
      window.URL.revokeObjectURL(url); document.body.removeChild(a);
      Swal.fire('✅ Listo', 'Excel generado', 'success');
    } catch (e: any) {
      Swal.fire('Error', 'No se pudo generar el Excel', 'error');
    }
  };

  // ── Archivo plano bancario (FINANCIERO/ADMIN) ─────────────────────────────
  const puedeArchivoBancario = perfil === 'ADMIN' || perfil === 'FINANCIERO';

  const toggleSelPago = (consecutivo: string) => {
    setSelPago((prev) => {
      const next = new Set(prev);
      if (next.has(consecutivo)) next.delete(consecutivo); else next.add(consecutivo);
      return next;
    });
  };

  // Marca/desmarca los pagables de la página visible (el checkbox de la cabecera).
  const pagablesPagina = items.filter((it) => it.estado === 'aprobado' && it.tramite_vulcano === 'ok' && it.consecutivo);
  const todosPaginaSeleccionados = pagablesPagina.length > 0
    && pagablesPagina.every((it) => it.consecutivo && selPago.has(it.consecutivo));
  const togglePagina = () => {
    setSelPago((prev) => {
      const next = new Set(prev);
      if (todosPaginaSeleccionados) {
        pagablesPagina.forEach((it) => it.consecutivo && next.delete(it.consecutivo));
      } else {
        pagablesPagina.forEach((it) => it.consecutivo && next.add(it.consecutivo));
      }
      return next;
    });
  };

  // "Seleccionar todos": trae del backend TODOS los pagables que cumplen los
  // filtros (aunque estén en otras páginas) y los marca de una vez.
  const [seleccionandoTodos, setSeleccionandoTodos] = useState(false);
  const onSeleccionarTodos = async () => {
    if (selPago.size > 0) {
      Swal.fire({
        title: '¿Limpiar selección?',
        text: `Ya hay ${selPago.size} consecutivo(s) seleccionado(s). ¿Reemplazar la selección actual con todos los pagables?`,
        icon: 'question', showCancelButton: true,
        confirmButtonColor: '#005f56', cancelButtonColor: '#6b7280',
        confirmButtonText: 'Sí, seleccionar todos', cancelButtonText: 'Cancelar',
      }).then(async (r) => {
        if (r.isConfirmed) await cargarSeleccionTodos();
      });
      return;
    }
    await cargarSeleccionTodos();
  };
  const cargarSeleccionTodos = async () => {
    setSeleccionandoTodos(true);
    try {
      const res = await listarPagables(usuario, {
        fecha_inicio: fFechaIni || undefined,
        fecha_fin: fFechaFin || undefined,
        pedido: fPedido || undefined,
        placa: fPlaca || undefined,
        manifiesto: fManifiesto || undefined,
        cliente: fCliente || undefined,
        regional: PERFILES_GLOBALES_OC.includes(perfil) ? (fRegional || undefined) : undefined,
      });
      if (res.total === 0) {
        Swal.fire('Atención', 'No hay solicitudes aprobadas con trámite Vulcano OK con los filtros actuales.', 'warning');
        return;
      }
      setSelPago(new Set(res.consecutivos));
      Swal.fire(
        '✅ Seleccionados',
        `${res.total} solicitudes listas para pago (${formatMoney(res.valor_total)}). Puede revisar otras páginas: la selección se mantiene.`,
        'success',
      );
    } catch (e: any) {
      Swal.fire('Error', extraerErrorApi(e, 'No se pudo cargar la lista de pagables'), 'error');
    } finally {
      setSeleccionandoTodos(false);
    }
  };

  const onExportPago = async () => {
    if (selPago.size === 0) {
      Swal.fire('Atención', 'Seleccione al menos un consecutivo con el checkbox para generar el archivo de pago.', 'warning');
      return;
    }
    Swal.fire({ title: 'Generando archivo de pago...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const blob = await exportarPago(usuario, Array.from(selPago));
      const url = window.URL.createObjectURL(blob as unknown as Blob);
      const a = document.createElement('a');
      a.href = url; a.download = `pago_otros_costos_${hoyCol()}.xlsx`;
      document.body.appendChild(a); a.click();
      window.URL.revokeObjectURL(url); document.body.removeChild(a);
      Swal.fire('✅ Listo', 'Archivo de pago generado. Las columnas "Valor Despues Retenciones" y "Referencia" van en blanco; se diligencian y luego se sube el mismo archivo para registrar los pagos.', 'success');
    } catch (e: any) {
      Swal.fire('Error', extraerErrorApi(e, 'No se pudo generar el archivo de pago'), 'error');
    }
  };

  const onImportarPago = async (file: File) => {
    trackAccion('importar_pagos');
    setImportando(true);
    Swal.fire({ title: 'Procesando archivo bancario...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const res = await importarPago(usuario, file);
      const okHtml = (res.procesadas || []).map((p) =>
        `<li>✅ <b>${p.consecutivo}</b> → pagada (${p.referencia_bancaria || 'sin referencia'}${p.valor_despues_retenciones != null ? ` · tras retenciones: ${formatMoney(p.valor_despues_retenciones)}` : ''})</li>`,
      ).join('');
      const errHtml = (res.errores || []).map((p) =>
        `<li>❌ <b>${p.consecutivo}</b>: ${p.detalle}</li>`,
      ).join('');
      Swal.fire({
        title: 'Archivo procesado',
        html: `<div style="text-align:left">${okHtml ? `<b>Pagadas:</b><ul>${okHtml}</ul>` : ''}${errHtml ? `<b style="color:#b91c1c">Con error:</b><ul style="color:#b91c1c">${errHtml}</ul>` : ''}`,
        icon: (res.errores || []).length ? 'warning' : 'success',
      });
      setSelPago(new Set());
      cargarListado();
    } catch (e: any) {
      Swal.fire('Error', extraerErrorApi(e, 'No se pudo procesar el archivo'), 'error');
    } finally {
      setImportando(false);
      if (inputArchivoRef.current) inputArchivoRef.current.value = '';
    }
  };

  const paginas = Math.ceil(total / limit) || 1;
  const paginaActual = Math.floor(skip / limit) + 1;

  // ── Render ──────────────────────────────────────────────────────────────────
  // (2026-11-25) Chrome propio (HeaderModulo). Los enlaces de «atrás» SOLO
  // para quienes NO ven el lanzador global (micro-portales): el FINANCIERO
  // vuelve a su Elección y conserva el acceso al informe bancario de Estado
  // de Vehículos. El resto navega con la pestaña lateral (11.ª tanda).
  const enlacesHeader = (): EnlaceModulo[] => {
    if (perfil === 'FINANCIERO') {
      return [
        // (2026-12-11) El hogar del FINANCIERO es la Torre de Control (antes
        // /EleccionFinanciero, que ahora redirige igual al hub).
        { etiqueta: '⬅ Inicio', ruta: '/Modulos' },
        { etiqueta: 'Estado de Vehículos', ruta: '/EstadoVehiculos' },
      ];
    }
    return [];
  };

  return (
    <div className="OC-layout">
      <HeaderModulo
        titulo="Otros Costos"
        subtitulo="Solicitudes, aprobaciones y pagos de costos adicionales"
        enlaces={enlacesHeader()}
      />

      <main className="OC-main">
        <div className="OC-header">
          <div>
            <span className="OC-subtitle">{total} solicitud{total !== 1 ? 'es' : ''}</span>
          </div>
          {puedeCrear && <button className="OC-btn OC-btnNew" onClick={abrirNuevo}><FaPlus /> Nueva solicitud</button>}
        </div>

        {/* Filtros */}
        <div className="OC-filtros">
          <div className="OC-filtroGroup">
            <FaCalendarAlt className="OC-filtroIcon" />
            <label>Desde</label>
            <input type="date" className="OC-dateInput" style={{ width: 'auto' }} value={fFechaIni} onChange={(e) => setFFechaIni(e.target.value)} />
            <label>Hasta</label>
            <input type="date" className="OC-dateInput" style={{ width: 'auto' }} value={fFechaFin} onChange={(e) => setFFechaFin(e.target.value)} />
            <label>Área</label>
            <select className="OC-select" style={{ width: 'auto' }} value={fArea} onChange={(e) => setFArea(e.target.value)}>
              <option value="">Todas</option>
              {(Object.keys(EN_MANOS) as (keyof typeof EN_MANOS)[]).map((a) => (
                <option key={a} value={a}>{EN_MANOS[a].etiqueta}</option>
              ))}
            </select>
            {PERFILES_GLOBALES_OC.includes(perfil) && (
              <select className="OC-select" style={{ width: 'auto' }} value={fRegional} onChange={(e) => setFRegional(e.target.value)}>
                <option value="">Todas las regionales</option>
                {CENTROS_DISTRIBUCION_OC.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            )}
            <input className="OC-input" style={{ maxWidth: '160px' }} placeholder="Pedido" value={fPedido} onChange={(e) => setFPedido(e.target.value)} />
            <input className="OC-input" style={{ maxWidth: '120px' }} placeholder="Placa" value={fPlaca} onChange={(e) => setFPlaca(e.target.value)} />
            <input className="OC-input" style={{ maxWidth: '140px' }} placeholder="Manifiesto" value={fManifiesto} onChange={(e) => setFManifiesto(e.target.value)} />
            {/* Con alcance por cliente restringido (COORDINADOR/CONTROL) sólo se ofrecen los del alcance */}
            <select className="OC-select" style={{ width: 'auto' }} value={fCliente} onChange={(e) => setFCliente(e.target.value)}>
              <option value="">Todos los clientes</option>
              {(alcance && !alcance.todos ? alcance.clientes : clientes).map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            {/* Si ya está en la página 1 hay que consultar explícito; si no, el setSkip(0)
                dispara el useEffect de paginación (evita doble fetch con skip viejo). */}
            <button className="OC-btn OC-btnPrimary" onClick={() => { if (skip === 0) cargarListado(); else setSkip(0); }}><FaSearch /> Buscar</button>
            <button className="OC-btn OC-btnExcel" onClick={onExportExcel}><FaFileExcel /> Excel</button>
            {puedeArchivoBancario && (
              <>
                <button
                  className="OC-btn OC-btnExcel" style={{ background: '#1d4ed8' }}
                  onClick={onSeleccionarTodos}
                  disabled={seleccionandoTodos}
                  title="Marca TODAS las solicitudes listas para pago que cumplen los filtros (incluye las de otras páginas)"
                >
                  <FaCheck /> {seleccionandoTodos ? 'Seleccionando...' : 'Seleccionar todos'}
                </button>
                {selPago.size > 0 && (
                  <button
                    className="OC-btn OC-btnExcel" style={{ background: '#6b7280' }}
                    onClick={() => setSelPago(new Set())}
                    title="Limpia la selección de consecutivos"
                  >
                    <FaTimes /> Limpiar ({selPago.size})
                  </button>
                )}
                <button className="OC-btn OC-btnExcel" style={{ background: '#1d4ed8' }} onClick={onExportPago} title="Genera el archivo plano bancario de los consecutivos seleccionados (aprobados + trámite OK)">
                  <FaUniversity /> Archivo pago {selPago.size > 0 ? `(${selPago.size})` : ''}
                </button>
                <button
                  className="OC-btn OC-btnExcel" style={{ background: '#0d9488' }}
                  onClick={() => inputArchivoRef.current?.click()}
                  disabled={importando}
                  title="Sube el archivo bancario con Valor Despues Retenciones y Referencia diligenciados: registra los pagos y pasa las solicitudes al histórico"
                >
                  <FaFileUpload /> Subir pago
                </button>
                <input
                  ref={inputArchivoRef} type="file" accept=".xlsx,.xls" style={{ display: 'none' }}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) onImportarPago(f); }}
                />
              </>
            )}
          </div>
        </div>

        {cargando ? (
          <div className="OC-loading"><div className="OC-spinner" /><span>Cargando...</span></div>
        ) : items.length === 0 ? (
          <div className="OC-emptyState">
            <FaWallet />
            <h3>No hay solicitudes</h3>
            <p>{perfil === 'FINANCIERO' ? 'No hay solicitudes aprobadas pendientes de pago.' : 'Cree una nueva solicitud de otro costo para comenzar.'}</p>
          </div>
        ) : (
          <div className="OC-tableContainer">
            <table className="OC-table">
              <thead>
                <tr>
                  {puedeArchivoBancario && (
                    <th style={{ width: '34px' }} title="Seleccionar los pagables de esta página">
                      <input
                        type="checkbox"
                        checked={todosPaginaSeleccionados}
                        onChange={togglePagina}
                        disabled={pagablesPagina.length === 0}
                      />
                    </th>
                  )}
                  <th>Consecutivo</th><th>Fecha</th><th>Pedido Vulcano</th><th>Cliente</th>
                  <th>Placa</th><th>Manifiesto</th><th>Tipo Costo</th><th>Valor Total</th>
                  <th>Estado</th><th>Área</th><th>Creado por</th><th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr><td colSpan={puedeArchivoBancario ? 13 : 12} className="OC-empty">No se encontraron solicitudes</td></tr>
                ) : items.map((it) => {
                  const pagable = it.estado === 'aprobado' && it.tramite_vulcano === 'ok';
                  return (
                  <tr key={it._id}>
                    {puedeArchivoBancario && (
                      <td style={{ textAlign: 'center' }}>
                        <input
                          type="checkbox"
                          disabled={!pagable}
                          checked={!!it.consecutivo && selPago.has(it.consecutivo)}
                          onChange={() => it.consecutivo && toggleSelPago(it.consecutivo)}
                          title={pagable ? 'Seleccionar para el archivo de pago' : 'Solo aprobadas con trámite Vulcano OK'}
                        />
                      </td>
                    )}
                    <td className="OC-cellMono"><button className="OC-consecutivoLink" onClick={() => abrirDetalle(it)}>{it.consecutivo}</button></td>
                    <td style={{ fontSize: '0.8rem', color: '#475569', whiteSpace: 'nowrap' }}>{formatFecha(it.created_at)}</td>
                    <td className="OC-truncate" style={{ color: '#2563eb', fontWeight: 600 }} title={it.pedido_vulcano_original}>{it.pedido_vulcano_original || '-'}</td>
                    <td className="OC-truncate" title={it.datos_servicio?.cliente}>{it.datos_servicio?.cliente || '-'}</td>
                    <td>{it.datos_servicio?.placa || '-'}</td>
                    <td>{it.manifiesto || it.datos_servicio?.manifiesto || '-'}</td>
                    <td className="OC-truncate" title={(it.costos || []).map((c) => c.tipo_costo).join(', ')}>
                      {(it.costos || []).map((c) => c.tipo_costo).join(', ') || '-'}
                    </td>
                    <td style={{ fontWeight: 700, color: '#005f56' }}>{formatMoney(it.valor_total)}</td>
                    <td>
                      {estadoBadge(it.estado)}
                      {it.devolucion_info && (
                        <div
                          className="OC-devolucionHint"
                          title={`Motivo: ${it.devolucion_info.motivo || ''}`}
                        >
                          ↩ a {it.devolucion_info.etapa === 'tramite' ? 'trámite Analista' : 'creador'}
                          {describirRetorno(it) ? ` · tras corregir puede volver a ${describirRetorno(it)}` : ''}
                        </div>
                      )}
                    </td>
                    <td><AreaCelda it={it} /></td>
                    <td>{it.creado_por?.nombre || it.creado_por?.usuario || it.usuario_registro || '-'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="OC-btnAction" title="Detalle" style={{ background: '#334155' }} onClick={() => abrirDetalle(it)}><FaEye /></button>
                      {puedeEditar(it) && <button className="OC-btnAction" title="Editar" style={{ background: '#2563eb' }} onClick={() => abrirEditar(it)}><FaEdit /></button>}
                      {/* Anular directo desde la fila (2026-10-27): ADMIN sobre
                          cualquiera no pagada/anulada; OPERATIVO sólo sus propias
                          borradores/devueltas. Pide motivo y la mueve a
                          anulados_otros_costos. */}
                      {puedeAnular(it) && (
                        <button className="OC-btnAction" title="Anular solicitud" style={{ background: '#b91c1c' }} onClick={() => onAnular(it)}><FaBan /></button>
                      )}
                      {puedeMarcarTramite && it.estado === 'aprobado' && it.tramite_vulcano !== 'ok' && <button className="OC-btnAction" title="Marcar trámite Vulcano OK" style={{ background: '#0d9488' }} onClick={() => onTramiteVulcano(it)}><FaCheck /></button>}
                      {perfil === 'ADMIN' && it.estado === 'aprobado' && it.tramite_vulcano === 'ok' && <button className="OC-btnAction" title="Revertir trámite Vulcano" style={{ background: '#6b7280' }} onClick={() => onTramiteVulcano(it)}><FaUndo /></button>}
                      {puedePagar && it.estado === 'aprobado' && it.tramite_vulcano === 'ok' && <button className="OC-btnAction" title="Registrar pago" style={{ background: '#1d4ed8' }} onClick={() => onPagar(it)}><FaMoneyBillWave /></button>}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>

            <div className="OC-pagination">
              <span className="OC-paginationInfo">
                Página {paginaActual} de {paginas} · {total} registro{total !== 1 ? 's' : ''}
              </span>
              <div className="OC-filtroGroup">
                <button className="OC-btn OC-btnGhost" disabled={skip === 0} onClick={() => setSkip(Math.max(0, skip - limit))}>Anterior</button>
                <button className="OC-btn OC-btnGhost" disabled={skip + limit >= total} onClick={() => setSkip(skip + limit)}>Siguiente</button>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="OC-footer">
        <div className="OC-footerInner">
          <div className="OC-footerBrand"><Image src={logo} alt="Integra" height={28} /><span>Integra Cadena de Servicios S.A.S.</span></div>
          <span className="OC-footerCopy">© {new Date().getFullYear()} Integra</span>
        </div>
      </footer>

      {/* ── Modal detalle + acciones ── */}
      {modalMode === 'detalle' && detalle && (
        <div className="OC-modalOverlay"
          onMouseDown={(e) => setMouseDownOnBackdrop(e.target === e.currentTarget)}
          onClick={(e) => { if (e.target === e.currentTarget && mouseDownOnBackdrop) cerrarModal(); }}
        >
          <div className="OC-modalBox" onClick={(e) => e.stopPropagation()}>
            <div className="OC-modalHeader">
              <div>
                <h2 className="OC-modalTitle">{detalle.consecutivo}</h2>
                <div className="OC-modalSubtitle">
                  {detalle.pedido_vulcano_original} · {formatMoney(detalle.valor_total)} · {estadoBadge(detalle.estado)}
                </div>
                <ManosDe it={detalle} className="OC-enManosModal" />
              </div>
              <button className="OC-modalClose" onClick={cerrarModal}><FaTimes /></button>
            </div>

            <div className="OC-modalSection">Información del pedido y servicio</div>
            <div className="OC-modalGrid">
              <Campo label="Pedido Vulcano" v={detalle.pedido_encontrado ? `✓ ${detalle.pedido_vulcano_original}` : `⚠ No encontrado — ${detalle.pedido_vulcano_original}`} />
              <Campo label="Cliente" v={detalle.datos_servicio?.cliente} />
              <Campo label="Centro distribución" v={detalle.datos_servicio?.centro_distribucion} />
              <Campo label="Fecha servicio" v={detalle.datos_servicio?.fecha_servicio ? formatFecha(detalle.datos_servicio.fecha_servicio) : '-'} />
              <Campo label="Piezas" v={detalle.datos_servicio?.piezas} />
              <Campo label="Peso real" v={Number(detalle.datos_servicio?.peso_real || 0).toLocaleString('es-CO')} />
              <Campo label="Tipo vehículo" v={detalle.datos_servicio?.tipo_vehiculo} />
              <Campo label="Placa" v={detalle.datos_servicio?.placa} />
              <Campo label="Municipio destino" v={detalle.datos_servicio?.municipio_destino} />
              <Campo label="Departamento" v={detalle.datos_servicio?.departamento_destino} />
              <Campo label="Transportador" v={detalle.datos_servicio?.transportador} />
              <Campo label="Manifiesto" destacado v={detalle.manifiesto || detalle.datos_servicio?.manifiesto} />
            </div>

            <div className="OC-modalSection">Conceptos del costo</div>
            <div className="OC-tableContainer" style={{ boxShadow: 'none' }}>
              <table className="OC-table" style={{ minWidth: 0 }}>
                <thead><tr><th>Tipo</th><th>Descripción</th><th>Proveedor</th><th>OC Proveedor</th><th>Aforador</th><th>Tel. Aforador</th><th style={{ textAlign: 'right' }}>Valor</th></tr></thead>
                <tbody>
                  {(detalle.costos || []).map((c, i) => (
                    <tr key={i}><td>{c.tipo_costo}</td><td>{c.descripcion}</td><td>{c.proveedor || '-'}</td><td>{c.oc_proveedor || '-'}</td><td>{c.aforador || '-'}</td><td>{c.telefono_aforador || '-'}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{formatMoney(c.valor)}</td></tr>
                  ))}
                  <tr><td colSpan={6} style={{ textAlign: 'right', fontWeight: 700 }}>Total</td><td style={{ textAlign: 'right', fontWeight: 800, color: '#005f56' }}>{formatMoney(detalle.valor_total)}</td></tr>
                </tbody>
              </table>
            </div>
            {detalle.observaciones && <div style={{ marginTop: '0.5rem', fontSize: '0.85rem' }}><b>Observaciones:</b> {detalle.observaciones}</div>}

            <div className="OC-modalSection">Información bancaria</div>
            <div className="OC-modalGrid">
              <Campo label="Banco" v={detalle.datos_bancarios?.banco} />
              <Campo label="Tipo cuenta" v={detalle.datos_bancarios?.tipo_cuenta} />
              <Campo label="Número cuenta" v={detalle.datos_bancarios?.numero_cuenta} />
              <Campo label="Tipo ID titular" v={detalle.datos_bancarios?.tipo_id_titular} />
              <Campo label={detalle.datos_bancarios?.tipo_id_titular === 'NIT' ? 'NIT titular' : 'Cédula titular'} v={detalle.datos_bancarios?.cedula_titular} />
              <Campo label="Nombre titular" v={detalle.datos_bancarios?.nombre_titular} />
              <Campo label="Conductor" v={detalle.conductor?.nombre} />
              <Campo label="Teléfono conductor" v={detalle.conductor?.telefono} />
            </div>

            {(detalle.adjuntos?.length ?? 0) > 0 && (
              <>
                <div className="OC-modalSection">Adjuntos ({detalle.adjuntos!.length})</div>
                <div className="OC-adjList">
                  {detalle.adjuntos!.map((a) => (
                    <a key={a.url} className="OC-adjItem" href={a.url} target="_blank" rel="noopener noreferrer">
                      <FaPaperclip /> <span className="OC-adjNombre">{a.nombre}</span>
                      <span className="OC-adjMeta">{formatTamano(a.tamano)}</span>
                    </a>
                  ))}
                </div>
              </>
            )}

            {(detalle.aprobacion?.usuario || detalle.pago?.usuario) && (
              <>
                <div className="OC-modalSection">Aprobación / Pago</div>
                <div className="OC-modalGrid">
                  <Campo label="Aprobado por" v={detalle.aprobacion?.nombre || detalle.aprobacion?.usuario} />
                  <Campo label="Rol aprobación" v={detalle.aprobacion?.rol} />
                  <Campo label="Fecha aprobación" v={detalle.aprobacion?.fecha ? formatFecha(detalle.aprobacion.fecha) : '-'} />
                  <Campo label="Pagado por" v={detalle.pago?.nombre || detalle.pago?.usuario} />
                  <Campo label="Fecha pago" v={detalle.pago?.fecha_pago ? formatFecha(detalle.pago.fecha_pago) : '-'} />
                  <Campo label="Referencia" v={detalle.pago?.referencia} />
                  <Campo label="Valor tras retenciones" v={detalle.valor_despues_retenciones != null ? formatMoney(detalle.valor_despues_retenciones) : (detalle.pago?.valor_despues_retenciones != null ? formatMoney(detalle.pago.valor_despues_retenciones) : '-')} />
                  <Campo label="Observaciones pago" v={detalle.pago?.observaciones} />
                  <Campo label="Trámite Vulcano" v={detalle.tramite_vulcano === 'ok' ? 'OK' : (detalle.tramite_vulcano === 'pendiente' ? 'Pendiente' : '-')} />
                  <Campo label="Tramitado por" v={detalle.tramite_vulcano_info?.nombre || detalle.tramite_vulcano_info?.usuario} />
                </div>
              </>
            )}

            {detalle.devolucion_info && (
              <div className="OC-avisoDevolucion">
                ↩ Devuelta a <b>{detalle.devolucion_info.etapa === 'tramite' ? 'trámite del Analista' : 'creador'}</b> por{' '}
                <b>{detalle.devolucion_info.devuelto_por?.nombre || detalle.devolucion_info.devuelto_por?.usuario}</b>
                {' '}({detalle.devolucion_info.devuelto_por?.rol}) — “{detalle.devolucion_info.motivo}”
                {describirRetorno(detalle) && (
                  <> · al corregir y reenviar puede volver <b>directo a {describirRetorno(detalle)}</b> o por toda la cadena</>
                )}
              </div>
            )}

            <div className="OC-modalSection">Trazabilidad</div>
            <div className="OC-timeline">
              {(detalle.historial_movimientos || []).slice().reverse().map((m, i) => (
                <div className="OC-timelineItem" key={i}>
                  <span className="OC-timelineDot" />
                  <div>
                    <span className="OC-timelineAccion">{m.accion.replace(/_/g, ' ')}</span>
                    {m.estado_nuevo ? ` → ${m.estado_nuevo}` : ''}
                    <div className="OC-timelineMeta">{m.nombre_usuario || m.usuario} ({m.rol}) · {formatFecha(m.fecha)} {m.ip ? `· IP ${m.ip}` : ''}</div>
                    {m.observacion && <div className="OC-timelineMeta">“{m.observacion}”</div>}
                  </div>
                </div>
              ))}
            </div>

            {/* Acciones según rol/estado */}
            <div className="OC-actions">
              {puedeEditar(detalle) && <button className="OC-btn OC-btnGhost" onClick={() => { cerrarModal(); abrirEditar(detalle); }}><FaEdit /> Editar</button>}
              {puedeCrear && ['borrador', 'devuelto'].includes(detalle.estado) && <button className="OC-btn OC-btnPrimary" onClick={() => onEnviar(detalle)}><FaPaperPlane /> Enviar a aprobación</button>}
              {puedeAprobar(detalle.valor_total) && detalle.estado === 'pendiente_aprobacion' && <button className="OC-btn OC-btnPrimary" style={{ background: '#16a34a' }} onClick={() => onAprobar(detalle)}><FaCheck /> Aprobar</button>}
              {puedeDevolver(detalle) && <button className="OC-btn OC-btnGhost" style={{ color: '#c2410c' }} onClick={() => onDevolver(detalle)}><FaUndo /> Devolver</button>}
              {puedeRechazar(detalle) && <button className="OC-btn OC-btnGhost" style={{ color: '#b91c1c' }} onClick={() => onRechazar(detalle)}><FaBan /> Rechazar</button>}
              {/* Trámite Vulcano: marcar OK lo ve el analista/admin; revertir solo el ADMIN
                  (una vez OK, la solicitud ya pasó a la bandeja de Financiero y el analista no debe tocarla). */}
              {puedeMarcarTramite && detalle.estado === 'aprobado' && detalle.tramite_vulcano !== 'ok' && (
                <button className="OC-btn OC-btnPrimary" style={{ background: '#0d9488' }} onClick={() => onTramiteVulcano(detalle)}><FaCheck /> Trámite Vulcano OK</button>
              )}
              {perfil === 'ADMIN' && detalle.estado === 'aprobado' && detalle.tramite_vulcano === 'ok' && (
                <button className="OC-btn OC-btnGhost" onClick={() => onTramiteVulcano(detalle)}><FaUndo /> Revertir trámite</button>
              )}
              {puedePagar && detalle.estado === 'aprobado' && detalle.tramite_vulcano === 'ok' && <button className="OC-btn OC-btnNew" onClick={() => onPagar(detalle)}><FaMoneyBillWave /> Registrar pago</button>}
              {puedeAnular(detalle) && <button className="OC-btn OC-btnGhost" style={{ color: '#b91c1c' }} onClick={() => onAnular(detalle)}><FaBan /> Anular</button>}
            </div>
          </div>
        </div>
      )}

      {/* ── Modal crear / editar ── */}
      {modalMode === 'form' && (
        <div className="OC-modalOverlay"
          onMouseDown={(e) => setMouseDownOnBackdrop(e.target === e.currentTarget)}
          onClick={(e) => { if (e.target === e.currentTarget && mouseDownOnBackdrop) cerrarModal(); }}
        >
          <div className="OC-modalBox" onClick={(e) => e.stopPropagation()}>
            <div className="OC-modalHeader">
              <div>
                <h2 className="OC-modalTitle">{form.consecutivo ? `Editar ${form.consecutivo}` : 'Nueva solicitud de otro costo'}</h2>
                <div className="OC-modalSubtitle">Complete la información del costo</div>
              </div>
              <button className="OC-modalClose" onClick={cerrarModal}><FaTimes /></button>
            </div>

            {/* Motivo de devolución visible para el operativo al corregir */}
            {motivoDevolucion && detalle?.estado === 'devuelto' && (
              <div className="OC-warn" style={{ marginBottom: '0.75rem' }}>
                <b>Devolución:</b> {motivoDevolucion}
                <div style={{ fontSize: '0.8rem', marginTop: '0.25rem' }}>Corrija lo indicado y vuelva a enviar.</div>
              </div>
            )}

            {/* Sección 1: pedido y servicio */}
            <div className="OC-modalSection">1. Pedido de Vulcano y servicio</div>
            <div className="OC-field" style={{ marginBottom: '0.5rem' }}>
              <label className="OC-label">Pedido de Vulcano</label>
              <div className="OC-filtroGroup" style={{ paddingLeft: 0 }}>
                <input className="OC-input" placeholder="Ej: 00120795" value={form.pedido_vulcano_original} onChange={(e) => setForm({ ...form, pedido_vulcano_original: e.target.value })} />
                <button className="OC-btn OC-btnPrimary" onClick={handleBuscarPedidos} disabled={buscando}><FaSearch /> {buscando ? 'Buscando...' : 'Buscar'}</button>
              </div>
            </div>

            {busqueda && (
              <div className="OC-resultBox">
                {busqueda.pedidos_encontrados.length > 0 ? (
                  <>
                    <div className="OC-resultFound">✓ Pedido encontrado</div>
                    <table className="OC-table" style={{ minWidth: 0, marginTop: '0.4rem' }}>
                      <thead><tr><th></th><th>Pedido</th><th>Cliente</th><th>Destino</th><th>Placa</th><th>Piezas</th><th>Peso</th></tr></thead>
                      <tbody>
                        {busqueda.pedidos_encontrados.map((p) => (
                          <tr key={p._id_origen}>
                            <td><input type="checkbox" checked={seleccionados.has(p._id_origen)} onChange={() => toggleSeleccion(p._id_origen)} /></td>
                            <td className="OC-cellMono">{p.pedido_vulcano}</td>
                            <td>{p.cliente}</td>
                            <td>{p.municipio_destino}</td>
                            <td>{p.placa}</td>
                            <td>{p.piezas}</td>
                            <td>{Number(p.peso_real || 0).toLocaleString('es-CO')}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                ) : <div className="OC-resultNotFound">⚠ Ningún pedido encontrado. Debe diligenciar los campos manualmente.</div>}
                {busqueda.pedidos_no_encontrados.length > 0 && (
                  <div style={{ marginTop: '0.3rem', fontSize: '0.8rem', color: '#b91c1c' }}>No encontrados: {busqueda.pedidos_no_encontrados.join(', ')}</div>
                )}
                {busqueda.advertencia_servicios_diferentes && (
                  <div className="OC-warn">⚠ Los pedidos encontrados difieren en: {Object.keys(busqueda.diferencias).join(', ')}. Verifique que sean del mismo servicio.</div>
                )}
                {!form.pedido_encontrado && (
                  <input className="OC-input" style={{ marginTop: '0.4rem' }} placeholder="Motivo por el cual se continúa sin el pedido (obligatorio)" value={form.motivo_no_encontrado} onChange={(e) => setForm({ ...form, motivo_no_encontrado: e.target.value.toUpperCase() })} />
                )}
              </div>
            )}

            <div className="OC-formGrid" style={{ marginTop: '0.5rem' }}>
              <div className="OC-field">
                <label className="OC-label">Cliente</label>
                <select className="OC-select" value={form.datos_servicio.cliente} onChange={(e) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, cliente: e.target.value } })}>
                  <option value="">Seleccione un cliente...</option>
                  {clientes.map((c) => <option key={c} value={c}>{c}</option>)}
                  {form.datos_servicio.cliente && !clientes.includes(form.datos_servicio.cliente) && (
                    <option value={form.datos_servicio.cliente}>{form.datos_servicio.cliente}</option>
                  )}
                </select>
              </div>
              <div className="OC-field">
                <label className="OC-label">Centro distribución</label>
                <select className="OC-select" value={form.datos_servicio.centro_distribucion} onChange={(e) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, centro_distribucion: e.target.value } })}>
                  <option value="">Seleccione...</option>
                  {CENTROS_DISTRIBUCION_OC.map((c) => <option key={c} value={c}>{c}</option>)}
                  {form.datos_servicio.centro_distribucion && !CENTROS_DISTRIBUCION_OC.includes(form.datos_servicio.centro_distribucion) && (
                    <option value={form.datos_servicio.centro_distribucion}>{form.datos_servicio.centro_distribucion}</option>
                  )}
                </select>
              </div>
              <FieldText label="Fecha servicio" type="date" value={form.datos_servicio.fecha_servicio} onChange={(v) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, fecha_servicio: v } })} />
              <FieldText label="Piezas" type="number" value={String(form.datos_servicio.piezas)} onChange={(v) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, piezas: Number(v) || 0 } })} />
              <FieldText label="Peso real" type="number" value={String(form.datos_servicio.peso_real)} onChange={(v) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, peso_real: Number(v) || 0 } })} />
              <div className="OC-field">
                <label className="OC-label">Tipo vehículo</label>
                <select className="OC-select" value={form.datos_servicio.tipo_vehiculo} onChange={(e) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, tipo_vehiculo: e.target.value } })}>
                  <option value="">Seleccione...</option>
                  {TIPOS_VEHICULO_OC.map((t) => <option key={t} value={t}>{t}</option>)}
                  {form.datos_servicio.tipo_vehiculo && !TIPOS_VEHICULO_OC.includes(form.datos_servicio.tipo_vehiculo) && (
                    <option value={form.datos_servicio.tipo_vehiculo}>{form.datos_servicio.tipo_vehiculo}</option>
                  )}
                </select>
              </div>
              <FieldText
                label="Placa"
                mayusculas
                maxLength={6}
                value={form.datos_servicio.placa}
                onChange={(v) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, placa: v.replace(/[^A-Za-z0-9]/g, '').toUpperCase() } })}
                onBlur={() => autollenarPorPlaca(form.datos_servicio.placa)}
              />
              <FieldText label="Municipio destino" mayusculas value={form.datos_servicio.municipio_destino} onChange={(v) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, municipio_destino: v } })} />
              <FieldText label="Departamento destino" mayusculas value={form.datos_servicio.departamento_destino} onChange={(v) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, departamento_destino: v } })} />
              <FieldText label="Transportador / proveedor" mayusculas value={form.datos_servicio.transportador} onChange={(v) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, transportador: v } })} />
              <FieldText label="Manifiesto" destacado value={form.datos_servicio.manifiesto} onChange={(v) => setForm({ ...form, datos_servicio: { ...form.datos_servicio, manifiesto: v } })} onBlur={() => advertirManifiesto(form.datos_servicio.manifiesto)} maxLength={15} soloNumeros />
            </div>

            {/* Sección 2: costos */}
            <div className="OC-modalSection">2. Información del otro costo</div>
            {form.costos.map((c, i) => {
              const esAforo = (c.tipo_costo || '').trim().toUpperCase() === TIPO_COSTO_AFORADOR;
              return (
              <div className="OC-costRow" key={i}>
                <div className="OC-field">
                  <label className="OC-label">Tipo de costo *</label>
                  <select
                    className="OC-select"
                    value={c.tipo_costo}
                    onChange={(e) => {
                      const t = e.target.value;
                      // (2026-11-04) AFORO usa aforador (no proveedor) y viceversa:
                      // al cambiar de tipo se limpia lo que no aplica para no guardar datos huérfanos.
                      setForm((f) => ({ ...f, costos: f.costos.map((cc, j) => j === i ? {
                        ...cc,
                        tipo_costo: t,
                        ...(t.toUpperCase() === TIPO_COSTO_AFORADOR
                          ? { proveedor: '', oc_proveedor: '' }
                          : { aforador: '', telefono_aforador: '' }),
                      } : cc) }));
                    }}
                  >
                    <option value="">Seleccione...</option>
                    {tiposCosto.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div className="OC-field">
                  <label className="OC-label">Valor *</label>
                  <input className="OC-input" type="number" min={0} max={LIMITE_VALOR_TOTAL} value={c.valor || ''} onChange={(e) => {
                    const v = e.target.value;
                    updateCosto(i, 'valor', v === '' ? '' : Math.min(Number(v), LIMITE_VALOR_TOTAL));
                  }} onWheel={(e) => e.currentTarget.blur()} />
                </div>
                {esAforo ? (
                  /* (2026-11-04) AFORO: aforador + teléfono en lugar de proveedor (opcionales) */
                  <>
                    <div className="OC-field">
                      <label className="OC-label">Aforador</label>
                      {/* (2026-11-04) Autocompletar con los aforadores ya usados
                          (datalist: muestra sugerencias Y admite nombre nuevo). */}
                      <input
                        className="OC-input"
                        placeholder="Nombre del aforador (opcional)"
                        maxLength={80}
                        list="OC-aforadores"
                        value={c.aforador || ''}
                        onChange={(e) => updateCosto(i, 'aforador', e.target.value.toUpperCase())}
                      />
                    </div>
                    <div className="OC-field">
                      <label className="OC-label">Teléfono del aforador</label>
                      <input
                        className="OC-input"
                        placeholder="Ej: 3101234567 (opcional)"
                        maxLength={15}
                        value={c.telefono_aforador || ''}
                        onChange={(e) => updateCosto(i, 'telefono_aforador', e.target.value.replace(/\D/g, ''))}
                      />
                    </div>
                  </>
                ) : (
                <div className="OC-field">
                  <label className="OC-label">
                    {TIPOS_COSTO_REQUIEREN_PROVEEDOR.includes((c.tipo_costo || '').trim().toUpperCase()) ? 'Proveedor *' : 'Proveedor'}
                  </label>
                  <select
                    className="OC-select"
                    style={TIPOS_COSTO_REQUIEREN_PROVEEDOR.includes((c.tipo_costo || '').trim().toUpperCase()) && !(c.proveedor || '').trim() ? { borderColor: '#dc2626' } : undefined}
                    value={c.proveedor || ''}
                    onChange={(e) => updateCosto(i, 'proveedor', e.target.value.toUpperCase())}
                  >
                    <option value="">Seleccione...</option>
                    {proveedores.map((p) => <option key={p} value={p}>{p}</option>)}
                    {c.proveedor && !proveedores.includes(c.proveedor) && (
                      <option value={c.proveedor}>{c.proveedor}</option>
                    )}
                  </select>
                </div>
                )}
                <button className="OC-btnAction" title="Quitar" style={{ background: '#dc2626', alignSelf: 'end' }} onClick={() => removeCosto(i)}><FaTrash /></button>
                {(c.proveedor || '').trim() && (
                  <div className="OC-field" style={{ gridColumn: '1 / -1' }}>
                    <label className="OC-label">OC del proveedor ({c.proveedor})</label>
                    <input
                      className="OC-input"
                      placeholder="Orden de compra del proveedor (opcional)"
                      maxLength={50}
                      value={c.oc_proveedor || ''}
                      onChange={(e) => updateCosto(i, 'oc_proveedor', e.target.value.toUpperCase())}
                    />
                  </div>
                )}
                <div className="OC-field" style={{ gridColumn: '1 / -1' }}>
                  <label className="OC-label">Descripción *</label>
                  {/* (2026-10-20, pedido del usuario) Un poco más alta: antes
                      rows=2 y se veía muy pequeña para escribir cómodo. */}
                  <textarea className="OC-textarea" rows={4} value={c.descripcion} onChange={(e) => updateCosto(i, 'descripcion', e.target.value.toUpperCase())} />
                </div>
              </div>
              );
            })}
            <datalist id="OC-aforadores">
              {aforadores.map((a) => <option key={a} value={a} />)}
            </datalist>
            <button className="OC-btn OC-btnGhost OC-costAdd" onClick={addCosto}><FaPlus /> Agregar concepto</button>
            <div className="OC-resumen">
              <span>Valor total</span>
              <span className="OC-resumenTotal">{formatMoney(valorTotal)}</span>
            </div>
            {/* Sección 3: bancario */}
            <div className="OC-modalSection">3. Información bancaria</div>
            <div className="OC-formGrid">
              <div className="OC-field">
                <label className="OC-label">Banco *</label>
                <select className="OC-select" value={form.datos_bancarios.banco} onChange={(e) => setForm({ ...form, datos_bancarios: { ...form.datos_bancarios, banco: e.target.value } })}>
                  <option value="">Seleccione...</option>
                  {bancos.map((b) => <option key={b.nombre} value={b.nombre}>{b.nombre}</option>)}
                  {form.datos_bancarios.banco && !bancos.some((b) => b.nombre === form.datos_bancarios.banco) && (
                    <option value={form.datos_bancarios.banco}>{form.datos_bancarios.banco}</option>
                  )}
                </select>
              </div>
              <div className="OC-field">
                <label className="OC-label">Tipo de cuenta</label>
                <select className="OC-select" value={form.datos_bancarios.tipo_cuenta} onChange={(e) => setForm({ ...form, datos_bancarios: { ...form.datos_bancarios, tipo_cuenta: e.target.value } })}>
                  <option value="">Seleccione...</option>
                  {tiposCuenta.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <FieldText label="Número de cuenta *" soloNumeros value={form.datos_bancarios.numero_cuenta} onChange={(v) => setForm({ ...form, datos_bancarios: { ...form.datos_bancarios, numero_cuenta: v } })} />
              <div className="OC-field">
                <label className="OC-label">Tipo de identificación del titular *</label>
                <select className="OC-select" value={form.datos_bancarios.tipo_id_titular} onChange={(e) => setForm({ ...form, datos_bancarios: { ...form.datos_bancarios, tipo_id_titular: e.target.value } })}>
                  <option value="">Seleccione...</option>
                  <option value="CC">CC</option>
                  <option value="NIT">NIT</option>
                </select>
              </div>
              <FieldText label={form.datos_bancarios.tipo_id_titular === 'NIT' ? 'NIT del titular *' : 'Cédula del titular *'} soloNumeros value={form.datos_bancarios.cedula_titular} onChange={(v) => setForm({ ...form, datos_bancarios: { ...form.datos_bancarios, cedula_titular: v } })} />
              <FieldText label="Nombre del titular *" mayusculas value={form.datos_bancarios.nombre_titular} onChange={(v) => setForm({ ...form, datos_bancarios: { ...form.datos_bancarios, nombre_titular: v } })} />
              <FieldText label="Nombre del conductor *" mayusculas value={form.conductor.nombre} onChange={(v) => setForm({ ...form, conductor: { ...form.conductor, nombre: v } })} />
              <FieldText label="Teléfono del conductor" soloNumeros value={form.conductor.telefono} onChange={(v) => setForm({ ...form, conductor: { ...form.conductor, telefono: v } })} />
            </div>

            {/* Sección 4: adjuntos */}
            <div className="OC-modalSection">4. Archivos adjuntos (opcional)</div>
            <div className="OC-field">
              <label className="OC-label">
                Adjuntos ({adjuntosExistentes.length + archivosNuevos.length} / {MAX_ADJUNTOS}) — imágenes JPG/PNG o PDF, máx. {MAX_ADJUNTO_MB} MB c/u
              </label>
              <input
                ref={inputAdjuntosRef}
                type="file"
                multiple
                className="OC-input"
                accept={ACCEPT_ADJUNTOS}
                onChange={seleccionarArchivos}
                disabled={adjuntosExistentes.length + archivosNuevos.length >= MAX_ADJUNTOS}
              />
              {(adjuntosExistentes.length > 0 || archivosNuevos.length > 0) && (
                <div className="OC-adjList">
                  {adjuntosExistentes.map((a) => (
                    <div key={a.url} className="OC-adjItem">
                      <a className="OC-adjLink" href={a.url} target="_blank" rel="noopener noreferrer">
                        <FaPaperclip /> <span className="OC-adjNombre">{a.nombre}</span>
                        <span className="OC-adjMeta">{formatTamano(a.tamano)}</span>
                      </a>
                      <button
                        type="button"
                        className="OC-adjRemove"
                        title="Eliminar adjunto (se aplica al guardar)"
                        onClick={() => quitarAdjuntoExistente(a)}
                      ><FaTrash /></button>
                    </div>
                  ))}
                  {archivosNuevos.map((f, i) => (
                    <div key={`${f.name}-${f.size}-${i}`} className="OC-adjItem">
                      <FaPaperclip /> <span className="OC-adjNombre">{f.name}</span>
                      <span className="OC-adjMeta">{formatTamano(f.size)}</span>
                      <button type="button" className="OC-adjRemove" title="Quitar" onClick={() => quitarArchivoNuevo(i)}><FaTrash /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="OC-actions">
              <button className="OC-btn OC-btnGhost" onClick={cerrarModal}>Cancelar</button>
              {puedeCrear && <button className="OC-btn OC-btnGhost" style={{ color: '#005f56' }} disabled={guardando} onClick={() => guardar(false)}><FaSave /> Guardar borrador</button>}
              {puedeCrear && <button className="OC-btn OC-btnPrimary" disabled={guardando} onClick={() => guardar(true)}><FaPaperPlane /> Guardar y enviar</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ── Subcomponentes de formulario ──────────────────────────────────────────────
const Campo = ({ label, v, destacado }: { label: string; v: any; destacado?: boolean }) => (
  <div className="OC-modalField">
    <span className="OC-modalLabel" style={destacado ? { fontWeight: 700, color: '#b45309' } : undefined}>{label}</span>
    <span
      className="OC-modalValue"
      style={destacado ? { backgroundColor: '#fff8e1', border: '2px solid #f59e0b', boxShadow: '0 0 0 3px rgba(245,158,11,0.18)', fontWeight: 700, borderRadius: '4px', padding: '0.15rem 0.4rem' } : undefined}
    >
      {v === undefined || v === null || v === '' ? '-' : v}
    </span>
  </div>
);

const FieldText = ({ label, value, onChange, onBlur, type, maxLength, soloNumeros, mayusculas, destacado }: { label: string; value: string; onChange: (v: string) => void; onBlur?: () => void; type?: string; maxLength?: number; soloNumeros?: boolean; mayusculas?: boolean; destacado?: boolean }) => {
  const aplicar = (raw: string) => {
    let v = soloNumeros ? raw.replace(/\D/g, '') : raw;
    if (mayusculas) v = v.toUpperCase();
    if (maxLength !== undefined) v = v.slice(0, maxLength);
    onChange(v);
  };
  return (
    <div className="OC-field">
      <label className="OC-label" style={destacado ? { fontWeight: 700, color: '#b45309' } : undefined}>{label}</label>
      <input
        className="OC-input"
        type={type || 'text'}
        value={value}
        maxLength={maxLength}
        onChange={(e) => aplicar(e.target.value)}
        onBlur={onBlur}
        onWheel={(e) => { if (type === 'number') e.currentTarget.blur(); }}
        style={destacado ? { backgroundColor: '#fff8e1', border: '2px solid #f59e0b', boxShadow: '0 0 0 3px rgba(245,158,11,0.18)', fontWeight: 700 } : undefined}
      />
    </div>
  );
};

export default OtrosCostosP;
