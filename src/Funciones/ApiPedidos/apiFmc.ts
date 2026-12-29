// src/Funciones/ApiPedidos/apiFmc.ts
//
// (2026-12-14) Capa API del módulo «FMC Pacientes» — tabla de pacientes de
// Fresenius Medical Care + programación de próximas fechas de entrega
// (PostgreSQL, schema `fmc`). Todas las llamadas van con Bearer JWT
// (crearApiAuth: 401 → expulsa al login).

import { crearApiAuth } from './http';

const api = crearApiAuth();
const BASE = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://127.0.0.1:8000';
const RAIZ = `${BASE}/fmc/pacientes`;

export type PacienteFmc = {
  id?: number;
  cedula: string;
  sede: string;
  nombre: string;
  direccion: string;
  divipola: string;
  celular: string;
  activo?: boolean;
  creado_por?: string;
  creado_en?: string;
  actualizado_por?: string;
  actualizado_en?: string;
  /** Próximas fechas de entrega (ISO), ≤ 3 meses — la vista del cliente. */
  proximas?: string[];
  /** Zona consultada del catálogo fmc.divipolas por la llave divipola
   *  (solo lectura: NO vive en el paciente). */
  municipio?: string | null;
  departamento?: string | null;
  poblacion?: string | null;
  ruta?: string | null;
  cedi?: string | null;
};

/** Payload de creación/edición: solo los datos propios del paciente. */
export type PacienteFmcData = {
  cedula: string;
  nombre: string;
  sede?: string;
  direccion?: string;
  divipola: string;
  celular?: string;
};

export type ProgramacionFmc = {
  id: number;
  cedula: string;
  nombre_paciente?: string;
  fecha_entrega: string;   // ISO YYYY-MM-DD
  estado: 'PROGRAMADA' | 'REPROGRAMADA' | 'ENTREGADA' | 'CANCELADA';
  nota: string;
  creado_por?: string;
  creado_en?: string;
  actualizado_por?: string;
  actualizado_en?: string;
};

export type EventoAuditoriaFmc = {
  id: number;
  fecha: string;
  actor_usuario: string;
  actor_nombre: string;
  actor_perfil: string;
  actor_origen: 'INTEGRA' | 'CLIENTE';
  accion: string;
  entidad: 'paciente' | 'programacion';
  cedula: string;
  detalle: {
    campos?: { campo: string; valor_anterior: any; valor_nuevo: any }[];
    snapshot?: Record<string, any>;
    resumen?: Record<string, any>;
    fila_n?: number;
  };
};

export type FiltrosPacientes = {
  q?: string;
  sede?: string;
  cedi?: string;
  ruta?: string;
  activo?: boolean | null;
};

const aParams = (f: FiltrosPacientes, skip = 0, limit = 100) => {
  const params: Record<string, any> = { skip, limit };
  if (f.q) params.q = f.q;
  if (f.sede) params.sede = f.sede;
  if (f.cedi) params.cedi = f.cedi;
  if (f.ruta) params.ruta = f.ruta;
  if (f.activo !== null && f.activo !== undefined) params.activo = f.activo;
  return params;
};

export const listarPacientesFmc = async (filtros: FiltrosPacientes = {}, skip = 0, limit = 100) => {
  const { data } = await api.get(`${RAIZ}/`, { params: aParams(filtros, skip, limit) });
  return data as { total: number; skip: number; limit: number; items: PacienteFmc[] };
};

export const obtenerPacienteFmc = async (cedula: string) => {
  const { data } = await api.get(`${RAIZ}/${cedula}`);
  return data as { paciente: PacienteFmc; proximas: ProgramacionFmc[]; historial: ProgramacionFmc[] };
};

export const crearPacienteFmc = async (paciente: PacienteFmcData) => {
  const { data } = await api.post(`${RAIZ}/crear`, paciente);
  return data as { mensaje: string; fecha_autoasignada?: string | null; paciente: PacienteFmc };
};

export const editarPacienteFmc = async (cedula: string, paciente: PacienteFmcData) => {
  const { data } = await api.put(`${RAIZ}/editar`, { ...paciente, cedula }, { params: { cedula } });
  return data as { mensaje: string; paciente: PacienteFmc };
};

export const eliminarPacienteFmc = async (cedula: string) => {
  const { data } = await api.delete(`${RAIZ}/eliminar`, { params: { cedula } });
  return data as { mensaje: string };
};

export const reactivarPacienteFmc = async (cedula: string) => {
  const { data } = await api.post(`${RAIZ}/reactivar`, null, { params: { cedula } });
  return data as { mensaje: string; paciente?: PacienteFmc };
};

export const importarPacientesFmc = async (archivo: File) => {
  const form = new FormData();
  form.append('archivo', archivo);
  const { data } = await api.post(`${RAIZ}/importar-excel`, form,
    { headers: { 'Content-Type': 'multipart/form-data' } });
  return data as {
    mensaje: string;
    procesadas: { fila: number; cedula: string; accion: string }[];
    errores: { fila: number; cedula: string; detalle: string }[];
  };
};

export const exportarPacientesFmc = async (filtros: FiltrosPacientes = {}) => {
  const { data } = await api.get(`${RAIZ}/exportar-excel`,
    { params: aParams(filtros, 0, 100000), responseType: 'blob' });
  return data as Blob;
};

export const plantillaPacientesFmcUrl = `${RAIZ}/plantilla`;

// ── Programación de entregas (edición solo Integra) ──────────────────────────
export const obtenerProgramacionFmc = async (params: { cedula?: string; desde?: string; hasta?: string; historial?: boolean; limit?: number }) => {
  const { data } = await api.get(`${RAIZ}/programacion`, { params });
  return data as { total: number; desde: string; hasta: string; items: ProgramacionFmc[] };
};

export const agregarProgramacionFmc = async ( body: { cedula: string; fecha_entrega: string; nota?: string; estado?: string }) => {
  const { data } = await api.post(`${RAIZ}/programacion/agregar`, body);
  return data as { mensaje: string; programacion: ProgramacionFmc };
};

export const editarProgramacionFmc = async (
  id: number,
  body: { fecha_entrega?: string; estado?: string; nota?: string },
) => {
  const { data } = await api.put(`${RAIZ}/programacion/editar`, body, { params: { id } });
  return data as { mensaje: string; programacion: ProgramacionFmc };
};

export const eliminarProgramacionFmc = async (id: number) => {
  const { data } = await api.delete(`${RAIZ}/programacion/eliminar`, { params: { id } });
  return data as { mensaje: string };
};

export const importarProgramacionFmc = async (archivo: File) => {
  const form = new FormData();
  form.append('archivo', archivo);
  const { data } = await api.post(`${RAIZ}/programacion/importar-excel`, form,
    { headers: { 'Content-Type': 'multipart/form-data' } });
  return data as {
    mensaje: string;
    procesadas: { fila: number; cedula: string; fecha: string; accion: string }[];
    errores: { fila: number; cedula: string; detalle: string }[];
  };
};

export const plantillaProgramacionFmcUrl = `${RAIZ}/programacion/plantilla`;

// ── Catálogo de Divipolas → Ruta (escritura solo Integra) ────────────────────
export type DivipolaFmc = {
  id?: number;
  divipola: string;
  municipio: string;
  departamento: string;
  poblacion: string;
  ruta: string;
  cedi: string;
  leadtime_urg?: number | null;
  leadtime_frl?: number | null;
  actualizado_por?: string;
  actualizado_en?: string;
};

export type DivipolaFmcData = Omit<DivipolaFmc, 'id' | 'actualizado_por' | 'actualizado_en'>;

export const listarDivipolasFmc = async (q = '', skip = 0, limit = 200) => {
  const { data } = await api.get(`${RAIZ}/divipolas`, { params: { q, skip, limit } });
  return data as { total: number; items: DivipolaFmc[] };
};

/** Lookup de auto-llenado del formulario de paciente (divipola → ruta/CEDI/municipio). */
export const lookupDivipolaFmc = async (divipola: string) => {
  const { data } = await api.get(`${RAIZ}/divipolas/por-divipola`, { params: { divipola } });
  return data as { encontrada: boolean; divipola?: DivipolaFmc };
};

export const crearDivipolaFmc = async (d: DivipolaFmcData) => {
  const { data } = await api.post(`${RAIZ}/divipolas/crear`, d);
  return data as { mensaje: string; divipola: DivipolaFmc };
};

export const editarDivipolaFmc = async (divipola: string, d: DivipolaFmcData) => {
  const { data } = await api.put(`${RAIZ}/divipolas/editar`, { ...d, divipola }, { params: { divipola } });
  return data as { mensaje: string; divipola: DivipolaFmc };
};

export const eliminarDivipolaFmc = async (divipola: string) => {
  const { data } = await api.delete(`${RAIZ}/divipolas/eliminar`, { params: { divipola } });
  return data as { mensaje: string };
};

export const importarDivipolasFmc = async (archivo: File) => {
  const form = new FormData();
  form.append('archivo', archivo);
  const { data } = await api.post(`${RAIZ}/divipolas/importar-excel`, form,
    { headers: { 'Content-Type': 'multipart/form-data' } });
  return data as {
    mensaje: string;
    procesadas: { fila: number; divipola: string; accion: string }[];
    errores: { fila: number; divipola: string; detalle: string }[];
  };
};

export const plantillaDivipolasFmcUrl = `${RAIZ}/divipolas/plantilla`;

export const exportarDivipolasFmc = async (q = '') => {
  const { data } = await api.get(`${RAIZ}/divipolas/exportar-excel`, { params: { q }, responseType: 'blob' });
  return data as Blob;
};

/** (2026-12-14) Planificación por zona: aplica las fechas a todos los pacientes
 *  activos de la divipola (no duplica las que ya existen). Solo Integra. */
export const planificarDivipolaFmc = async (body: { divipola: string; fechas: string[]; nota?: string }) => {
  const { data } = await api.post(`${RAIZ}/programacion/planificar-divipola`, body);
  return data as {
    mensaje: string; divipola: string; pacientes: number;
    creadas: number; omitidas: number; fechas: string[];
  };
};

// ── Auditoría (solo Integra) ──────────────────────────────────────────────────
export const obtenerAuditoriaFmc = async (params: { entidad?: string; cedula?: string; accion?: string; limit?: number; skip?: number } = {}) => {
  const { data } = await api.get(`${RAIZ}/auditoria`, { params });
  return data as { total: number; items: EventoAuditoriaFmc[] };
};

// ── Planeación de Entregas (2026-12-15, solo Integra) ─────────────────────────
// Tablero mensual por CEDI + drag & drop de pacientes entre días + topes +
// generación del mes siguiente (sábados despachables; domingos/festivos corren).
const RAIZ_PL = `${BASE}/fmc/planeacion`;

export type PacienteTablero = {
  id: number;
  cedula: string;
  nombre: string;
  sede: string;        // datos propios del paciente (para el Excel de planeación)
  direccion: string;
  divipola: string;
  celular: string;
  ruta: string;
  cedi: string;
  municipio: string;   // ciudad del catálogo (para el día ampliado)
  estado: string;
  nota: string;
};

export type DiaTablero = {
  fecha: string;             // ISO YYYY-MM-DD
  dia_semana: number;        // 0=lunes … 6=domingo
  festivo: boolean;
  domingo: boolean;
  total: number;
  por_cedi: Record<string, number>;
  pacientes: PacienteTablero[];
};

export type TableroPlaneacion = {
  mes: string;               // YYYY-MM
  cedi_filtro: string;
  cedis: string[];
  rutas: string[];           // rutas del alcance CEDI (para el dropdown)
  topes: Record<string, number>;
  festivos: string[];
  total_mes: number;
  dias: DiaTablero[];
};

export type TopeCedi = {
  cedi: string;
  tope: number;
  actualizado_por: string;
  actualizado_en: string;
  // (2026-12-16) Topes por mes: 'GEN' (general, heredado por todos los meses)
  // o 'YYYY-MM' (propio del mes, pisa al general).
  mes?: string;
  fuente?: 'mes' | 'general' | 'ninguna';
  tope_general?: number | null;
};

export type GenerarMesResultado = {
  mes_base: string;
  mes_nuevo: string;
  aplicado: boolean;
  resumen: {
    entregas_mes_base: number;
    a_crear: number;
    omitidas_existentes: number;
    omitidas_inactivos: number;
    ajustadas_por_regla: number;
    creadas?: number;
  };
  a_crear: { cedula: string; fecha_actual: string; fecha_nueva: string; motivo?: string }[];
  omitidas: { cedula: string; fecha_actual: string; fecha_nueva: string; motivo: string }[];
};

export const obtenerTableroPlaneacion = async (mes: string, cedi = '', rutas: string[] = []) => {
  const { data } = await api.get(`${RAIZ_PL}/tablero`, {
    params: { mes, ...(cedi ? { cedi } : {}), ...(rutas.length ? { ruta: rutas.join(',') } : {}) },
  });
  return data as TableroPlaneacion;
};

export const moverProgramacionPlaneacion = async (body: { id: number; fecha_nueva: string }) => {
  const { data } = await api.post(`${RAIZ_PL}/mover`, body);
  return data as { mensaje: string; programacion: ProgramacionFmc; advertencia?: string };
};

/** (2026-12-16) Mover en LOTE: arrastra la persona un chip (RUTA o CIUDAD),
 *  el sistema pregunta CUÁNTOS mover y se mueven esa cantidad del grupo. */
export const moverVariosPlaneacion = async (body: {
  fecha_origen: string;
  fecha_destino: string;
  ruta?: string;
  municipio?: string;
  sin_ruta?: boolean;
  sin_municipio?: boolean;
  cantidad: number;
}) => {
  const { data } = await api.post(`${RAIZ_PL}/mover-varios`, body);
  return data as {
    mensaje: string; movidas: number; disponibles: number; omitidas_colision: number;
    detalle: { cedula: string; nombre: string; ruta: string }[];
    advertencias: string[];
  };
};

/** (2026-12-16) Semilla del mes — solo ADMIN/ANALISTA (valida el backend). */
export const importarSemillaPlaneacion = async (archivo: File) => {
  const form = new FormData();
  form.append('archivo', archivo);
  const { data } = await api.post(`${RAIZ_PL}/importar-semilla`, form,
    { headers: { 'Content-Type': 'multipart/form-data' } });
  return data as {
    mensaje: string;
    procesadas: { fila: number; cedula: string; fecha: string; accion: string }[];
    errores: { fila: number; cedula: string; detalle: string }[];
  };
};

/** Última semilla cargada (para avisar antes de una re-carga). */
export const ultimaSemillaPlaneacion = async () => {
  const { data } = await api.get(`${RAIZ_PL}/ultima-semilla`);
  return data as { encontrada: boolean; fecha?: string; actor?: string; archivo?: string };
};

/** (2026-12-16) Con `mes` (YYYY-MM) devuelve los topes EFECTIVOS de ese mes:
 * el tope propio del mes pisa al general ('GEN'). */
export const obtenerTopesPlaneacion = async (mes?: string) => {
  const { data } = await api.get(`${RAIZ_PL}/topes`, { params: mes ? { mes } : {} });
  return data as { mes?: string; items: TopeCedi[] };
};

export const guardarTopePlaneacion = async (body: { cedi: string; tope: number; mes?: string }) => {
  const { data } = await api.put(`${RAIZ_PL}/topes`, body);
  return data as { mensaje: string; tope: TopeCedi };
};

export const generarMesPlaneacion = async (body: { mes_base: string; aplicar: boolean; nota?: string }) => {
  const { data } = await api.post(`${RAIZ_PL}/generar-mes`, body);
  return data as GenerarMesResultado;
};

/** Descarga un blob como archivo (patrón cuentasPlaca/financiero). */
export const descargarBlob = (blob: Blob, nombre: string) => {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
};

/** Descarga un endpoint protegido con Bearer como archivo. */
export const descargarConAuth = async (url: string, nombre: string) => {
  const token = window.localStorage.getItem('baseUsuarioAccessToken');
  const r = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok) throw new Error(`Descarga fallida (${r.status})`);
  descargarBlob(await r.blob(), nombre);
};

// ── Ejecución V3 (2026-12-28, solo equipo Integra) ────────────────────────────
// Pedidos V3 (espejo PG acumulado de la colección Mongo `v3`) comparados contra
// la planeación VIGENTE por ruta: el estado NO se guarda, el backend lo calcula
// en cada consulta (el tablero cambia por drag & drop).
const RAIZ_EJ = `${BASE}/fmc/ejecucion-v3`;

export type CargaV3 = {
  id: number;
  fecha_carga: string;
  usuario: string;
  origen: 'sync' | 'api' | 'excel' | string;
  total_pedidos: number;
  mes_referencia: string;
};

export type PedidoV3Row = {
  id: number;
  id_carga: number;
  codigo_pedido: string;
  cliente_destino: string;
  direccion_destino: string;
  divipola: string;
  fecha_pedido: string | null;
  fecha_preferente: string | null;
  fecha_entrega: string | null;
  estado_pedido: string;
  piezas: number | null;
  peso_real: number | null;
  bodega_origen: string;
  municipio_destino: string;
  ruta_v3: string;
  planilla: string;
  usuario_carga: string;
  // calculados contra la planeación vigente:
  ruta: string;
  cedi: string;
  estado: 'EN_RUTA' | 'FUERA_DE_RUTA_LOGICA' | 'SIN_RUTA_MAPEADA' | 'SIN_PLANEACION' | 'SIN_FECHA_PREFERENTE' | string;
  delta_dias: number | null;
  fecha_planeada_cercana: string | null;
  // (2026-12-28) Cumplimiento vs el TIEMPO (fecha_entrega del TMS):
  entrega: 'ENTREGADO_A_TIEMPO' | 'ENTREGADO_TARDE' | 'VENCIDO_SIN_ENTREGAR' | 'EN_TIEMPO' | 'SIN_FECHA' | string;
  dias_entrega: number | null;  // atraso / días vencido / días restantes
};

export type FiltrosEjecucionV3 = {
  mes: string;             // YYYY-MM
  id_carga?: number;       // 0/omitido = última carga del mes
  cedi?: string;
  ruta?: string;
  estado?: string;
  tipo_ruta?: string;      // 'URBANO' | 'OTRAS' (vacío = todas)
  entrega?: string;
  q?: string;
};

export type ResumenEjecucionV3 = {
  mes: string;
  carga: CargaV3 | null;
  kpi: {
    total: number;
    en_ruta: number;
    fuera_de_ruta_logica: number;
    sin_ruta_mapeada: number;
    sin_planeacion: number;
    sin_fecha_preferente: number;
    pct_en_ruta: number;
    // cumplimiento de entrega (2026-12-28)
    ent_entregado_a_tiempo: number;
    ent_entregado_tarde: number;
    ent_vencido_sin_entregar: number;
    ent_en_tiempo: number;
    pct_entregado: number;
  };
  por_cedi: { cedi: string; total: number; en_ruta: number; fuera_de_ruta_logica: number; sin_ruta_mapeada: number; sin_planeacion: number; sin_fecha_preferente: number }[];
  top_rutas_fuera: { ruta: string; cedi: string; total: number; delta_promedio: number | null }[];
  distribucion_delta: { rango: string; total: number }[];
  serie_diaria: { fecha: string; total: number; fuera: number; entregados: number; vencidos: number }[];
  evolucion_cargas: { id_carga: number; fecha_carga: string; origen: string; total: number; en_ruta: number; pct_en_ruta: number }[];
  aviso?: string;
};

export const listarCargasV3 = async (limite = 100) => {
  const { data } = await api.get(`${RAIZ_EJ}/cargas`, { params: { limite } });
  return data as { cargas: CargaV3[] };
};

export const listarPedidosV3 = async (filtros: FiltrosEjecucionV3, skip = 0, limit = 100) => {
  const params: Record<string, unknown> = { mes: filtros.mes, skip, limit };
  if (filtros.id_carga) params.id_carga = filtros.id_carga;
  if (filtros.cedi) params.cedi = filtros.cedi;
  if (filtros.ruta) params.ruta = filtros.ruta;
  if (filtros.estado) params.estado = filtros.estado;
  if (filtros.tipo_ruta) params.tipo_ruta = filtros.tipo_ruta;
  if (filtros.entrega) params.entrega = filtros.entrega;
  if (filtros.q) params.q = filtros.q;
  const { data } = await api.get(`${RAIZ_EJ}/pedidos`, { params });
  return data as {
    items: PedidoV3Row[];
    total: number;
    por_estado: Record<string, number>;
    por_entrega: Record<string, number>;
    rutas_disponibles: string[];
    cedis_disponibles: string[];
    skip: number;
    limit: number;
    carga: CargaV3 | null;
    cargas_disponibles: CargaV3[];
    aviso?: string;
  };
};

export const obtenerResumenV3 = async (params: {
  mes: string; id_carga?: number; cedi?: string; ruta?: string; estado?: string; tipo_ruta?: string; entrega?: string;
}) => {
  const { data } = await api.get(`${RAIZ_EJ}/resumen`, {
    params: {
      mes: params.mes,
      ...(params.id_carga ? { id_carga: params.id_carga } : {}),
      ...(params.cedi ? { cedi: params.cedi } : {}),
      ...(params.ruta ? { ruta: params.ruta } : {}),
      ...(params.estado ? { estado: params.estado } : {}),
      ...(params.tipo_ruta ? { tipo_ruta: params.tipo_ruta } : {}),
      ...(params.entrega ? { entrega: params.entrega } : {}),
    },
  });
  return data as ResumenEjecucionV3;
};

/** (2026-12-29) Descarga el Excel del detalle con los filtros actuales. */
export const exportarEjecucionV3Excel = async (filtros: FiltrosEjecucionV3) => {
  const params = new URLSearchParams({ mes: filtros.mes });
  if (filtros.id_carga) params.set('id_carga', String(filtros.id_carga));
  if (filtros.cedi) params.set('cedi', filtros.cedi);
  if (filtros.ruta) params.set('ruta', filtros.ruta);
  if (filtros.estado) params.set('estado', filtros.estado);
  if (filtros.tipo_ruta) params.set('tipo_ruta', filtros.tipo_ruta);
  if (filtros.entrega) params.set('entrega', filtros.entrega);
  if (filtros.q) params.set('q', filtros.q);
  await descargarConAuth(`${RAIZ_EJ}/exportar-excel?${params.toString()}`,
    `ejecucion_v3_${filtros.mes}.xlsx`);
};
